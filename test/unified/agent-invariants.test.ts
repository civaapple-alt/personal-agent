import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { assembleFileAgentProfiles } from "../../packages/server/src/orchestrator/runtime/workspace-agent-files.ts";
import { buildUnifiedPiSpawnConfig, UnifiedChatRuntime } from "../../packages/server/src/orchestrator/unified/index.ts";
import { openPersonalAgentDatabase } from "../../packages/server/src/storage/database.ts";
import { UnifiedRepoError } from "../../packages/server/src/storage/repos/unified-repo.ts";
import { PersonalAgentStore } from "../../packages/server/src/storage/repositories.ts";

function deferred(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

describe("Executable agent invariants (replaces prose-only rules)", () => {
	it("rejects concurrent sendMessage on an active Main turn with 409 (no Main steering)", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-main-409-"));
		const db = openPersonalAgentDatabase(join(dir, "test.db"));
		const store = new PersonalAgentStore(db);
		const started = deferred();
		const release = deferred();

		const runtime = new UnifiedChatRuntime({
			store,
			broadcast: () => {},
			defaultCwd: dir,
			sessionsDir: join(dir, "sessions"),
			executorFactory: () => async () => {
				started.resolve();
				await release.promise;
				return { status: "completed", finalText: "done" };
			},
		});

		try {
			const user = store.createUser({ email: "owner@inv.local", displayName: "Owner", password: "password1234" });
			const chat = store.unified.createChat({
				projectId: null,
				ownerUserId: user.id,
				chatRole: "main",
				title: "Active Main",
			});

			await runtime.startTurn({ chatId: chat.id, userId: user.id, prompt: "first turn" });
			await started.promise;

			await assert.rejects(
				() => runtime.startTurn({ chatId: chat.id, userId: user.id, prompt: "attempt steer main" }),
				(err: unknown) => err instanceof UnifiedRepoError && err.statusCode === 409,
			);

			release.resolve();
			await runtime.waitForIdle(chat.id);
		} finally {
			release.resolve();
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("never mounts workflow or ask_user_question extensions on subagents and keeps subagent spec tools read-only", () => {
		const cfg = buildUnifiedPiSpawnConfig({
			role: "subagent",
			tools: ["read", "grep"],
			sessionFile: "/tmp/sub.jsonl",
			workflowExtensionPath: "/repo/pa-extensions/workflow/pi/index.ts",
			askUserQuestionExtensionPath: "/repo/pi-extensions/ask-user-question/index.ts",
			specGraphExtensionPath: "/repo/pi-extensions/spec-graph/index.ts",
			canWriteSpecs: true,
			instanceName: "worker-1",
		});

		assert.equal(cfg.extraExtensions.includes("/repo/pa-extensions/workflow/pi/index.ts"), false);
		assert.equal(cfg.extraExtensions.includes("/repo/pi-extensions/ask-user-question/index.ts"), false);
		const toolsArg = cfg.args[cfg.args.indexOf("--tools") + 1] ?? "";
		const tools = toolsArg.split(",");
		assert.equal(tools.includes("ask_user_question"), false);
		assert.equal(tools.includes("spec_create"), false);
		assert.equal(tools.includes("spec_update"), false);
		assert.equal(tools.includes("spec_delete"), false);
		assert.equal(cfg.env.PA_CAN_WRITE_SPECS, "false");
	});

	it("rejects workspace agent files declaring wildcard or delegation tools", () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-agent-file-inv-"));
		try {
			const agentsDir = join(dir, ".pa", "agents");
			mkdirSync(agentsDir, { recursive: true });
			writeFileSync(
				join(agentsDir, "bad-wildcard.agent.md"),
				"---\nname: bad-wildcard\ndescription: bad\ntools: ['*']\n---\nNo wildcard.\n",
			);
			writeFileSync(
				join(agentsDir, "bad-delegate.agent.md"),
				"---\nname: bad-delegate\ndescription: bad\ntools: [read, invoke_subagent]\n---\nNo delegation.\n",
			);
			writeFileSync(
				join(agentsDir, "good-reader.agent.md"),
				"---\nname: good-reader\ndescription: ok\ntools: [read, grep]\n---\nRead only.\n",
			);

			const loaded = assembleFileAgentProfiles({
				packageRoot: join(dir, "empty-root"),
				workspaces: [{ id: "ws-1", name: "Sample", repoPath: dir }],
			});
			const names = loaded.map((p) => p.name);
			assert.deepEqual(names, ["good-reader"]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
