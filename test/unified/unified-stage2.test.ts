import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildUnifiedPiSpawnConfig,
	buildUnifiedSystemPrompt,
	measurePaEnvBytes,
	openUnifiedDatabase,
	runUnifiedTurn,
	startUnifiedBoardBridge,
	UNIFIED_MAIN_PROMPT_BUDGET_CHARS,
	UNIFIED_PA_ENV_BUDGET_BYTES,
	UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS,
	UnifiedBoardToolHandler,
	UnifiedRunStore,
} from "../../packages/server/src/orchestrator/unified/index.ts";
import unifiedBoardExtension, { type UnifiedBoardExtensionApi } from "../../pi-extensions/unified-board/index.ts";

function setupIsolatedEnv() {
	const db = openUnifiedDatabase(":memory:");
	const store = new UnifiedRunStore(db);
	const project = store.createProject({
		name: "Unified Stage 2",
		orgId: "org-alpha",
		createdByUserId: "user-owner",
	});
	const chat = store.createChat({
		projectId: project.id,
		ownerUserId: "user-owner",
		chatRole: "main",
		title: "Main Thread",
	});
	return { db, store, project, chat };
}

describe("P-1004-B Stage 2 unified minimal vertical loop", () => {
	it("1. Main Agent handles simple tasks directly with 0 board posts and 0 subagents", async () => {
		const { db, store, project, chat } = setupIsolatedEnv();
		try {
			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Fix typo in README",
				executor: async (req) => {
					assert.equal(req.role, "main");
					req.emitTextDelta("Fixed the typo directly.");
					return { status: "completed" };
				},
			});

			assert.equal(result.usedBoardCollaboration, false);
			assert.equal(result.boardPosts.length, 0);
			assert.equal(result.mainRuns.length, 1);
			assert.equal(result.allRuns.length, 1);
			assert.equal(result.finalReply, "Fixed the typo directly.");
		} finally {
			db.close();
		}
	});

	it("2. board_add spawns 2 read-only subagents (scout + planner) that execute concurrently", async () => {
		const { db, store, project, chat } = setupIsolatedEnv();
		try {
			let inFlightSubagents = 0;
			let maxConcurrentSubagents = 0;

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Inspect architecture and draft plan",
				executor: async (req) => {
					if (req.role === "main" && req.unreadPosts.length === 0) {
						req.boardTools.boardAdd({ profile: "scout", name: "scout-1", brief: "Locate entry points" });
						req.boardTools.boardAdd({ profile: "planner", name: "planner-1", brief: "Draft step plan" });
						return { status: "completed", finalText: "Dispatched scout-1 and planner-1." };
					}
					if (req.role === "subagent") {
						inFlightSubagents += 1;
						maxConcurrentSubagents = Math.max(maxConcurrentSubagents, inFlightSubagents);
						await new Promise((resolve) => setTimeout(resolve, 40));
						inFlightSubagents -= 1;
						req.boardTools.boardPost({
							mentions: ["main"],
							message: `${req.instanceName} findings ready`,
						});
						return { status: "completed", finalText: `${req.instanceName} done` };
					}
					return { status: "completed", finalText: `Final summary from ${req.unreadPosts.length} posts` };
				},
			});

			assert.equal(result.usedBoardCollaboration, true);
			assert.equal(maxConcurrentSubagents, 2, "two read-only subagents should overlap concurrently");
			assert.equal(result.mainRuns.length, 2);
			assert.equal(result.boardPosts.length, 4);
			assert.match(result.finalReply, /Final summary/);
		} finally {
			db.close();
		}
	});

	it("3. supports member-to-member @mention (scout -> planner -> main) and coalesced single-concurrency rewake", async () => {
		const { db, store, project, chat } = setupIsolatedEnv();
		try {
			const executionOrder: string[] = [];
			let plannerActive = 0;
			let plannerMaxConcurrent = 0;
			let plannerRuns = 0;

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Scout then hand off to planner",
				executor: async (req) => {
					executionOrder.push(`${req.instanceName}:${req.unreadPosts.length}`);
					if (req.role === "main" && req.unreadPosts.length === 0) {
						req.boardTools.boardAdd({ profile: "scout", name: "scout-1", brief: "Find symbols" });
						req.boardTools.boardAdd({ profile: "planner", name: "planner-1", brief: "Wait for scout" });
						return { status: "completed", finalText: "Spawned team" };
					}
					if (req.instanceName === "scout-1") {
						await new Promise((resolve) => setTimeout(resolve, 15));
						req.boardTools.boardPost({ mentions: ["planner-1"], message: "Found symbol A at src/a.ts:10" });
						req.boardTools.boardPost({ mentions: ["planner-1"], message: "Found symbol B at src/b.ts:20" });
						return { status: "completed", finalText: "Scouted A and B" };
					}
					if (req.instanceName === "planner-1") {
						plannerActive += 1;
						plannerRuns += 1;
						plannerMaxConcurrent = Math.max(plannerMaxConcurrent, plannerActive);
						await new Promise((resolve) => setTimeout(resolve, 35));
						plannerActive -= 1;
						if (req.unreadPosts.some((p) => p.message.includes("symbol B"))) {
							req.boardTools.boardPost({ mentions: ["main"], message: "Plan ready using A & B" });
						}
						return { status: "completed", finalText: "Planner turn done" };
					}
					return { status: "completed", finalText: "Main settled with planner output" };
				},
			});

			assert.equal(plannerMaxConcurrent, 1, "single concurrency per member must be preserved");
			assert.equal(plannerRuns, 2, "two mentions during planner's first run should coalesce into 1 rewake");
			assert.equal(result.finalReply, "Main settled with planner output");
			const plannerMember = store.getBoardMember(project.id, "planner-1");
			assert.equal(plannerMember?.lastReadPostNo, 4);
		} finally {
			db.close();
		}
	});

	it("4. rejects @all, rejects write profiles in Stage 2, ignores self-@, and trips circuit breaker on ping-pong", async () => {
		const { db, store, project, chat } = setupIsolatedEnv();
		try {
			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Test board guardrails",
				limits: { maxSteps: 5, maxConsecutiveTurns: 3 },
				executor: async (req) => {
					if (req.role === "main" && req.unreadPosts.length === 0) {
						// Stage 2 rejects write-capable worker profile
						assert.throws(
							() => req.boardTools.boardAdd({ profile: "worker", name: "worker-1", brief: "Edit files" }),
							/阶段 2 仅开放纯只读/,
						);
						req.boardTools.boardAdd({ profile: "scout", name: "scout-a", brief: "Ping scout-b" });
						req.boardTools.boardAdd({ profile: "scout", name: "scout-b", brief: "Ping scout-a" });
						assert.throws(
							() => req.boardTools.boardPost({ mentions: ["@all"], message: "Broadcast" }),
							/禁止使用 @all/,
						);
						const selfPost = req.boardTools.boardPost({ mentions: ["main"], message: "Self note" });
						assert.equal(selfPost.ignoredSelfMention, true);
						assert.deepEqual(selfPost.wakeTargets, []);
						return { status: "completed", finalText: "Started ping-pong" };
					}
					if (req.instanceName === "scout-a") {
						req.boardTools.boardPost({ mentions: ["scout-b"], message: "Ping to b" });
						return { status: "completed" };
					}
					if (req.instanceName === "scout-b") {
						req.boardTools.boardPost({ mentions: ["scout-a"], message: "Pong to a" });
						return { status: "completed" };
					}
					return { status: "completed", finalText: "Main reported circuit break" };
				},
			});

			assert.equal(result.circuitBroken, true);
			assert.ok(result.circuitBreakReason);
			assert.equal(result.finalReply, "Main reported circuit break");
			assert.ok(result.boardPosts.some((p) => p.authorName === "board-scheduler" && p.message.includes("熔断截断")));
		} finally {
			db.close();
		}
	});

	it("5. subagents escalate blockers via @main and cannot directly enter waiting_human", async () => {
		const { db, store, project, chat } = setupIsolatedEnv();
		try {
			let subagentBlockedHumanThrew = false;

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Investigate ambiguous spec",
				executor: async (req) => {
					if (req.role === "main" && req.unreadPosts.length === 0) {
						req.boardTools.boardAdd({ profile: "scout", name: "scout-1", brief: "Check requirement" });
						return { status: "completed", finalText: "Dispatched" };
					}
					if (req.instanceName === "scout-1") {
						try {
							req.markWaitingHuman();
						} catch {
							subagentBlockedHumanThrew = true;
						}
						req.boardTools.boardPost({
							mentions: ["main"],
							message: "Blocker: spec has two conflicting options; need user decision.",
						});
						return { status: "completed", finalText: "Escalated to main" };
					}
					// Main consolidates and enters waiting_human as single human-facing exit.
					req.markWaitingHuman();
					return { status: "waiting_human", finalText: "Please choose option A or B." };
				},
			});

			assert.equal(subagentBlockedHumanThrew, true);
			assert.equal(result.waitingHuman, true);
			assert.equal(result.mainRuns.at(-1)?.status, "waiting_human");
			const subRuns = result.allRuns.filter((r) => r.instanceName === "scout-1");
			assert.equal(
				subRuns.every((r) => r.status === "completed"),
				true,
			);
		} finally {
			db.close();
		}
	});

	it("6. cancellation aborts active runs and preserves partial assistant text as cancelled", async () => {
		const { db, store, project, chat } = setupIsolatedEnv();
		try {
			const abortController = new AbortController();

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Long running investigation",
				signal: abortController.signal,
				executor: async (req) => {
					if (req.role === "main" && req.unreadPosts.length === 0) {
						req.boardTools.boardAdd({ profile: "scout", name: "scout-1", brief: "Scan codebase" });
						return { status: "completed", finalText: "Started scout" };
					}
					req.emitTextDelta("Partial findings before stop: src/index.ts:12");
					await new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, 200);
						req.signal.addEventListener(
							"abort",
							() => {
								clearTimeout(timer);
								resolve();
							},
							{ once: true },
						);
						setTimeout(() => abortController.abort("user_stop"), 20);
					});
					return { status: "cancelled" };
				},
			});

			assert.equal(result.cancelled, true);
			const scoutRun = result.allRuns.find((r) => r.instanceName === "scout-1");
			assert.equal(scoutRun?.status, "cancelled");
			assert.equal(scoutRun?.outputText, "Partial findings before stop: src/index.ts:12");
			// Cursor must NOT advance on cancellation so unread posts are not lost.
			assert.equal(store.getBoardMember(project.id, "scout-1")?.lastReadPostNo, 0);
		} finally {
			db.close();
		}
	});

	it("7. host restart recovers non-terminal TaskRuns to interrupted, preserving piSessionFile without auto-resume", () => {
		const { db, store, project, chat } = setupIsolatedEnv();
		try {
			const r1 = store.createTaskRun({
				chatId: chat.id,
				projectId: project.id,
				instanceName: "main",
				tools: ["read"],
				piSessionFile: "/tmp/sessions/main.jsonl",
			});
			store.transitionTaskRunStatus(r1.id, "running");

			const r2 = store.createTaskRun({
				chatId: chat.id,
				projectId: project.id,
				parentRunId: r1.id,
				instanceName: "scout-1",
				profileId: "builtin:scout",
				tools: ["read", "grep", "find", "ls"],
				piSessionFile: "/tmp/sessions/scout-1.jsonl",
			});
			// r2 stays queued

			const r3 = store.createTaskRun({
				chatId: chat.id,
				projectId: project.id,
				instanceName: "main",
				tools: ["read"],
				piSessionFile: "/tmp/sessions/main-done.jsonl",
			});
			store.transitionTaskRunStatus(r3.id, "running");
			store.transitionTaskRunStatus(r3.id, "completed", { outputText: "Already finished" });

			const recovered = store.recoverInterruptedRunsOnRestart("2026-12-01T14:00:00.000Z");
			assert.equal(recovered.length, 2);
			assert.equal(store.getTaskRun(r1.id)?.status, "interrupted");
			assert.equal(store.getTaskRun(r1.id)?.piSessionFile, "/tmp/sessions/main.jsonl");
			assert.equal(store.getTaskRun(r2.id)?.status, "interrupted");
			assert.equal(store.getTaskRun(r2.id)?.piSessionFile, "/tmp/sessions/scout-1.jsonl");
			assert.equal(store.getTaskRun(r3.id)?.status, "completed");
		} finally {
			db.close();
		}
	});

	it("8. enforces cross-org / viewer ACL and mid-run permission revocation on the loopback bridge", async () => {
		const { db, store, project } = setupIsolatedEnv();
		store.setProjectMember(project.id, "user-viewer", "viewer");
		store.setProjectMember(project.id, "user-member", "member");

		const handler = new UnifiedBoardToolHandler(store);
		let activeUserId = "user-member";
		let activeOrgId = "org-alpha";
		const bridge = await startUnifiedBoardBridge({
			handler,
			resolveCaller: () => ({
				projectId: project.id,
				authorName: "main",
				initiatorUserId: activeUserId,
				orgId: activeOrgId,
			}),
		});

		try {
			const postJson = async (path: string, body: unknown, token = bridge.token) => {
				const res = await fetch(new URL(path, bridge.url), {
					method: "POST",
					headers: {
						Authorization: `Bearer ${token}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify(body),
				});
				return { status: res.status, body: (await res.json()) as Record<string, unknown> };
			};

			// Wrong Bearer token -> 401
			assert.equal((await postJson("/board/add", {}, "wrong-token")).status, 401);

			// Authorized member succeeds
			const okRes = await postJson("/board/add", { profile: "scout", name: "scout-acl", brief: "Check" });
			assert.equal(okRes.status, 200);

			// Cross-org access denied -> 403
			activeOrgId = "org-beta";
			assert.equal((await postJson("/board/post", { mentions: ["scout-acl"], message: "Hi" })).status, 403);

			// Viewer cannot execute -> 403
			activeOrgId = "org-alpha";
			activeUserId = "user-viewer";
			assert.equal((await postJson("/board/post", { mentions: ["scout-acl"], message: "Hi" })).status, 403);

			// Mid-run revocation of user-member -> subsequent write rejected with 403
			activeUserId = "user-member";
			store.removeProjectMember(project.id, "user-member");
			assert.equal(
				(await postJson("/board/post", { mentions: ["scout-acl"], message: "After revoke" })).status,
				403,
			);
		} finally {
			await bridge.close();
			db.close();
		}
	});

	it("9. enforces Pi lightweight budgets, byte-stable systemPrompt, and minimal unified-board tool surface", () => {
		const { db, store } = setupIsolatedEnv();
		try {
			const profiles = store.listAgentProfiles();
			const scoutProfile = store.getAgentProfileByName("scout");
			assert.ok(scoutProfile);

			const mainPrompt1 = buildUnifiedSystemPrompt({ role: "main", profiles });
			const mainPrompt2 = buildUnifiedSystemPrompt({ role: "main", profiles });
			assert.equal(mainPrompt1, mainPrompt2, "consecutive Main systemPrompt must be byte-identical");
			assert.ok(
				mainPrompt1.length < UNIFIED_MAIN_PROMPT_BUDGET_CHARS,
				`Main prompt length ${mainPrompt1.length} must be < ${UNIFIED_MAIN_PROMPT_BUDGET_CHARS}`,
			);
			assert.equal(mainPrompt1.includes("Active tools:"), false);

			const subPrompt1 = buildUnifiedSystemPrompt({ role: "subagent", subagentProfile: scoutProfile });
			const subPrompt2 = buildUnifiedSystemPrompt({ role: "subagent", subagentProfile: scoutProfile });
			assert.equal(subPrompt1, subPrompt2);
			assert.ok(
				subPrompt1.length < UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS,
				`Subagent prompt length ${subPrompt1.length} must be < ${UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS}`,
			);

			const spawnCfg = buildUnifiedPiSpawnConfig({
				role: "subagent",
				tools: scoutProfile.tools,
				sessionFile: "/tmp/scout.jsonl",
				unifiedBoardExtensionPath: "/repo/pi-extensions/unified-board/index.ts",
				bridgeUrl: "http://127.0.0.1:43210",
				bridgeToken: "tok_123456",
				projectId: "proj-1",
				instanceName: "scout-1",
				subagentProfile: scoutProfile,
			});
			assert.deepEqual(spawnCfg.mcpServers, []);
			assert.deepEqual(spawnCfg.extraExtensions, ["/repo/pi-extensions/unified-board/index.ts"]);
			assert.ok(spawnCfg.args.includes("--tools"));
			assert.equal(spawnCfg.args[spawnCfg.args.indexOf("--tools") + 1], "read,grep,find,ls,board_post");
			assert.ok(
				measurePaEnvBytes(spawnCfg.env) < UNIFIED_PA_ENV_BUDGET_BYTES,
				`PA_* env bytes must be < ${UNIFIED_PA_ENV_BUDGET_BYTES}`,
			);

			// Verify unified-board extension mounts board_add + board_post for main, and ONLY board_post for subagent.
			const prevEnv = {
				url: process.env.PA_TEAM_BRIDGE_URL,
				token: process.env.PA_TEAM_BRIDGE_TOKEN,
				role: process.env.PA_UNIFIED_ROLE,
			};
			try {
				process.env.PA_TEAM_BRIDGE_URL = "http://127.0.0.1:43210";
				process.env.PA_TEAM_BRIDGE_TOKEN = "tok_test";

				const mainToolsRegistered: string[] = [];
				process.env.PA_UNIFIED_ROLE = "main";
				const mockApiMain: UnifiedBoardExtensionApi = {
					registerTool: (tool) => mainToolsRegistered.push(tool.name),
				};
				unifiedBoardExtension(mockApiMain);
				assert.deepEqual(mainToolsRegistered, ["board_add", "board_post"]);

				const subToolsRegistered: string[] = [];
				process.env.PA_UNIFIED_ROLE = "subagent";
				const mockApiSub: UnifiedBoardExtensionApi = {
					registerTool: (tool) => subToolsRegistered.push(tool.name),
				};
				unifiedBoardExtension(mockApiSub);
				assert.deepEqual(subToolsRegistered, ["board_post"]);
			} finally {
				if (prevEnv.url === undefined) delete process.env.PA_TEAM_BRIDGE_URL;
				else process.env.PA_TEAM_BRIDGE_URL = prevEnv.url;
				if (prevEnv.token === undefined) delete process.env.PA_TEAM_BRIDGE_TOKEN;
				else process.env.PA_TEAM_BRIDGE_TOKEN = prevEnv.token;
				if (prevEnv.role === undefined) delete process.env.PA_UNIFIED_ROLE;
				else process.env.PA_UNIFIED_ROLE = prevEnv.role;
			}
		} finally {
			db.close();
		}
	});
});
