import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { UnifiedChatRuntime } from "../../packages/server/src/orchestrator/unified/index.ts";
import { equipsNextSteps } from "../../packages/server/src/orchestrator/unified/pi-rpc-executor.ts";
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

function deferred(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

function personalRuntimeFixture(executor: ConstructorParameters<typeof UnifiedChatRuntime>[0]["executorFactory"]) {
	const dir = mkdtempSync(join(tmpdir(), "pa-ephemeral-wake-"));
	const db = openPersonalAgentDatabase(join(dir, "test.db"));
	const store = new PersonalAgentStore(db);
	const runtime = new UnifiedChatRuntime({
		store,
		broadcast: () => {},
		defaultCwd: dir,
		sessionsDir: join(dir, "sessions"),
		executorFactory: executor,
	});
	const user = store.createUser({ email: "owner@lite.local", displayName: "Owner", password: "password1234" });
	const chat = store.unified.createChat({
		projectId: null,
		ownerUserId: user.id,
		chatRole: "main",
		title: "Repo chat",
	});
	const mainRuns = () => runtime.listChatRuns(chat.id).filter((r) => r.instanceName === "main");
	const cleanup = () => {
		db.close();
		rmSync(dir, { recursive: true, force: true });
	};
	return { runtime, user, chat, mainRuns, cleanup };
}

test("repo chat wakes Main once its lightweight specialists settle", async () => {
	const gate = deferred();
	const specialistStarted = deferred();
	const mainPrompts: string[] = [];
	const fx = personalRuntimeFixture(() => async (req) => {
		if (req.role === "subagent") {
			specialistStarted.resolve();
			await gate.promise;
			req.emitTextDelta("我先看一下目录。\n\n结论：backend 有 3 个真实边界。");
			return {
				status: "completed",
				finalText: "我先看一下目录。\n\n结论：backend 有 3 个真实边界。",
				summaryText: "结论：backend 有 3 个真实边界。",
			};
		}
		mainPrompts.push(req.prompt);
		if (mainPrompts.length === 1) {
			req.subagentTools.invokeSubagent({
				profile: "scout",
				instanceName: "scout-backend",
				title: "侦察 backend 模块边界",
				task: "侦察 backend",
			});
			return { status: "completed", finalText: "已派 scout-backend，等它回报。" };
		}
		return { status: "completed", finalText: "backend 划为 3 个子模块。" };
	});
	try {
		await fx.runtime.startTurn({ chatId: fx.chat.id, userId: fx.user.id, prompt: "细化 backend 子模块" });
		await specialistStarted.promise;
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(fx.mainRuns()[0]?.status, "completed");
		assert.equal(fx.runtime.isRunning(fx.chat.id), true, "turn stays active while the specialist runs");

		gate.resolve();
		await fx.runtime.waitForIdle(fx.chat.id);
		const runs = fx.mainRuns();
		assert.equal(runs.length, 2);
		assert.equal(runs[1]!.title, "汇总子代理结果");
		assert.equal(runs[1]!.outputText, "backend 划为 3 个子模块。");
		assert.equal(mainPrompts.length, 2);
		assert.match(mainPrompts[1]!, /@scout-backend · 侦察 backend 模块边界 \(completed\)/);
		assert.match(mainPrompts[1]!, /结论：backend 有 3 个真实边界。/);
		assert.doesNotMatch(mainPrompts[1]!, /我先看一下目录/);
		assert.equal(fx.runtime.isRunning(fx.chat.id), false);
	} finally {
		fx.cleanup();
	}
});

test("stopping a repo chat turn skips the Main aggregation round", async () => {
	const specialistStarted = deferred();
	let mainCalls = 0;
	const fx = personalRuntimeFixture(() => async (req) => {
		if (req.role === "subagent") {
			specialistStarted.resolve();
			await new Promise<void>((resolve) => req.signal?.addEventListener("abort", () => resolve(), { once: true }));
			return { status: "cancelled" };
		}
		mainCalls += 1;
		req.subagentTools.invokeSubagent({ profile: "scout", instanceName: "scout-a", title: "侦察", task: "侦察" });
		return { status: "completed", finalText: "已派工。" };
	});
	try {
		await fx.runtime.startTurn({ chatId: fx.chat.id, userId: fx.user.id, prompt: "侦察一下" });
		await specialistStarted.promise;
		assert.equal(fx.runtime.abortTurn(fx.chat.id), true);
		await fx.runtime.waitForIdle(fx.chat.id);
		assert.equal(mainCalls, 1);
		assert.equal(fx.mainRuns().length, 1);
	} finally {
		fx.cleanup();
	}
});

test("lightweight specialists are not equipped with suggest_next_steps", () => {
	const run = (projectId: string | null) => ({ projectId }) as Parameters<typeof equipsNextSteps>[0]["run"];
	assert.equal(equipsNextSteps({ role: "subagent", run: run(null) }), false);
	assert.equal(equipsNextSteps({ role: "subagent", run: run("proj_1") }), true);
	assert.equal(equipsNextSteps({ role: "main", run: run(null) }), true);
});
