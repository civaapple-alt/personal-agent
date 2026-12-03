import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openPersonalAgentDatabase } from "../../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../../packages/server/src/storage/repositories.ts";

describe("project_workspaces bindings", () => {
	it("create/update replace workspace bindings and sync Main chat workspaceId", () => {
		const db = openPersonalAgentDatabase(":memory:");
		const store = new PersonalAgentStore(db);
		try {
			const owner = store.ensureLocalBootstrapAdmin("Owner");
			const wsA = store.upsertWorkspace({
				id: "ws-a",
				name: "Repo A",
				repoPath: "/tmp/repo-a",
			});
			const wsB = store.upsertWorkspace({
				id: "ws-b",
				name: "Repo B",
				repoPath: "/tmp/repo-b",
			});

			const created = store.unified.createProject({
				name: "Bound Project",
				createdByUserId: owner.id,
				workspaceIds: [wsA.id, wsB.id],
			});
			assert.deepEqual(created.project.workspaceIds, [wsA.id, wsB.id]);
			assert.equal(created.mainChat.workspaceId, wsA.id);
			assert.deepEqual(store.unified.listProjectWorkspaceIds(created.project.id), [wsA.id, wsB.id]);

			const updated = store.unified.updateProject(created.project.id, {
				name: "Renamed Project",
				workspaceIds: [wsB.id],
			});
			assert.ok(updated);
			assert.equal(updated.name, "Renamed Project");
			assert.deepEqual(updated.workspaceIds, [wsB.id]);
			const main = store.unified
				.listChatsForUser(owner.id, created.project.id)
				.find((chat) => chat.chatRole === "main");
			assert.equal(main?.workspaceId, wsB.id);

			const cleared = store.unified.updateProject(created.project.id, { workspaceIds: [] });
			assert.ok(cleared);
			assert.deepEqual(cleared.workspaceIds, []);
			const mainAfterClear = store.unified
				.listChatsForUser(owner.id, created.project.id)
				.find((chat) => chat.chatRole === "main");
			assert.equal(mainAfterClear?.workspaceId, null);

			const archived = store.unified.updateProject(created.project.id, { status: "archived" });
			assert.equal(archived?.status, "archived");
			const restored = store.unified.updateProject(created.project.id, { status: "open" });
			assert.equal(restored?.status, "open");

			const personal = store.unified.createChat({
				ownerUserId: owner.id,
				workspaceId: wsA.id,
				title: "Personal note",
			});
			const archivedChat = store.unified.updateChat(personal.id, { status: "archived" });
			assert.equal(archivedChat?.status, "archived");
			const restoredChat = store.unified.updateChat(personal.id, { status: "open" });
			assert.equal(restoredChat?.status, "open");
		} finally {
			db.close();
		}
	});

	it("persists Main chat modelSelection and rejects subagent overrides", () => {
		const db = openPersonalAgentDatabase(":memory:");
		const store = new PersonalAgentStore(db);
		try {
			const owner = store.ensureLocalBootstrapAdmin("Owner");
			const selection = {
				provider: "anthropic",
				model: "claude-sonnet",
				thinkingLevel: "high" as const,
			};
			const main = store.unified.createChat({
				ownerUserId: owner.id,
				workspaceId: null,
				title: "Main",
				modelSelection: selection,
			});
			assert.deepEqual(main.modelSelection, selection);

			const cleared = store.unified.updateChat(main.id, { modelSelection: null });
			assert.equal(cleared?.modelSelection, null);
			const restored = store.unified.updateChat(main.id, { modelSelection: selection });
			assert.deepEqual(restored?.modelSelection, selection);
			assert.deepEqual(store.unified.getChat(main.id)?.modelSelection, selection);

			const project = store.unified.createProject({
				name: "Model Project",
				createdByUserId: owner.id,
			});
			const subagent = store.unified.createChat({
				projectId: project.project.id,
				ownerUserId: owner.id,
				chatRole: "subagent",
				instanceName: "worker-1",
				profileId: store.unified.listAgentProfiles().find((p) => p.name === "coder")?.id ?? null,
				title: "Worker",
				modelSelection: selection,
			});
			assert.equal(subagent.modelSelection, null);
			assert.throws(
				() => store.unified.updateChat(subagent.id, { modelSelection: selection }),
				(error: unknown) =>
					error instanceof Error &&
					/仅 Main 对话可设置会话模型/.test(error.message),
			);
		} finally {
			db.close();
		}
	});
});
