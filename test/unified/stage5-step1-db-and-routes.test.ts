import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import {
	createPersonalAgentServer,
	DialogBroker,
	openPersonalAgentDatabase,
	PersonalAgentStore,
	PreviewManager,
} from "../../packages/server/src/index.ts";
import { DATABASE_APPLICATION_ID, LEGACY_09X_APPLICATION_ID } from "../../packages/server/src/storage/database.ts";

function sha256File(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

describe("P-1004-E Stage 5.1: 0.10.0 fail-closed DB open & unified HTTP routes", () => {
	it("rejects a 0.9.x (PA70) database fail-closed with zero bytes modified on disk", () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-010-fail-closed-"));
		const dbPath = join(dir, "legacy-09x.db");
		try {
			const legacy = new DatabaseSync(dbPath);
			legacy.exec(`
				CREATE TABLE matters (id TEXT PRIMARY KEY, title TEXT NOT NULL);
				INSERT INTO matters VALUES ('m1', 'Preserve me');
				PRAGMA application_id = ${LEGACY_09X_APPLICATION_ID};
				PRAGMA user_version = 901;
			`);
			legacy.close();

			const hashBefore = sha256File(dbPath);
			assert.throws(() => openPersonalAgentDatabase(dbPath), /0\.10\.1 不兼容 0\.9\.x 数据库/);
			const hashAfter = sha256File(dbPath);
			assert.equal(hashAfter, hashBefore, "0.9.x database file must remain byte-for-byte untouched");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("initializes fresh 0.10.0 DB with PA10 application_id, unified tables, and 4 builtin AgentProfiles", () => {
		const db = openPersonalAgentDatabase(":memory:");
		try {
			assert.equal(Number(db.prepare("PRAGMA application_id").get()?.application_id), DATABASE_APPLICATION_ID);
			const store = new PersonalAgentStore(db);
			const profiles = store.unified.listAgentProfiles();
			assert.deepEqual(
				profiles.map((p) => p.name),
				["planner", "reviewer", "scout", "worker"],
			);
		} finally {
			db.close();
		}
	});

	it("serves /api/agent-profiles, /api/customizations, /api/projects, and /api/chats", async () => {
		const db = openPersonalAgentDatabase(":memory:");
		const store = new PersonalAgentStore(db);
		const { server } = createPersonalAgentServer({
			store,
			previewManager: new PreviewManager(),
			dialogBroker: new DialogBroker(),
			readPiNativeSkills: async () => [],
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const { port } = server.address() as AddressInfo;
		const base = `http://127.0.0.1:${port}`;

		try {
			// 1. GET /api/agent-profiles returns seeded builtins
			const listRes = await fetch(`${base}/api/agent-profiles`);
			assert.equal(listRes.status, 200);
			const listed = (await listRes.json()) as { profiles: Array<{ id: string; name: string; scope: string }> };
			assert.deepEqual(listed.profiles.map((profile) => profile.name).sort(), [
				"doc-writer",
				"flash-worker",
				"planner",
				"reviewer",
				"scout",
				"security-auditor",
				"test-writer",
				"worker",
			]);

			// 2. POST /api/agent-profiles rejects reserved builtin name hijacking
			const hijackRes = await fetch(`${base}/api/agent-profiles`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: "reviewer", scope: "personal", tools: ["read", "edit", "write"] }),
			});
			assert.equal(hijackRes.status, 400);

			// 3. POST/PATCH/DELETE custom personal profile
			const createRes = await fetch(`${base}/api/agent-profiles`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					name: "flash-worker",
					scope: "personal",
					description: "Fast implementation slice",
					tools: ["read", "grep", "edit", "write", "bash"],
				}),
			});
			assert.equal(createRes.status, 201);
			const created = (await createRes.json()) as { profile: { id: string; name: string } };
			assert.equal(created.profile.name, "flash-worker");

			const patchRes = await fetch(`${base}/api/agent-profiles/${created.profile.id}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ description: "Updated description" }),
			});
			assert.equal(patchRes.status, 200);

			// Builtin delete is rejected
			const delBuiltinRes = await fetch(`${base}/api/agent-profiles/builtin:scout`, { method: "DELETE" });
			assert.equal(delBuiltinRes.status, 400);

			const delCustomRes = await fetch(`${base}/api/agent-profiles/${created.profile.id}`, { method: "DELETE" });
			assert.equal(delCustomRes.status, 200);

			// 4. GET /api/customizations returns all 4 groups
			const custRes = await fetch(`${base}/api/customizations`);
			assert.equal(custRes.status, 200);
			const cust = (await custRes.json()) as {
				extensions: unknown[];
				skills: unknown[];
				agents: unknown[];
				mcpServers: unknown[];
			};
			assert.ok(Array.isArray(cust.extensions));
			assert.ok(Array.isArray(cust.skills));
			assert.equal(cust.agents.length, 8);
			assert.ok(Array.isArray(cust.mcpServers));

			// 5. Projects + Chats CRUD and container invariants
			const projRes = await fetch(`${base}/api/projects`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: "0.10.0 Migration", summary: "Unified engine" }),
			});
			assert.equal(projRes.status, 201);
			const { project, mainChat } = (await projRes.json()) as {
				project: { id: string; name: string };
				mainChat: { id: string; chatRole: string };
			};
			assert.equal(mainChat.chatRole, "main");

			// Personal lightweight chat (projectId = null)
			const personalChatRes = await fetch(`${base}/api/chats`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ title: "Quick fix" }),
			});
			assert.equal(personalChatRes.status, 201);

			// Invalid personal subagent chat rejected with 400
			const invalidChatRes = await fetch(`${base}/api/chats`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ chatRole: "subagent", instanceName: "scout-1" }),
			});
			assert.equal(invalidChatRes.status, 400);

			// Valid project subagent chat
			const subChatRes = await fetch(`${base}/api/chats`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ projectId: project.id, chatRole: "subagent", instanceName: "scout-1" }),
			});
			assert.equal(subChatRes.status, 201);

			const projDetailRes = await fetch(`${base}/api/projects/${project.id}`);
			assert.equal(projDetailRes.status, 200);
			const detail = (await projDetailRes.json()) as { chats: unknown[]; members: unknown[] };
			assert.equal(detail.chats.length, 2);
			assert.equal(detail.members.length, 1);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			db.close();
		}
	});

	it("P-1008 S3: read-only /api/projects/:id/specs routes enforce ACL, report empty/durable states, and serve spec bodies", async () => {
		const repoDir = mkdtempSync(join(tmpdir(), "pa-s3-specs-repo-"));
		const db = openPersonalAgentDatabase(":memory:");
		const store = new PersonalAgentStore(db);
		const dialogBroker = new DialogBroker();
		const previewManager = new PreviewManager();
		const { server } = createPersonalAgentServer({
			store,
			dialogBroker,
			previewManager,
			requireAuth: true,
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const { port } = server.address() as AddressInfo;
		const base = `http://127.0.0.1:${port}`;

		try {
			// Seed two separate orgs & users to verify cross-org ACL blocking.
			const orgA = store.upsertOrganization({ id: "org-specs-a", name: "Org A" });
			const orgB = store.upsertOrganization({ id: "org-specs-b", name: "Org B" });
			const alice = store.createUser({
				email: "alice@example.com",
				displayName: "Alice",
				password: "Password123!",
				status: "active",
			});
			const bob = store.createUser({
				email: "bob@example.com",
				displayName: "Bob",
				password: "Password123!",
				status: "active",
			});
			store.upsertOrgMember({ orgId: orgA.id, userId: alice.id, orgRole: "org_owner" });
			store.upsertOrgMember({ orgId: orgB.id, userId: bob.id, orgRole: "org_owner" });

			const aliceTok = store.createSession(alice.id).rawToken;
			const bobTok = store.createSession(bob.id).rawToken;
			const aliceHeaders = { cookie: `pa_session=${aliceTok}`, "content-type": "application/json" };
			const bobHeaders = { cookie: `pa_session=${bobTok}`, "content-type": "application/json" };

			const repoDirA = join(repoDir, "repo-a");
			const repoDirB = join(repoDir, "repo-b");
			mkdirSync(repoDirA, { recursive: true });
			mkdirSync(repoDirB, { recursive: true });

			const wsA = store.upsertWorkspace({
				id: "ws-specs-a",
				name: "Repo A",
				repoPath: repoDirA,
				orgId: orgA.id,
			});
			const wsB = store.upsertWorkspace({
				id: "ws-specs-b",
				name: "Repo B",
				repoPath: repoDirB,
				orgId: orgB.id,
			});

			// Create Project in Org A for Alice
			const projRes = await fetch(`${base}/api/projects`, {
				method: "POST",
				headers: aliceHeaders,
				body: JSON.stringify({ name: "Specs Alpha", orgId: orgA.id }),
			});
			assert.equal(projRes.status, 201);
			const { project } = (await projRes.json()) as { project: { id: string } };

			// 1. Unbound workspace returns empty state without error
			const unboundRes = await fetch(`${base}/api/projects/${project.id}/specs`, { headers: aliceHeaders });
			assert.equal(unboundRes.status, 200);
			const unboundBody = (await unboundRes.json()) as {
				workspaceId: string | null;
				hasDurableSpecs: boolean;
				nodes: unknown[];
			};
			assert.equal(unboundBody.workspaceId, null);
			assert.equal(unboundBody.hasDurableSpecs, false);
			assert.equal(unboundBody.nodes.length, 0);

			// 2. Cross-org user Bob blocked with 403 on Alice's project
			const bobProjRes = await fetch(`${base}/api/projects/${project.id}/specs`, { headers: bobHeaders });
			assert.equal(bobProjRes.status, 403);

			// 3. Alice cannot query Org B's workspace via ?workspaceId=wsB
			const crossWsRes = await fetch(`${base}/api/projects/${project.id}/specs?workspaceId=${wsB.id}`, {
				headers: aliceHeaders,
			});
			assert.equal(crossWsRes.status, 403);

			// 4. Bound workspace with only an ephemeral task-spec reports hasDurableSpecs: false
			mkdirSync(join(repoDirA, ".pa/context"), { recursive: true });
			writeFileSync(
				join(repoDirA, ".pa/context/TASK-scratch.md"),
				"---\nid: task-scratch\ntype: task-spec\nstatus: draft\ntitle: Scratch\n---\n\nEphemeral.\n",
			);
			const emptyDurableRes = await fetch(`${base}/api/projects/${project.id}/specs?workspaceId=${wsA.id}`, {
				headers: aliceHeaders,
			});
			assert.equal(emptyDurableRes.status, 200);
			const emptyDurable = (await emptyDurableRes.json()) as {
				workspaceId: string;
				hasDurableSpecs: boolean;
				nodes: Array<{ id: string }>;
			};
			assert.equal(emptyDurable.workspaceId, wsA.id);
			assert.equal(emptyDurable.hasDurableSpecs, false);

			// 5. Add durable specs -> hasDurableSpecs: true + detail endpoint returns body & relations
			mkdirSync(join(repoDirA, "packages/core"), { recursive: true });
			writeFileSync(
				join(repoDirA, "goal-and-requirements.md"),
				"---\nid: goal\ntype: goal-and-requirements\nstatus: active\ntitle: Product Goal\n---\n\n# Product Goal\n\nDurable intent.\n",
			);
			writeFileSync(
				join(repoDirA, "packages/core/SPEC.md"),
				"---\nid: module-core\ntype: module-design\nstatus: active\ntitle: Core Module\nparent: goal\n---\n\n## Boundary\n\nCore boundary.\n",
			);
			const populatedRes = await fetch(`${base}/api/projects/${project.id}/specs?workspaceId=${wsA.id}`, {
				headers: aliceHeaders,
			});
			assert.equal(populatedRes.status, 200);
			const populated = (await populatedRes.json()) as {
				hasDurableSpecs: boolean;
				nodes: Array<{ id: string; parent: string | null }>;
				validationIssues: unknown[];
			};
			assert.equal(populated.hasDurableSpecs, true);
			assert.equal(populated.validationIssues.length, 0);
			assert.ok(populated.nodes.some((n) => n.id === "module-core" && n.parent === "goal"));

			const docRes = await fetch(`${base}/api/projects/${project.id}/specs/module-core?workspaceId=${wsA.id}`, {
				headers: aliceHeaders,
			});
			assert.equal(docRes.status, 200);
			const { spec } = (await docRes.json()) as { spec: { id: string; body: string; parent: string | null } };
			assert.equal(spec.id, "module-core");
			assert.equal(spec.parent, "goal");
			assert.ok(spec.body.includes("Core boundary."));
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			db.close();
			rmSync(repoDir, { recursive: true, force: true });
		}
	});
});
