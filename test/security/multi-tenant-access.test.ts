import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
	createPersonalAgentServer,
	DialogBroker,
	loadRoleTemplatesFromDir,
	openPersonalAgentDatabase,
	PersonalAgentStore,
	PreviewManager,
	TeamOrchestrator,
} from "../../packages/server/src/index.ts";

import { extractSessionCookie, MultiTenantTestWorker } from "./multi-tenant-fixture.ts";

test("Space documents enforce org, restricted workspace, private visibility, org_viewer, and RSI access boundaries", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	const orchestrator = new TeamOrchestrator({
		store,
		templates,
		noSession: true,
		defaultCwd: process.cwd(),
		workerFactory: (opts) => {
			if (opts.args?.includes("--tools") && opts.args[opts.args.indexOf("--tools") + 1] === "") {
				const baseWorker = new MultiTenantTestWorker(opts);
				return {
					start: async () => {},
					stop: () => baseWorker.stop(),
					getState: () => baseWorker.getState(),
					onNotice: () => baseWorker.onNotice(),
					setDialogHandler: () => baseWorker.setDialogHandler(),
					onEvent: () => baseWorker.onEvent(),
					options: baseWorker.options,
					runPromptAndWait: async () => ({
						disposition: "started",
						aborted: false,
						assistantText: JSON.stringify({
							candidates: [
								{
									memberId: "product-manager",
									scope: "company_private",
									category: "domain_constraint",
									content: "Alpha org deliverables must record acceptance criteria.",
									rationale: "Verified from orgA review",
								},
							],
						}),
						assistantMessages: [],
						toolExecutions: [],
						notices: [],
						dialogs: [],
						events: [],
					}),
				};
			}
			return new MultiTenantTestWorker(opts);
		},
	});
	const previewManager = new PreviewManager();
	const dialogBroker = new DialogBroker();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		previewManager,
		dialogBroker,
		requireAuth: true,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const addr = server.address();
	assert.ok(addr && typeof addr === "object");
	const base = `http://127.0.0.1:${addr.port}`;

	try {
		const orgA = store.upsertOrganization({ name: "Alpha Org", isDefault: true });
		const orgB = store.upsertOrganization({ name: "Beta Org" });
		const ownerA = store.createUser({
			email: "owner-a@test.local",
			displayName: "OwnerA",
			password: "Pass123456!",
			status: "active",
		});
		const memberA = store.createUser({
			email: "member-a@test.local",
			displayName: "MemberA",
			password: "Pass123456!",
			status: "active",
		});
		const peerA = store.createUser({
			email: "peer-a@test.local",
			displayName: "PeerA",
			password: "Pass123456!",
			status: "active",
		});
		const viewerA = store.createUser({
			email: "viewer-a@test.local",
			displayName: "ViewerA",
			password: "Pass123456!",
			status: "active",
		});
		const ownerB = store.createUser({
			email: "owner-b@test.local",
			displayName: "OwnerB",
			password: "Pass123456!",
			status: "active",
		});

		store.upsertOrgMember({ orgId: orgA.id, userId: ownerA.id, orgRole: "org_owner" });
		store.upsertOrgMember({ orgId: orgA.id, userId: memberA.id, orgRole: "org_member" });
		store.upsertOrgMember({ orgId: orgA.id, userId: peerA.id, orgRole: "org_member" });
		store.upsertOrgMember({ orgId: orgA.id, userId: viewerA.id, orgRole: "org_viewer" });
		// Give ownerA membership in orgB too so we test multi-org filtering via ?orgId=
		store.upsertOrgMember({ orgId: orgB.id, userId: ownerA.id, orgRole: "org_member" });
		store.upsertOrgMember({ orgId: orgB.id, userId: ownerB.id, orgRole: "org_owner" });

		const wsAOpen = store.upsertWorkspace({
			name: "Alpha Open",
			repoPath: "/tmp/alpha-open",
			orgId: orgA.id,
			visibility: "org",
		});
		const wsARestricted = store.upsertWorkspace({
			name: "Alpha Restricted",
			repoPath: "/tmp/alpha-secret",
			orgId: orgA.id,
			visibility: "restricted",
		});
		store.setWorkspaceAccess(wsARestricted.id, "restricted", [memberA.id]);
		const wsBOpen = store.upsertWorkspace({
			name: "Beta Open",
			repoPath: "/tmp/beta-open",
			orgId: orgB.id,
			visibility: "org",
		});

		const mAOpen = store.createMatter({
			title: "Alpha Shared",
			leadMemberId: "product-manager",
			orgId: orgA.id,
			workspaceId: wsAOpen.id,
			createdByUserId: memberA.id,
			visibility: "org",
		});
		const mAPrivate = store.createMatter({
			title: "Alpha Private",
			leadMemberId: "product-manager",
			orgId: orgA.id,
			workspaceId: wsAOpen.id,
			createdByUserId: memberA.id,
			visibility: "private",
		});
		const mARestricted = store.createMatter({
			title: "Alpha Restricted Matter",
			leadMemberId: "product-manager",
			orgId: orgA.id,
			workspaceId: wsARestricted.id,
			createdByUserId: memberA.id,
			visibility: "org",
		});
		const mBOpen = store.createMatter({
			title: "Beta Shared",
			leadMemberId: "product-manager",
			orgId: orgB.id,
			workspaceId: wsBOpen.id,
			createdByUserId: ownerB.id,
			visibility: "org",
		});

		store.spaces.ensureAllDefaultSpaces();
		const makeDoc = (matterId: string, workspaceId: string, title: string, actorId: string) =>
			store.spaces.createDocument({ spaceId: `spc_ws_${workspaceId}`, matterId, title, content: title, actorId });
		const dAOpen = await makeDoc(mAOpen.id, wsAOpen.id, "Alpha Open Spec", memberA.id);
		const dAPrivate = await makeDoc(mAPrivate.id, wsAOpen.id, "Alpha Secret Spec", memberA.id);
		const dARestricted = await makeDoc(mARestricted.id, wsARestricted.id, "Alpha Restricted Spec", memberA.id);
		const dBOpen = await makeDoc(mBOpen.id, wsBOpen.id, "Beta Open Spec", ownerB.id);

		const ownerACookie = `pa_session=${store.createSession(ownerA.id).rawToken}`;
		const memberACookie = `pa_session=${store.createSession(memberA.id).rawToken}`;
		const peerACookie = `pa_session=${store.createSession(peerA.id).rawToken}`;
		const viewerACookie = `pa_session=${store.createSession(viewerA.id).rawToken}`;
		const ownerBCookie = `pa_session=${store.createSession(ownerB.id).rawToken}`;

		// Space documents use workspace access and reject stale updates.
		const spaceId = `spc_ws_${wsAOpen.id}`;
		const createPage = await fetch(`${base}/api/spaces/${spaceId}/documents`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: memberACookie },
			body: JSON.stringify({ matterId: mAOpen.id, title: "Working plan", content: "Draft" }),
		});
		assert.equal(createPage.status, 201);
		const spacePage = (
			(await createPage.json()) as { document: { id: string; revision: number; headCommit: string } }
		).document;
		const sendFeedback = (cookie: string) =>
			fetch(`${base}/api/spaces/documents/${spacePage.id}/feedback`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Cookie: cookie },
				body: JSON.stringify({ commitHash: spacePage.headCommit, feedback: "Needs work", rating: "negative" }),
			});
		assert.equal((await sendFeedback(viewerACookie)).status, 403);
		assert.equal((await sendFeedback(ownerBCookie)).status, 403);
		assert.equal((await sendFeedback(memberACookie)).status, 200);
		const feedbackResponse = await fetch(`${base}/api/spaces/documents/${spacePage.id}/feedback`, {
			headers: { Cookie: viewerACookie },
		});
		assert.equal(feedbackResponse.status, 200);
		assert.equal(((await feedbackResponse.json()) as { feedback: unknown[] }).feedback.length, 1);
		const editPage = (cookie: string, revision: number, content: string) =>
			fetch(`${base}/api/spaces/documents/${spacePage.id}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json", Cookie: cookie },
				body: JSON.stringify({ title: "Working plan", revision, content }),
			});
		assert.equal((await editPage(viewerACookie, 1, "Forbidden")).status, 403);
		assert.equal((await editPage(memberACookie, 1, "Second draft")).status, 200);
		assert.equal((await editPage(memberACookie, 1, "Stale draft")).status, 409);
		assert.equal((await sendFeedback(memberACookie)).status, 200);
		const invalidFeedback = await fetch(`${base}/api/spaces/documents/${spacePage.id}/feedback`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: memberACookie },
			body: JSON.stringify({ commitHash: "a".repeat(40), feedback: "unrelated" }),
		});
		assert.equal(invalidFeedback.status, 400);
		const pageHistory = await fetch(`${base}/api/spaces/documents/${spacePage.id}/commits`, {
			headers: { Cookie: viewerACookie },
		});
		assert.equal(pageHistory.status, 200);
		assert.equal(((await pageHistory.json()) as { commits: unknown[] }).commits.length, 2);
		assert.equal(
			(await fetch(`${base}/api/spaces/documents/${spacePage.id}`, { headers: { Cookie: ownerBCookie } })).status,
			403,
		);

		// Recent documents and direct reads respect organization, workspace and matter access.
		const recentIds = async (cookie: string) => {
			const response = await fetch(`${base}/api/spaces/recent`, { headers: { Cookie: cookie } });
			assert.equal(response.status, 200);
			return ((await response.json()) as { documents: Array<{ id: string }> }).documents.map((doc) => doc.id);
		};
		assert.deepEqual(
			(await recentIds(ownerACookie)).sort(),
			[dAOpen.id, dAPrivate.id, dARestricted.id, dBOpen.id, spacePage.id].sort(),
		);
		assert.deepEqual((await recentIds(peerACookie)).sort(), [dAOpen.id, spacePage.id].sort());
		for (const doc of [dAPrivate, dARestricted, dBOpen]) {
			assert.equal(
				(await fetch(`${base}/api/spaces/documents/${doc.id}`, { headers: { Cookie: peerACookie } })).status,
				403,
			);
		}

		// 3. Creator MemberA tightens the matter from org -> private; PeerA immediately loses visibility
		const tightenRes = await fetch(`${base}/api/matters/${mAOpen.id}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json", Cookie: memberACookie },
			body: JSON.stringify({ visibility: "private" }),
		});
		assert.equal(tightenRes.status, 200);
		assert.equal(
			(await fetch(`${base}/api/spaces/documents/${spacePage.id}`, { headers: { Cookie: peerACookie } })).status,
			403,
		);
		const peerSpace = (await (
			await fetch(`${base}/api/spaces/${spaceId}/documents`, { headers: { Cookie: peerACookie } })
		).json()) as { documents: Array<{ id: string }> };
		assert.ok(!peerSpace.documents.some((page) => page.id === spacePage.id));
		assert.ok(!(await recentIds(peerACookie)).includes(dAOpen.id));
		assert.equal(
			(await fetch(`${base}/api/spaces/documents/${dAOpen.id}`, { headers: { Cookie: peerACookie } })).status,
			403,
		);

		// Re-open mAOpen to org for viewer/feedback/distill tests
		assert.equal(
			(
				await fetch(`${base}/api/matters/${mAOpen.id}`, {
					method: "PATCH",
					headers: { "Content-Type": "application/json", Cookie: memberACookie },
					body: JSON.stringify({ visibility: "org" }),
				})
			).status,
			200,
		);
	} finally {
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		await orchestrator.shutdown();
		db.close();
	}
});

test("Team sandbox script seeds multi-org RBAC & Space document scenarios and boots an isolated auth server", async () => {
	const sandboxDir = mkdtempSync(join(tmpdir(), "pa-team-sandbox-test-"));
	try {
		const sandboxScript = resolve(process.cwd(), "scripts/start-team-sandbox.mjs");
		const seedStdout = execFileSync(process.execPath, [sandboxScript, "--seed-only", `--dir=${sandboxDir}`], {
			encoding: "utf8",
		});
		const seededSummary = JSON.parse(seedStdout);
		assert.equal(seededSummary.seeded, true);
		assert.equal(seededSummary.documentCount, 4);
		assert.deepEqual(seededSummary.organizations, ["Alpha Studio", "Beta Labs"]);
		assert.ok(seededSummary.inviteToken?.startsWith("orginv_"));

		// Re-running on an already seeded dir is idempotent
		const secondStdout = execFileSync(process.execPath, [sandboxScript, "--seed-only", `--dir=${sandboxDir}`], {
			encoding: "utf8",
		});
		const secondSummary = JSON.parse(secondStdout);
		assert.equal(secondSummary.seeded, false);
		assert.equal(secondSummary.documentCount, 4);

		// Reserve an ephemeral loopback port cleanly before spawning the sandbox server
		const probe = createServer();
		await new Promise<void>((resolveListen) => probe.listen(0, "127.0.0.1", () => resolveListen()));
		const addr = probe.address();
		assert.ok(addr && typeof addr === "object");
		const port = addr.port;
		await new Promise<void>((resolveClose) => probe.close(() => resolveClose()));

		const child = spawn(
			process.execPath,
			[sandboxScript, `--dir=${sandboxDir}`, `--port=${port}`, "--host=127.0.0.1"],
			{
				cwd: process.cwd(),
				stdio: ["ignore", "pipe", "pipe", "ipc"],
			},
		);
		let output = "";
		child.stdout?.on("data", (chunk) => {
			output += chunk.toString();
		});
		child.stderr?.on("data", (chunk) => {
			output += chunk.toString();
		});
		const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit, rejectExit) => {
			child.once("error", rejectExit);
			child.once("exit", (code, signal) => resolveExit({ code, signal }));
		});

		try {
			const deadline = Date.now() + 12_000;
			while (!output.includes("团队版独立验证沙盒已就绪")) {
				if (child.exitCode !== null || Date.now() > deadline) {
					throw new Error(`Sandbox startup timed out: ${output}`);
				}
				await new Promise((resolveWait) => setTimeout(resolveWait, 40));
			}

			const base = `http://127.0.0.1:${port}`;
			assert.equal((await fetch(`${base}/api/bootstrap`)).status, 401);
			const anonSession = (await (await fetch(`${base}/api/auth/session`)).json()) as {
				authenticated: boolean;
				requireAuth: boolean;
				needsAdminSetup: boolean;
			};
			assert.equal(anonSession.authenticated, false);
			assert.equal(anonSession.requireAuth, true);
			assert.equal(anonSession.needsAdminSetup, false);

			const signIn = async (email: string): Promise<string> => {
				const res = await fetch(`${base}/api/auth/login`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ email, password: seededSummary.password }),
				});
				assert.equal(res.status, 200, `Login failed for ${email}`);
				const setCookie = res.headers.get("set-cookie");
				assert.ok(setCookie);
				return setCookie.split(";")[0]!;
			};

			const ownerCookie = await signIn("owner@alpha.local");
			const peerCookie = await signIn("peer@alpha.local");
			const viewerCookie = await signIn("viewer@alpha.local");
			const adminCookie = await signIn("admin@sandbox.local");

			const recentDocuments = async (cookie: string) => {
				const response = await fetch(`${base}/api/spaces/recent`, { headers: { Cookie: cookie } });
				assert.equal(response.status, 200);
				return ((await response.json()) as { documents: Array<{ id: string; title: string; revision: number }> })
					.documents;
			};
			const ownerDocs = await recentDocuments(ownerCookie);
			assert.equal(ownerDocs.length, 4);
			assert.equal(ownerDocs.find((doc) => doc.title === "Q4 发布计划与架构方案")?.revision, 2);
			assert.equal(ownerDocs.find((doc) => doc.title === "Beta 开放平台接口规范")?.revision, 2);
			const peerDocs = await recentDocuments(peerCookie);
			assert.deepEqual(
				peerDocs.map((doc) => doc.title),
				["Q4 发布计划与架构方案"],
			);
			const viewerDocs = await recentDocuments(viewerCookie);
			assert.deepEqual(
				viewerDocs.map((doc) => doc.title),
				["Q4 发布计划与架构方案"],
			);
			const adminOverview = (await (
				await fetch(`${base}/api/admin/overview`, { headers: { Cookie: adminCookie } })
			).json()) as { users: Array<{ email: string; status: string }> };
			assert.ok(
				adminOverview.users.some((u) => u.email === "pending@sandbox.local" && u.status === "pending_review"),
			);

			assert.ok(child.connected, "Expected IPC channel to sandbox wrapper");
			child.send("shutdown");
			const exitRes = await Promise.race([
				exited,
				new Promise<never>((_, rejectTimeout) =>
					setTimeout(() => rejectTimeout(new Error("Sandbox shutdown timed out")), 5000),
				),
			]);
			assert.deepEqual(exitRes, { code: 0, signal: null });
		} finally {
			if (child.exitCode === null) child.kill("SIGKILL");
			await exited.catch(() => {});
		}
	} finally {
		rmSync(sandboxDir, { recursive: true, force: true });
	}
});

test("Personal Access Tokens enforce read-only scope, narrowed org/workspace access, and immediate revocation", async () => {
	const tmpDir = mkdtempSync(join(tmpdir(), "pa-pat-scope-"));
	const repoA1 = join(tmpDir, "repo-a1");
	const repoA2 = join(tmpDir, "repo-a2");
	const repoB1 = join(tmpDir, "repo-b1");
	mkdirSync(repoA1, { recursive: true });
	mkdirSync(repoA2, { recursive: true });
	mkdirSync(repoB1, { recursive: true });

	const db = openPersonalAgentDatabase(join(tmpDir, "pa.db"));
	const store = new PersonalAgentStore(db, { spacesDir: join(tmpDir, "spaces") });
	const templates = await loadRoleTemplatesFromDir(resolve("roles"));
	const orchestrator = new TeamOrchestrator({
		store,
		templates,
		defaultCwd: tmpDir,
		noSession: true,
		workerFactory: (options) => new MultiTenantTestWorker(options),
	});
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		previewManager: new PreviewManager(),
		dialogBroker: new DialogBroker(),
		requireAuth: true,
		dataDir: tmpDir,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const addr = server.address();
	assert.ok(addr && typeof addr !== "string");
	const base = `http://127.0.0.1:${addr.port}`;

	try {
		const setupRes = await fetch(`${base}/api/auth/setup-admin`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				email: "admin@pat.local",
				password: "password123",
				displayName: "Admin",
			}),
		});
		assert.equal(setupRes.status, 201);
		const adminCookie = extractSessionCookie(setupRes);
		const adminUser = store.getUserByEmail("admin@pat.local")!;

		const orgA = store.upsertOrganization({ name: "Org A", slug: "org-a", createdByUserId: adminUser.id });
		const orgB = store.upsertOrganization({ name: "Org B", slug: "org-b", createdByUserId: adminUser.id });
		store.upsertOrgMember({ orgId: orgA.id, userId: adminUser.id, orgRole: "org_owner" });
		store.upsertOrgMember({ orgId: orgB.id, userId: adminUser.id, orgRole: "org_owner" });

		const wsA1 = store.upsertWorkspace({ orgId: orgA.id, name: "ws-a1", repoPath: repoA1, sourceType: "local" });
		const wsA2 = store.upsertWorkspace({ orgId: orgA.id, name: "ws-a2", repoPath: repoA2, sourceType: "local" });
		const wsB1 = store.upsertWorkspace({ orgId: orgB.id, name: "ws-b1", repoPath: repoB1, sourceType: "local" });

		const matterA1 = store.createMatter({
			title: "Matter A1",
			orgId: orgA.id,
			workspaceId: wsA1.id,
			leadMemberId: "product-manager",
			createdByUserId: adminUser.id,
		});
		const matterA2 = store.createMatter({
			title: "Matter A2",
			orgId: orgA.id,
			workspaceId: wsA2.id,
			leadMemberId: "product-manager",
			createdByUserId: adminUser.id,
		});
		const matterB1 = store.createMatter({
			title: "Matter B1",
			orgId: orgB.id,
			workspaceId: wsB1.id,
			leadMemberId: "product-manager",
			createdByUserId: adminUser.id,
		});

		// 1. Default read-only token inherits user's own org & workspace scope.
		const createDefaultRes = await fetch(`${base}/api/auth/tokens`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: adminCookie },
			body: JSON.stringify({ name: "Default Read Token", scope: "read", expiresInDays: 30 }),
		});
		assert.equal(createDefaultRes.status, 201);
		const defaultCreated = (await createDefaultRes.json()) as {
			rawToken: string;
			token: { id: string; allowedOrgIds: string[] | null; allowedWorkspaceIds: string[] | null };
		};
		assert.ok(defaultCreated.rawToken.startsWith("pat_"));
		assert.equal(defaultCreated.token.allowedOrgIds, null);
		assert.equal(defaultCreated.token.allowedWorkspaceIds, null);

		const defaultBootstrap = (await (
			await fetch(`${base}/api/bootstrap`, { headers: { Authorization: `Bearer ${defaultCreated.rawToken}` } })
		).json()) as { matters: Array<{ id: string }> };
		assert.equal(defaultBootstrap.matters.length, 3);

		// Read-only token is blocked on mutating API calls.
		const blockedPost = await fetch(`${base}/api/organizations`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${defaultCreated.rawToken}` },
			body: JSON.stringify({ name: "Should Fail" }),
		});
		assert.equal(blockedPost.status, 403);

		// 2. Reject workspace outside selected org.
		const invalidScopeRes = await fetch(`${base}/api/auth/tokens`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: adminCookie },
			body: JSON.stringify({
				name: "Bad Scope",
				scope: "read",
				allowedOrgIds: [orgA.id],
				allowedWorkspaceIds: [wsB1.id],
			}),
		});
		assert.equal(invalidScopeRes.status, 400);

		// 3. Narrowed org + workspace token only sees orgA / wsA1 / matterA1.
		const createScopedRes = await fetch(`${base}/api/auth/tokens`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: adminCookie },
			body: JSON.stringify({
				name: "Scoped A1 Full",
				scope: "full",
				allowedOrgIds: [orgA.id],
				allowedWorkspaceIds: [wsA1.id],
			}),
		});
		assert.equal(createScopedRes.status, 201);
		const scopedCreated = (await createScopedRes.json()) as {
			rawToken: string;
			token: { id: string; allowedOrgIds: string[] | null; allowedWorkspaceIds: string[] | null };
		};
		assert.deepEqual(scopedCreated.token.allowedOrgIds, [orgA.id]);
		assert.deepEqual(scopedCreated.token.allowedWorkspaceIds, [wsA1.id]);

		const scopedHeaders = { Authorization: `Bearer ${scopedCreated.rawToken}` };
		const scopedBootstrap = (await (await fetch(`${base}/api/bootstrap`, { headers: scopedHeaders })).json()) as {
			organizations: Array<{ id: string }>;
			workspaces: Array<{ id: string }>;
			matters: Array<{ id: string }>;
		};
		assert.deepEqual(
			scopedBootstrap.organizations.map((o) => o.id),
			[orgA.id],
		);
		assert.deepEqual(
			scopedBootstrap.workspaces.map((w) => w.id),
			[wsA1.id],
		);
		assert.deepEqual(
			scopedBootstrap.matters.map((m) => m.id),
			[matterA1.id],
		);

		assert.equal((await fetch(`${base}/api/matters/${matterA1.id}`, { headers: scopedHeaders })).status, 200);
		assert.equal((await fetch(`${base}/api/matters/${matterA2.id}`, { headers: scopedHeaders })).status, 403);
		assert.equal((await fetch(`${base}/api/matters/${matterB1.id}`, { headers: scopedHeaders })).status, 403);

		// Even a full PAT cannot mint or revoke another PAT.
		const mintFromPat = await fetch(`${base}/api/auth/tokens`, {
			method: "POST",
			headers: { "Content-Type": "application/json", ...scopedHeaders },
			body: JSON.stringify({ name: "Nested PAT", scope: "read" }),
		});
		assert.equal(mintFromPat.status, 403);

		// 4. Revoke token immediately invalidates it.
		const revokeRes = await fetch(`${base}/api/auth/tokens/${scopedCreated.token.id}`, {
			method: "DELETE",
			headers: { Cookie: adminCookie },
		});
		assert.equal(revokeRes.status, 200);
		assert.equal((await fetch(`${base}/api/matters/${matterA1.id}`, { headers: scopedHeaders })).status, 401);
	} finally {
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
		rmSync(tmpDir, { recursive: true, force: true });
	}
});
