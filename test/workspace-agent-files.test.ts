import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	agentProfileSlug,
	assembleFileAgentProfiles,
	isPersonalAgentRepo,
	mergePromptProfiles,
	SHIPPED_AGENT_CATALOG_GROUP,
	visibleFileAgentProfiles,
} from "../packages/server/src/orchestrator/runtime/workspace-agent-files.ts";
import { UnifiedRunStore } from "../packages/server/src/orchestrator/unified/run-state.ts";
import { SubagentToolError, SubagentToolHandler } from "../packages/server/src/orchestrator/unified/subagent-tools.ts";
import { buildUnifiedSystemPrompt } from "../packages/server/src/orchestrator/unified/unified-pi-config.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";

const FLASH = `---
name: FlashWorker
description: Execute bounded implementation slices.
user-invocable: false
---

You are a bounded implementation worker.
`;

test("agent file slug follows the github agent name", () => {
	assert.equal(agentProfileSlug("FlashWorker"), "flash-worker");
	assert.equal(agentProfileSlug("flash-worker"), "flash-worker");
	assert.equal(agentProfileSlug("main"), null);
});

test("workspace agent files become profiles and the running PA repo ships with every chat", () => {
	const root = mkdtempSync(join(tmpdir(), "pa-agent-files-"));
	const outside = mkdtempSync(join(tmpdir(), "pa-agent-outside-"));
	try {
		mkdirSync(join(root, ".pi", "agents"), { recursive: true });
		mkdirSync(join(root, ".pa", "agents"), { recursive: true });
		mkdirSync(join(root, ".github", "agents"), { recursive: true });
		writeFileSync(join(root, "package.json"), JSON.stringify({ name: "personal-agent" }));
		writeFileSync(join(root, ".pi", "agents", "flash-worker.agent.md"), FLASH);
		writeFileSync(
			join(root, ".pa", "agents", "flash-worker.agent.md"),
			"---\nname: flash-worker\n---\n\nLater copy.\n",
		);
		writeFileSync(
			join(root, ".pi", "agents", "scout.agent.md"),
			"---\nname: scout\n---\n\nShould not replace the builtin.\n",
		);
		writeFileSync(
			join(root, ".github", "agents", "ignored.agent.md"),
			"---\nname: ignored\n---\n\nNot a PA profile directory.\n",
		);
		writeFileSync(
			join(root, ".pi", "agents", "unsafe.agent.md"),
			"---\nname: unsafe\ntools: [read, define_subagent]\n---\n\nNo.\n",
		);
		writeFileSync(join(outside, "secret.agent.md"), "---\nname: secret\n---\n\nOutside.\n");
		symlinkSync(join(outside, "secret.agent.md"), join(root, ".pi", "agents", "secret.agent.md"));

		const other = join(root, "other-app");
		mkdirSync(join(other, ".pa", "agents"), { recursive: true });
		writeFileSync(join(other, "package.json"), JSON.stringify({ name: "other-app" }));
		writeFileSync(
			join(other, ".pa", "agents", "helper.agent.md"),
			"---\nname: helper\ndescription: Workspace helper\ntools: [read, grep, bash]\n---\n\nHelp in this repo.\n",
		);

		assert.equal(isPersonalAgentRepo(root), true);
		const files = assembleFileAgentProfiles({
			packageRoot: root,
			workspaces: [{ id: "ws-other", name: "other-app", repoPath: other }],
		});
		const flash = files.find((profile) => profile.name === "flash-worker");
		assert.equal(flash?.catalogGroup, SHIPPED_AGENT_CATALOG_GROUP);
		assert.equal(flash?.source, "file");
		assert.equal(flash?.userInvocable, false);
		assert.deepEqual(flash?.tools, ["read", "grep", "find", "ls"]);
		assert.match(flash?.systemPrompt ?? "", /bounded implementation worker/);
		assert.equal(
			files.some((profile) => profile.name === "ignored"),
			false,
		);
		assert.equal(
			files.some((profile) => profile.name === "unsafe"),
			false,
		);
		assert.equal(
			files.some((profile) => profile.name === "secret"),
			false,
		);
		assert.equal(files.find((profile) => profile.name === "helper")?.catalogGroup, "other-app");
		assert.deepEqual(files.find((profile) => profile.name === "helper")?.tools, ["read", "grep", "bash"]);

		const shippedOnly = assembleFileAgentProfiles({
			packageRoot: root,
			workspaces: [{ id: "ws-other", name: "other-app", repoPath: other }],
			activeWorkspaceIds: [],
		});
		assert.deepEqual([...new Set(shippedOnly.map((profile) => profile.name))].sort(), ["flash-worker", "scout"]);

		const db = openPersonalAgentDatabase(":memory:");
		try {
			const stored = new UnifiedRunStore(db).listAgentProfiles();
			const visible = visibleFileAgentProfiles(stored, files);
			assert.equal(
				visible.some((profile) => profile.name === "scout"),
				false,
			);
			assert.equal(
				visible.some((profile) => profile.name === "flash-worker"),
				true,
			);
			const prompt = buildUnifiedSystemPrompt({
				role: "main",
				profiles: mergePromptProfiles(stored, shippedOnly),
			});
			assert.match(prompt, /flash-worker \(read,grep,find,ls\): Execute bounded implementation slices/);
			assert.equal(prompt.includes("helper"), false);
			assert.equal(prompt.includes("Should not replace"), false);
		} finally {
			db.close();
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
		rmSync(outside, { recursive: true, force: true });
	}
});

test("the Personal Agent repo ships four narrow profiles", () => {
	const repoRoot = fileURLToPath(new URL("..", import.meta.url));
	assert.equal(isPersonalAgentRepo(repoRoot), true);
	const shipped = assembleFileAgentProfiles({ packageRoot: repoRoot, activeWorkspaceIds: [] });
	const byName = new Map(shipped.map((profile) => [profile.name, profile]));
	assert.deepEqual([...byName.keys()].sort(), ["doc-writer", "flash-worker", "security-auditor", "test-writer"]);
	for (const profile of byName.values()) {
		assert.equal(profile.catalogGroup, SHIPPED_AGENT_CATALOG_GROUP);
		assert.equal(profile.userInvocable, false);
		assert.equal(/[\u4e00-\u9fff]/.test(`${profile.description}\n${profile.systemPrompt}`), false);
	}
	assert.deepEqual(byName.get("flash-worker")?.tools, ["read", "grep", "find", "ls", "edit", "write", "bash"]);
	assert.deepEqual(byName.get("doc-writer")?.tools, ["read", "grep", "find", "ls", "edit", "write"]);
	assert.deepEqual(byName.get("security-auditor")?.tools, ["read", "grep", "find", "ls", "bash"]);
	assert.match(byName.get("test-writer")?.systemPrompt ?? "", /Do not change product implementation/);
	assert.match(byName.get("security-auditor")?.systemPrompt ?? "", /Do not modify files/);
});

test("invoke uses the file profile tools and leaves a stored name untouched", () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const runStore = new UnifiedRunStore(db);
	try {
		const chat = store.unified.createChat({
			projectId: null,
			ownerUserId: "local-owner",
			chatRole: "main",
			title: "Repo",
		});
		store.unified.createAgentProfile({
			name: "taken",
			scope: "personal",
			ownerUserId: "local-owner",
			enabled: false,
			systemPrompt: "stored",
			source: "custom",
		});
		const files = visibleFileAgentProfiles(runStore.listAgentProfiles(), [
			{
				id: "file:shipped:flash-worker",
				name: "flash-worker",
				description: "Execute bounded slices",
				scope: "global",
				orgId: null,
				ownerUserId: null,
				tools: ["read", "grep"],
				modelPin: null,
				skills: [],
				userInvocable: false,
				inheritProjectContext: false,
				systemPrompt: "You are a bounded implementation worker.",
				enabled: true,
				source: "file",
				catalogGroup: SHIPPED_AGENT_CATALOG_GROUP,
				createdAt: "2026-12-07T00:00:00.000Z",
				updatedAt: "2026-12-07T00:00:00.000Z",
			},
			{
				id: "file:shipped:taken",
				name: "taken",
				description: "file copy",
				scope: "global",
				orgId: null,
				ownerUserId: null,
				tools: ["read"],
				modelPin: null,
				skills: [],
				userInvocable: false,
				inheritProjectContext: false,
				systemPrompt: "file body",
				enabled: true,
				source: "file",
				catalogGroup: SHIPPED_AGENT_CATALOG_GROUP,
				createdAt: "2026-12-07T00:00:00.000Z",
				updatedAt: "2026-12-07T00:00:00.000Z",
			},
		]);
		const handler = new SubagentToolHandler(runStore, {}, { fileProfiles: files });
		const caller = {
			projectId: null as string | null,
			chatId: chat.id,
			authorName: "main",
			initiatorUserId: "local-owner",
		};
		const result = handler.invokeSubagent(caller, {
			profile: "flash-worker",
			instanceName: "flash-1",
			title: "Implement",
			task: "Extract the helper",
			tools: ["bash"],
		});
		const run = runStore.getTaskRun(result.runId);
		assert.equal(run?.profileId, null);
		assert.deepEqual(run?.tools, ["read", "grep"]);
		assert.match(run?.rolePrompt ?? "", /bounded implementation worker/);
		assert.throws(
			() =>
				handler.invokeSubagent(caller, {
					profile: "taken",
					instanceName: "taken-1",
					title: "No",
					task: "Do not use the file",
					tools: ["read"],
				}),
			(error: unknown) => error instanceof SubagentToolError && error.statusCode === 404,
		);
	} finally {
		db.close();
	}
});
