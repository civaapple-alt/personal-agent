import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
	TeamOrchestrator,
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
			assert.throws(() => openPersonalAgentDatabase(dbPath), /0\.10\.0 不兼容 0\.9\.x 数据库[\s\S]*v0\.9\.3/);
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
		const orchestrator = new TeamOrchestrator({ store, templates: [] });
		const { server } = createPersonalAgentServer({
			store,
			orchestrator,
			templates: [],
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
			assert.equal(listed.profiles.length, 4);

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
			assert.equal(cust.agents.length, 4);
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
});
