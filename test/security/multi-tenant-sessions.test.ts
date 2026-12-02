import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
	createPersonalAgentServer,
	DialogBroker,
	openPersonalAgentDatabase,
	PersonalAgentStore,
	PreviewManager,
} from "../../packages/server/src/index.ts";
import { extractSessionCookie } from "./multi-tenant-fixture.ts";

test("Team event streams share the resource ACL and logout closes only the current session", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const org = store.ensureDefaultOrganization();
	const owner = store.createUser({
		email: "events-owner@example.test",
		displayName: "Owner",
		password: "FixturePass1!",
		status: "active",
		platformRole: "super_admin",
	});
	const teammate = store.createUser({
		email: "events-member@example.test",
		displayName: "Teammate",
		password: "FixturePass2!",
		status: "active",
	});
	store.upsertOrgMember({ orgId: org.id, userId: owner.id, orgRole: "org_owner" });
	store.upsertOrgMember({ orgId: org.id, userId: teammate.id, orgRole: "org_member" });
	const ownerCookie = `pa_session=${store.createSession(owner.id).rawToken}`;
	const otherOwnerCookie = `pa_session=${store.createSession(owner.id).rawToken}`;
	const teammateCookie = `pa_session=${store.createSession(teammate.id).rawToken}`;
	const { server } = createPersonalAgentServer({
		store,
		previewManager: new PreviewManager(),
		dialogBroker: new DialogBroker(),
		requireAuth: true,
	});
	await new Promise<void>((listen) => server.listen(0, "127.0.0.1", listen));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;
	const controller = new AbortController();
	const openStream = async (cookie: string) => {
		const response = await fetch(`${baseUrl}/api/events`, {
			headers: { Cookie: cookie },
			signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
		});
		assert.equal(response.status, 200);
		return response;
	};
	const post = (route: string, cookie: string, body: unknown) =>
		fetch(`${baseUrl}${route}`, {
			method: "POST",
			headers: { Cookie: cookie, "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	const readThrough = async (response: Response, marker: string) => {
		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let content = "";
		try {
			while (!content.includes(marker)) {
				const { value, done } = await reader.read();
				assert.equal(done, false, "SSE closed before the expected event");
				content += decoder.decode(value, { stream: true });
			}
			return content;
		} finally {
			await reader.cancel();
		}
	};

	try {
		const signedOutStream = await openStream(ownerCookie);
		const ownerStream = await openStream(otherOwnerCookie);
		const teammateStream = await openStream(teammateCookie);
		assert.equal((await post("/api/auth/logout", ownerCookie, {})).status, 200);
		assert.match(await signedOutStream.text(), /event: connected/);

		const previewResponse = await post("/api/previews", otherOwnerCookie, {
			title: "RESTRICTED_PREVIEW",
			url: "https://preview.example.test/",
		});
		assert.equal(previewResponse.status, 201);
		const { preview } = (await previewResponse.json()) as { preview: { id: string } };
		const teammatePreviews = (await (
			await fetch(`${baseUrl}/api/previews`, {
				headers: { Cookie: teammateCookie },
			})
		).json()) as { previews: Array<{ id: string }> };
		assert.ok(!teammatePreviews.previews.some((item) => item.id === preview.id));
		assert.equal((await post(`/api/previews/${preview.id}/stop`, teammateCookie, {})).status, 403);
		assert.equal(
			(
				await post("/api/previews", teammateCookie, {
					title: "forbidden",
					url: "https://preview.example.test/",
				})
			).status,
			403,
		);
		const orgSignal = await fetch(`${baseUrl}/api/organizations/${org.id}`, {
			method: "PATCH",
			headers: { Cookie: otherOwnerCookie, "Content-Type": "application/json" },
			body: JSON.stringify({ description: "VISIBLE_ORG_SIGNAL" }),
		});
		assert.equal(orgSignal.status, 200);
		const [ownerEvents, teammateEvents] = await Promise.all([
			readThrough(ownerStream, "VISIBLE_ORG_SIGNAL"),
			readThrough(teammateStream, "VISIBLE_ORG_SIGNAL"),
		]);
		assert.match(ownerEvents, /VISIBLE_ORG_SIGNAL/);
		assert.match(teammateEvents, /VISIBLE_ORG_SIGNAL/);
	} finally {
		controller.abort();
		await new Promise<void>((close) => server.close(() => close()));
		db.close();
	}
});

test("Loopback trial upgrade to requireAuth preserves usr_local_owner org membership and trial data", async () => {
	const tempDir = mkdtempSync(join(tmpdir(), "pa-upgrade-"));
	const trialRepoDir = join(tempDir, "trial-repo");
	mkdirSync(trialRepoDir, { recursive: true });
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const defaultOrg = store.ensureDefaultOrganization();
	const localAdmin = store.ensureLocalBootstrapAdmin("Local Owner");
	store.upsertOrgMember({
		orgId: defaultOrg.id,
		userId: localAdmin.id,
		orgRole: "org_owner",
		roleTitle: "超级管理员",
	});

	const startServerWithAuth = async (requireAuth: boolean) => {
		const dialogBroker = new DialogBroker();
		const previewManager = new PreviewManager();
		const { server } = createPersonalAgentServer({
			store,
			previewManager,
			dialogBroker,
			requireAuth,
			dataDir: join(tempDir, "data"),
			defaultWorkspacesRoot: join(tempDir, "workspaces-root"),
			uploadsDir: join(tempDir, "uploads"),
			webDistDir: resolve(process.cwd(), "apps/web/dist"),
		});
		await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		return {
			baseUrl: `http://127.0.0.1:${addr.port}`,
			close: async () => {
				await previewManager.stopAll();
				await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
			},
		};
	};

	let loopbackSrv: Awaited<ReturnType<typeof startServerWithAuth>> | null = null;
	let authSrv: Awaited<ReturnType<typeof startServerWithAuth>> | null = null;
	try {
		// Phase 1: Personal passwordless loopback trial creates workspace & project in defaultOrg
		loopbackSrv = await startServerWithAuth(false);
		const personalHtml = await (await fetch(loopbackSrv.baseUrl)).text();
		assert.match(personalHtml, /<title>Personal Agent · 个人版<\/title>/);
		const loopbackSession = (await (await fetch(`${loopbackSrv.baseUrl}/api/auth/session`)).json()) as {
			requireAuth: boolean;
		};
		assert.equal(loopbackSession.requireAuth, false);

		const wsRes = await fetch(`${loopbackSrv.baseUrl}/api/workspaces`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				orgId: defaultOrg.id,
				name: "trial-local",
				sourceType: "local",
				repoPath: trialRepoDir,
			}),
		});
		assert.equal(wsRes.status, 201);
		const { workspace: trialWs } = (await wsRes.json()) as { workspace: { id: string } };

		const projRes = await fetch(`${loopbackSrv.baseUrl}/api/projects`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				name: "免密试用期创建的本地项目",
				orgId: defaultOrg.id,
				workspaceIds: [trialWs.id],
			}),
		});
		assert.equal(projRes.status, 201);
		const { project: trialProject } = (await projRes.json()) as { project: { id: string; orgId: string | null } };
		assert.equal(trialProject.orgId, defaultOrg.id);

		await loopbackSrv.close();
		loopbackSrv = null;

		// Phase 2: Switch same DB to PA_REQUIRE_AUTH=1 -> in-place upgrade of usr_local_owner
		authSrv = await startServerWithAuth(true);
		const teamHtml = await (await fetch(authSrv.baseUrl)).text();
		assert.match(teamHtml, /<title>Personal Agent · 团队版<\/title>/);
		const setupRes = await fetch(`${authSrv.baseUrl}/api/auth/setup-admin`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: "owner@company.dev", password: "owner-password-1", displayName: "Owner" }),
		});
		assert.equal(setupRes.status, 201);
		const setupJson = (await setupRes.json()) as { accountUser: { id: string; email: string } };
		assert.equal(setupJson.accountUser.id, "usr_local_owner");
		const adminCookie = extractSessionCookie(setupRes);

		const bootRes = (await (
			await fetch(`${authSrv.baseUrl}/api/bootstrap`, { headers: { Cookie: adminCookie } })
		).json()) as {
			platformPolicy?: { requireAuth?: boolean };
			organizations: Array<{ id: string; orgRole: string }>;
			workspaces: Array<{ id: string }>;
		};
		assert.equal(bootRes.platformPolicy?.requireAuth, true);
		assert.ok(bootRes.organizations.some((o) => o.id === defaultOrg.id && o.orgRole === "org_owner"));
		assert.ok(bootRes.workspaces.some((w) => w.id === trialWs.id));

		const projectsRes = (await (
			await fetch(`${authSrv.baseUrl}/api/projects`, { headers: { Cookie: adminCookie } })
		).json()) as { projects: Array<{ id: string }> };
		assert.ok(projectsRes.projects.some((p) => p.id === trialProject.id));
	} finally {
		if (loopbackSrv) await loopbackSrv.close();
		if (authSrv) await authSrv.close();
		db.close();
		rmSync(tempDir, { recursive: true, force: true });
	}
});
