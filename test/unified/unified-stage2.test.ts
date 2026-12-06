import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	agentBusAddress,
	buildUnifiedPiSpawnConfig,
	buildUnifiedSystemPrompt,
	measurePaEnvBytes,
	openUnifiedDatabase,
	ProjectEventRouteError,
	runDirectSubagentTurn,
	runUnifiedTurn,
	SubagentToolError,
	UNIFIED_MAIN_PROMPT_BUDGET_CHARS,
	UNIFIED_PA_ENV_BUDGET_BYTES,
	UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS,
	UnifiedChatRuntime,
	UnifiedRunStore,
} from "../../packages/server/src/orchestrator/unified/index.ts";
import { openPersonalAgentDatabase } from "../../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../../packages/server/src/storage/repositories.ts";
import unifiedBoardExtension, { type UnifiedDelegationExtensionApi } from "../../pi-extensions/unified-board/index.ts";

function setupStage2Env() {
	const db = openUnifiedDatabase(":memory:");
	const store = new UnifiedRunStore(db);
	const project = store.createProject({
		name: "Unified S2 Project",
		orgId: "org-alpha",
		createdByUserId: "user-alice",
	});
	const chat = store.createChat({
		projectId: project.id,
		ownerUserId: "user-alice",
		chatRole: "main",
		title: "Main Thread",
	});
	return { db, store, project, chat };
}

describe("P-1010 S2 SQLite pub-sub bus, define_subagent / pure-async invoke_subagent, FIFO, and steer loop", () => {
	it("1. simple task completes in 1 Main turn with 0 subagent dispatches", async () => {
		const { db, store, project, chat } = setupStage2Env();
		try {
			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-alice",
				orgId: "org-alpha",
				userPrompt: "What is 2 + 2?",
				executor: async (req) => {
					assert.equal(req.role, "main");
					req.emitTextDelta("4");
					return { status: "completed", finalText: "4" };
				},
			});

			assert.equal(result.usedSubagents, false);
			assert.equal(result.mainRuns.length, 1);
			assert.equal(result.allRuns.length, 1);
			assert.equal(result.finalReply, "4");
			assert.equal(store.events.listProjectEvents(project.id).length, 0);
		} finally {
			db.close();
		}
	});

	it("2. enforces strict star-topology routing: rejects subagent-to-subagent events and subagent invoke/define (403)", async () => {
		const { db, store, project, chat } = setupStage2Env();
		try {
			// Event bus rejects subagent -> subagent
			assert.throws(
				() =>
					store.events.publish({
						projectId: project.id,
						eventType: "task.dispatched",
						producer: agentBusAddress("scout-1"),
						consumer: agentBusAddress("worker-1"),
						payload: { task: "forbidden peer chat" },
					}),
				(err: unknown) => err instanceof ProjectEventRouteError && err.statusCode === 403,
			);
			assert.throws(
				() =>
					store.events.publish({
						projectId: project.id,
						eventType: "task.settled",
						producer: agentBusAddress("scout-1"),
						consumer: agentBusAddress("planner-1"),
						payload: { status: "completed" },
					}),
				(err: unknown) => err instanceof ProjectEventRouteError && err.statusCode === 403,
			);

			// Subagent calling invokeSubagent or defineSubagent is rejected with 403
			let subagentRejected = false;
			await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-alice",
				orgId: "org-alpha",
				userPrompt: "Test star topology",
				executor: async (req) => {
					if (req.role === "main" && (req.settledEvents?.length ?? 0) === 0) {
						req.subagentTools.invokeSubagent({
							profile: "scout",
							instanceName: "scout-1",
							title: "Inspect",
							task: "Inspect files",
						});
						return { status: "completed" };
					}
					if (req.instanceName === "scout-1") {
						assert.throws(
							() =>
								req.subagentTools.invokeSubagent({
									profile: "planner",
									instanceName: "planner-1",
									title: "Illegal peer dispatch",
									task: "nope",
								}),
							(err: unknown) => err instanceof SubagentToolError && err.statusCode === 403,
						);
						assert.throws(
							() =>
								req.subagentTools.defineSubagent({
									name: "rogue",
									tools: ["read"],
								}),
							(err: unknown) => err instanceof SubagentToolError && err.statusCode === 403,
						);
						subagentRejected = true;
						return { status: "completed", finalText: "Scout ok" };
					}
					return { status: "completed", finalText: "Main settled" };
				},
			});
			assert.equal(subagentRejected, true);
		} finally {
			db.close();
		}
	});

	it("3. define_subagent + pure-async invoke_subagent runs different instances concurrently, queues same-instance FIFO, and wakes Main in ONE aggregated batch", async () => {
		const { db, store, project, chat } = setupStage2Env();
		try {
			const mainWakeBatches: number[] = [];
			const scoutOrder: string[] = [];
			let activeConcurrent = 0;
			let maxConcurrent = 0;

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-alice",
				orgId: "org-alpha",
				userPrompt: "Define custom auditor, run scout FIFO + auditor concurrently",
				executor: async (req) => {
					if (req.role === "main" && (req.settledEvents?.length ?? 0) === 0) {
						const defined = req.subagentTools.defineSubagent({
							name: "auditor",
							description: "Read-only contract auditor",
							tools: ["read", "grep"],
							systemPrompt: "Audit contracts carefully.",
						});
						assert.equal(defined.profile.name, "auditor");

						// Pure-async dispatches return immediately with running / queued status
						const r1 = req.subagentTools.invokeSubagent({
							profile: "scout",
							instanceName: "scout-1",
							title: "Scout slice A",
							task: "SLICE_A",
						});
						const r2 = req.subagentTools.invokeSubagent({
							profile: "scout",
							instanceName: "scout-1",
							title: "Scout slice B",
							task: "SLICE_B",
						});
						const r3 = req.subagentTools.invokeSubagent({
							profile: "auditor",
							instanceName: "auditor-1",
							title: "Audit contracts",
							task: "AUDIT",
						});

						assert.equal(r1.status, "running");
						assert.equal(r2.status, "queued");
						assert.equal(r3.status, "running");
						return { status: "completed", finalText: "Dispatched 3 tasks" };
					}

					if (req.role === "subagent") {
						activeConcurrent += 1;
						maxConcurrent = Math.max(maxConcurrent, activeConcurrent);
						await new Promise((r) => setTimeout(r, 25));
						if (req.instanceName === "scout-1") {
							scoutOrder.push(req.prompt.includes("SLICE_A") ? "A" : "B");
						}
						req.subagentTools.reportArtifacts({
							artifacts: [{ kind: "note", label: `${req.instanceName}:${req.run.title}` }],
						});
						activeConcurrent -= 1;
						return { status: "completed", finalText: `${req.instanceName} finished ${req.run.title}` };
					}

					mainWakeBatches.push(req.settledEvents?.length ?? 0);
					return { status: "completed", finalText: "Main aggregated all 3 results" };
				},
			});

			assert.equal(result.usedSubagents, true);
			assert.deepEqual(scoutOrder, ["A", "B"], "same-instance tasks must execute strictly FIFO");
			assert.equal(maxConcurrent, 2, "scout-1 and auditor-1 must execute concurrently");
			assert.deepEqual(mainWakeBatches, [3], "all 3 settled events must wake Main in ONE single aggregated batch");
			assert.equal(result.mainRuns.length, 2, "Main runs once to dispatch and once to settle");
			assert.equal(result.finalReply, "Main aggregated all 3 results");

			// Consumer offset for main must be idempotently advanced so 0 unconsumed events remain
			assert.equal(store.events.listUnconsumedEvents(project.id, "main").length, 0);
		} finally {
			db.close();
		}
	});

	it("4. Stop suppression prevents pending settled events from waking Main after abort", async () => {
		const { db, store, project, chat } = setupStage2Env();
		try {
			const abortController = new AbortController();
			let mainRounds = 0;

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-alice",
				orgId: "org-alpha",
				userPrompt: "Dispatch and abort",
				signal: abortController.signal,
				executor: async (req) => {
					if (req.role === "main") {
						mainRounds += 1;
						req.subagentTools.invokeSubagent({
							profile: "scout",
							instanceName: "scout-stop",
							title: "Slow scan",
							task: "Scan slowly",
						});
						// Abort during subagent execution
						setTimeout(() => abortController.abort(new Error("User stopped Main")), 15);
						return { status: "completed", finalText: "Dispatched" };
					}
					await new Promise((r) => setTimeout(r, 40));
					return { status: "cancelled", finalText: "Partial scout text" };
				},
			});

			assert.equal(result.cancelled, true);
			assert.equal(mainRounds, 1, "Main must NOT be woken again after Stop");
			// Pending events stay inspectable in DB, but wakeup_suppressed = 1 prevents auto-wakeup
			assert.equal(store.events.listUnconsumedEvents(project.id, "main", { onlyWakeable: true }).length, 0);
		} finally {
			db.close();
		}
	});

	it("5. host restart transitions non-terminal TaskRuns to interrupted and suppresses auto-wakeup of pending events", () => {
		const { db, store, project, chat } = setupStage2Env();
		try {
			const queuedRun = store.createTaskRun({
				chatId: chat.id,
				projectId: project.id,
				instanceName: "scout-1",
				tools: ["read"],
				title: "Queued work",
				triggerSource: "main_delegation",
				piSessionFile: "/tmp/scout-1.jsonl",
			});
			store.events.publish({
				projectId: project.id,
				eventType: "task.settled",
				producer: agentBusAddress("scout-1"),
				consumer: "main",
				runId: queuedRun.id,
				payload: { status: "completed", summary: "Pre-crash result" },
			});

			const recovered = store.recoverInterruptedRunsOnRestart("2026-12-02T15:00:00.000Z");
			assert.equal(recovered.length, 1);
			assert.equal(recovered[0]?.status, "interrupted");
			assert.equal(recovered[0]?.piSessionFile, "/tmp/scout-1.jsonl");

			// Pending event remains inspectable, but wakeable count is 0 (never auto-replays on restart)
			const allUnconsumed = store.events.listUnconsumedEvents(project.id, "main");
			const wakeable = store.events.listUnconsumedEvents(project.id, "main", { onlyWakeable: true });
			assert.equal(allUnconsumed.length, 1);
			assert.equal(allUnconsumed[0]?.wakeupSuppressed, true);
			assert.equal(wakeable.length, 0);
		} finally {
			db.close();
		}
	});

	it("5b. restart and project-wide suppression leave already-consumed events unflagged", () => {
		const { db, store, project } = setupStage2Env();
		try {
			const publishSettled = (summary: string) =>
				store.events.publish({
					projectId: project.id,
					eventType: "task.settled",
					producer: agentBusAddress("scout-1"),
					consumer: "main",
					payload: { status: "completed", summary },
				});
			const consumed = publishSettled("woke Main before the restart");
			store.events.ackConsumerOffset(project.id, "main", consumed.seq);
			const pending = publishSettled("still pending at restart");

			store.recoverInterruptedRunsOnRestart("2026-12-02T15:00:00.000Z");
			const flags = () =>
				new Map(store.events.listProjectEvents(project.id).map((e) => [e.seq, e.wakeupSuppressed]));
			assert.equal(flags().get(consumed.seq), false, "consumed history keeps its original flag");
			assert.equal(flags().get(pending.seq), true);

			const later = publishSettled("published after restart");
			store.events.ackConsumerOffset(project.id, "main", later.seq);
			const stillPending = publishSettled("pending at Stop");
			assert.equal(store.events.suppressPendingWakeups(project.id), 1);
			assert.equal(flags().get(later.seq), false);
			assert.equal(flags().get(stillPending.seq), true);
		} finally {
			db.close();
		}
	});

	it("6. subagent zero-mode-switch routing: running steer merges back to Main, race-settle falls back to direct, idle direct never wakes Main", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-s2-steer-"));
		const db = openPersonalAgentDatabase(":memory:");
		const paStore = new PersonalAgentStore(db, { spacesDir: join(dir, "spaces") });
		try {
			const owner = paStore.ensureLocalBootstrapAdmin("Alice");
			const { project, mainChat } = paStore.unified.createProject({
				name: "Steer Project",
				createdByUserId: owner.id,
			});

			let releaseSubagent!: () => void;
			const subagentGate = new Promise<void>((resolve) => {
				releaseSubagent = resolve;
			});
			let subagentStarted!: () => void;
			const subagentStartedPromise = new Promise<void>((resolve) => {
				subagentStarted = resolve;
			});
			const steeredMessages: string[] = [];
			let mainSawMergedSteer = false;

			const runtime = new UnifiedChatRuntime({
				store: paStore,
				broadcast: () => {},
				sessionsDir: join(dir, "sessions"),
				executorFactory: () => async (req) => {
					if (req.role === "main" && (req.settledEvents?.length ?? 0) === 0) {
						req.subagentTools.invokeSubagent({
							profile: "scout",
							instanceName: "scout-steer",
							title: "Analyze module",
							task: "Analyze module A",
						});
						return { status: "completed", finalText: "Dispatched scout-steer" };
					}
					if (req.role === "subagent" && req.run.triggerSource === "main_delegation") {
						let settled = false;
						const unregister = req.registerSteerHandle?.({
							runId: req.run.id,
							chatId: req.run.chatId,
							instanceName: req.instanceName,
							async steer(message) {
								if (settled) return false;
								steeredMessages.push(message);
								return true;
							},
						});
						subagentStarted();
						await subagentGate;
						settled = true;
						unregister?.();
						return {
							status: "completed",
							finalText: `Merged result with steer: ${steeredMessages.join(" | ")}`,
						};
					}
					if (req.role === "subagent" && req.run.triggerSource === "user_direct_subagent") {
						return { status: "completed", finalText: `Direct answer to: ${req.prompt}` };
					}
					const summary = String(req.settledEvents?.[0]?.payload.summary ?? "");
					if (summary.includes("Also check auth.ts")) {
						mainSawMergedSteer = true;
					}
					return { status: "completed", finalText: `Main settled: ${summary}` };
				},
			});

			// A. Start Main turn which dispatches scout-steer
			await runtime.startTurn({
				chatId: mainChat.id,
				userId: owner.id,
				prompt: "Analyze module A",
			});
			await subagentStartedPromise;

			// Find the created subagent chat
			const subChat = paStore.unified
				.listChatsForUser(owner.id, project.id)
				.find((c) => c.chatRole === "subagent" && c.instanceName === "scout-steer");
			assert.ok(subChat);

			// B. User sends message to running subagent tab -> steered & merged back to Main!
			const steerRes = await runtime.startTurn({
				chatId: subChat.id,
				userId: owner.id,
				prompt: "Also check auth.ts",
			});
			assert.equal(steerRes.delivery, "steered");
			assert.equal(steerRes.notice, "已投递纠偏");

			releaseSubagent();
			await runtime.waitForIdle(mainChat.id);
			assert.equal(mainSawMergedSteer, true, "Main must receive merged steered result via task.settled");

			const eventsBeforeIdle = runtime.getRunStore().events.listProjectEvents(project.id);
			assert.ok(eventsBeforeIdle.some((e) => e.eventType === "task.steered"));

			// C. User sends message to IDLE subagent tab -> user_direct_subagent, NEVER wakes Main or publishes task.settled!
			const directRes = await runtime.startTurn({
				chatId: subChat.id,
				userId: owner.id,
				prompt: "Quick follow-up question just for scout",
			});
			assert.equal(directRes.delivery, "direct");
			await runtime.waitForIdle(subChat.id);

			const subRuns = runtime.listChatRuns(subChat.id);
			const directRun = subRuns.find((r) => r.triggerSource === "user_direct_subagent");
			assert.ok(directRun);
			assert.equal(directRun.outputText, "Direct answer to: Quick follow-up question just for scout");

			const eventsAfterIdle = runtime.getRunStore().events.listProjectEvents(project.id);
			assert.equal(
				eventsAfterIdle.filter((e) => e.eventType === "task.settled").length,
				eventsBeforeIdle.filter((e) => e.eventType === "task.settled").length,
				"Idle direct subagent turn must NOT publish task.settled to Main",
			);

			// D. Race-safe fallback: simulate steer handle returning false (turn settled mid-race)
			const raceUnregister = (
				runtime as unknown as {
					registerSteerHandle: (h: {
						runId: string;
						chatId: string;
						instanceName: string;
						steer: () => Promise<boolean>;
					}) => () => void;
				}
			).registerSteerHandle({
				runId: "run_just_settled",
				chatId: subChat.id,
				instanceName: "scout-steer",
				async steer() {
					return false;
				},
			});
			try {
				const fallbackRes = await runtime.startTurn({
					chatId: subChat.id,
					userId: owner.id,
					prompt: "Sent right as turn settled",
				});
				assert.equal(fallbackRes.delivery, "fallback_direct");
				assert.equal(fallbackRes.notice, "原回合已结算，已作为新追问发出");
				await runtime.waitForIdle(subChat.id);
				const allSubRuns = runtime.listChatRuns(subChat.id);
				assert.ok(allSubRuns.some((r) => r.outputText === "Direct answer to: Sent right as turn settled"));
			} finally {
				raceUnregister();
			}

			runtime.closeAll();
		} finally {
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("7. enforces Pi lightweight budgets, byte-stable systemPrompt, and minimal P-1010 extension tool surface", () => {
		const { db, store } = setupStage2Env();
		try {
			const profiles = store.listAgentProfiles();
			const mainPrompt1 = buildUnifiedSystemPrompt({ role: "main", profiles });
			const mainPrompt2 = buildUnifiedSystemPrompt({ role: "main", profiles });
			assert.equal(mainPrompt1, mainPrompt2);
			assert.ok(mainPrompt1.length < UNIFIED_MAIN_PROMPT_BUDGET_CHARS);
			assert.equal(mainPrompt1.includes("Active tools:"), false);

			const scoutProfile = store.getAgentProfileByName("scout");
			assert.ok(scoutProfile);
			const subPrompt = buildUnifiedSystemPrompt({ role: "subagent", subagentProfile: scoutProfile });
			assert.ok(subPrompt.length < UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS);

			const spawnCfg = buildUnifiedPiSpawnConfig({
				role: "subagent",
				tools: scoutProfile.tools,
				sessionFile: "/tmp/scout-1.jsonl",
				unifiedBoardExtensionPath: "/repo/pi-extensions/unified-board/index.ts",
				bridgeUrl: "http://127.0.0.1:43210",
				bridgeToken: "tok",
				projectId: "proj-1",
				instanceName: "scout-1",
				subagentProfile: scoutProfile,
			});
			assert.ok(measurePaEnvBytes(spawnCfg.env) < UNIFIED_PA_ENV_BUDGET_BYTES);
			const toolsIdx = spawnCfg.args.indexOf("--tools");
			assert.equal(spawnCfg.args[toolsIdx + 1], "read,grep,find,ls,report_artifacts");

			const mainToolsRegistered: string[] = [];
			const subToolsRegistered: string[] = [];
			const mockApi = (bucket: string[]): UnifiedDelegationExtensionApi => ({
				registerTool(def) {
					bucket.push(def.name);
				},
				on() {},
			});
			unifiedBoardExtension(mockApi(mainToolsRegistered), {
				PA_TEAM_BRIDGE_URL: "http://127.0.0.1:9999",
				PA_TEAM_BRIDGE_TOKEN: "tok",
				PA_UNIFIED_ROLE: "main",
			});
			unifiedBoardExtension(mockApi(subToolsRegistered), {
				PA_TEAM_BRIDGE_URL: "http://127.0.0.1:9999",
				PA_TEAM_BRIDGE_TOKEN: "tok",
				PA_UNIFIED_ROLE: "subagent",
			});
			assert.deepEqual(mainToolsRegistered, ["define_subagent", "invoke_subagent"]);
			assert.deepEqual(subToolsRegistered, ["report_artifacts"]);
		} finally {
			db.close();
		}
	});

	it("8. runDirectSubagentTurn enforces viewer ACL (rejects viewer execution)", async () => {
		const { db, store, project, chat } = setupStage2Env();
		try {
			store.setProjectMember(project.id, "user-viewer", "viewer");
			await assert.rejects(
				() =>
					runDirectSubagentTurn({
						store,
						projectId: project.id,
						chatId: chat.id,
						instanceName: "scout-1",
						initiatorUserId: "user-viewer",
						userPrompt: "viewer cannot execute",
						executor: async () => ({ status: "completed" }),
					}),
				/viewer 仅允许只读/,
			);
		} finally {
			db.close();
		}
	});
});
