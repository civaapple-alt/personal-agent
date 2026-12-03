import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { UnifiedRunStore } from "../../packages/server/src/orchestrator/unified/run-state.ts";
import { resolveUnifiedSpaceId } from "../../packages/server/src/orchestrator/unified/space-tools.ts";
import { SubagentToolHandler } from "../../packages/server/src/orchestrator/unified/subagent-tools.ts";
import { openPersonalAgentDatabase } from "../../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../../packages/server/src/storage/repositories.ts";

test("resolveUnifiedSpaceId gives workspace space to non-Project specialists", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-ephemeral-space-"));
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db, { spacesDir: join(dir, "spaces") });
	try {
		store.ensureDefaultOrganization();
		const orgs = store.listOrganizations();
		const orgId = orgs[0]!.id;
		const ws = store.upsertWorkspace({
			name: "repo",
			repoPath: join(dir, "repo"),
			orgId,
			visibility: "org",
		});
		const spaceId = resolveUnifiedSpaceId(store, {
			projectId: null,
			workspaceId: ws.id,
			userId: "local-owner",
			isSubagent: true,
		});
		assert.ok(spaceId);
		const space = store.spaces.getSpace(spaceId);
		assert.equal(space?.kind, "workspace");
	} finally {
		db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});

test("invoke_subagent on personal chat dispatches ephemeral specialist TaskRun", () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const runStore = new UnifiedRunStore(db);
	try {
		const chat = store.unified.createChat({
			projectId: null,
			ownerUserId: "local-owner",
			chatRole: "main",
			title: "Repo chat",
		});
		let kicked = false;
		const handler = new SubagentToolHandler(
			runStore,
			{
				onEphemeralSpecialistDispatched: () => {
					kicked = true;
					return "running";
				},
			},
			{ allowWriteProfiles: true },
		);
		const result = handler.invokeSubagent(
			{
				projectId: null,
				chatId: chat.id,
				authorName: "main",
				initiatorUserId: "local-owner",
			},
			{
				profile: "scout",
				instanceName: "scout1",
				title: "Explore",
				task: "Look around",
			},
		);
		assert.equal(result.instanceName, "scout1");
		assert.equal(result.status, "running");
		assert.equal(kicked, true);
		const run = runStore.getTaskRun(result.runId);
		assert.ok(run);
		assert.equal(run.projectId, null);
		assert.equal(run.chatId, chat.id);
		assert.equal(run.instanceName, "scout1");
		assert.equal(run.triggerSource, "main_delegation");
	} finally {
		db.close();
	}
});
