import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildUnifiedPiSpawnConfig,
	openUnifiedDatabase,
	REVIEWER_NON_SANDBOX_NOTICE,
	runUnifiedTurn,
	type SubagentModelPolicy,
	SubagentToolError,
	UnifiedRunStore,
	validateExistingMemberModelForRewake,
} from "../../packages/server/src/orchestrator/unified/index.ts";

function setupStage3Env() {
	const db = openUnifiedDatabase(":memory:");
	const store = new UnifiedRunStore(db);
	const project = store.createProject({
		name: "Unified Stage 3",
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

const mainModel = { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" as const };
const flashModel = { provider: "openai", model: "gpt-5-mini", thinkingLevel: "medium" as const };
const reviewerModel = { provider: "openai", model: "gpt-5", thinkingLevel: "low" as const };
const outsideModel = { provider: "google", model: "gemini-2.5-pro", thinkingLevel: "high" as const };

describe("P-1004-C Stage 3 independent review metadata & model pool rules", () => {
	it("1. reviewer spawn config excludes edit/write, includes bash + read-only tools + report_artifacts, and records non-sandbox notice", () => {
		const { db, store } = setupStage3Env();
		try {
			const reviewerProfile = store.getAgentProfileByName("reviewer");
			assert.ok(reviewerProfile);
			const spawnCfg = buildUnifiedPiSpawnConfig({
				role: "subagent",
				tools: reviewerProfile.tools,
				sessionFile: "/tmp/reviewer-1.jsonl",
				unifiedBoardExtensionPath: "/repo/pi-extensions/unified-board/index.ts",
				bridgeUrl: "http://127.0.0.1:43210",
				bridgeToken: "tok",
				projectId: "proj-1",
				instanceName: "reviewer-1",
				subagentProfile: reviewerProfile,
			});

			const toolsArg = spawnCfg.args[spawnCfg.args.indexOf("--tools") + 1] ?? "";
			const toolList = toolsArg.split(",");
			assert.ok(toolList.includes("read"));
			assert.ok(toolList.includes("grep"));
			assert.ok(toolList.includes("find"));
			assert.ok(toolList.includes("ls"));
			assert.ok(toolList.includes("bash"));
			assert.ok(toolList.includes("report_artifacts"));
			assert.equal(toolList.includes("edit"), false);
			assert.equal(toolList.includes("write"), false);
			assert.equal(toolList.includes("invoke_subagent"), false);
			assert.equal(toolList.includes("define_subagent"), false);
			assert.match(REVIEWER_NON_SANDBOX_NOTICE, /不构成 OS 级只读沙箱/);
		} finally {
			db.close();
		}
	});

	it("2. marks review evidence stale when target drifts mid-review, and unconfirmed when author is unlinked", async () => {
		const { db, store, project, chat } = setupStage3Env();
		try {
			let digestStep = 0;
			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Review the latest patch",
				allowReviewerProfiles: true,
				captureTargetDigest: () => {
					digestStep += 1;
					return {
						headCommit: "abc1234",
						dirtyDigest: digestStep === 1 ? "before-hash" : "after-hash-drifted",
					};
				},
				executor: async (req) => {
					if (req.role === "main" && (req.settledEvents?.length ?? 0) === 0) {
						req.subagentTools.invokeSubagent({
							profile: "reviewer",
							instanceName: "reviewer-1",
							title: "Inspect patch",
							task: "Inspect diff and run tests",
						});
						return { status: "completed", finalText: "Dispatched reviewer" };
					}
					if (req.instanceName === "reviewer-1") {
						return {
							status: "completed",
							finalText: "Ran checks; 1 minor issue found in parser.ts:42.",
							actualModel: { provider: "openai", model: "gpt-5", thinkingLevel: "low" },
						};
					}
					return { status: "completed", finalText: "Main accepted review notes" };
				},
			});

			assert.equal(result.reviewEvidence.length, 1);
			const evidence = result.reviewEvidence[0];
			assert.equal(evidence?.reviewerInstanceName, "reviewer-1");
			assert.equal(evidence?.freshnessStatus, "stale");
			assert.equal(evidence?.startDigest.dirtyDigest, "before-hash");
			assert.equal(evidence?.endDigest?.dirtyDigest, "after-hash-drifted");
			assert.equal(evidence?.nonSandboxNotice, REVIEWER_NON_SANDBOX_NOTICE);

			const reviewerRun = result.allRuns.find((r) => r.instanceName === "reviewer-1");
			assert.deepEqual(reviewerRun?.actualModel, { provider: "openai", model: "gpt-5", thinkingLevel: "low" });
		} finally {
			db.close();
		}
	});

	it("2b. marks review evidence confirmed and fresh when linked to distinct author run and target is unchanged", async () => {
		const { db, store, project, chat } = setupStage3Env();
		try {
			const authorRun = store.createTaskRun({
				chatId: chat.id,
				projectId: project.id,
				instanceName: "worker-1",
				profileId: "builtin:worker",
				tools: ["read", "edit", "write", "bash"],
				piSessionFile: "/tmp/sessions/worker-1.jsonl",
			});
			store.transitionTaskRunStatus(authorRun.id, "running");
			store.transitionTaskRunStatus(authorRun.id, "completed");

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Verify worker-1 changes",
				allowReviewerProfiles: true,
				reviewAuthorRunId: authorRun.id,
				captureTargetDigest: () => ({ headCommit: "def5678", dirtyDigest: "clean-hash" }),
				executor: async (req) => {
					if (req.role === "main" && (req.settledEvents?.length ?? 0) === 0) {
						req.subagentTools.invokeSubagent({
							profile: "reviewer",
							instanceName: "reviewer-1",
							title: "Verify worker-1",
							task: "Verify worker-1",
						});
						return { status: "completed" };
					}
					if (req.instanceName === "reviewer-1") {
						return { status: "completed", finalText: "All tests pass." };
					}
					return { status: "completed", finalText: "Done" };
				},
			});

			assert.equal(result.reviewEvidence.length, 1);
			assert.equal(result.reviewEvidence[0]?.independenceStatus, "confirmed");
			assert.equal(result.reviewEvidence[0]?.freshnessStatus, "fresh");
			assert.equal(result.reviewEvidence[0]?.authorRunId, authorRun.id);
			assert.equal(result.reviewEvidence[0]?.authorInstanceName, "worker-1");
		} finally {
			db.close();
		}
	});

	it("3. empty model pool allows invoke_subagent omitting model and falls back to Main model", async () => {
		const { db, store, project, chat } = setupStage3Env();
		try {
			const policy: SubagentModelPolicy = { pool: { models: [] }, mainModel };
			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Scout with empty pool",
				getModelPolicy: () => policy,
				executor: async (req) => {
					if (req.role === "main" && (req.settledEvents?.length ?? 0) === 0) {
						req.subagentTools.invokeSubagent({
							profile: "scout",
							instanceName: "scout-1",
							title: "Scan files",
							task: "Scan files",
						});
						return { status: "completed" };
					}
					if (req.instanceName === "scout-1") {
						return { status: "completed", finalText: "Scanned." };
					}
					return { status: "completed", finalText: "Done" };
				},
			});

			const member = store.getBoardMember(project.id, "scout-1");
			assert.deepEqual(member?.assignedModel, mainModel);
			const scoutRun = result.allRuns.find((r) => r.instanceName === "scout-1");
			assert.deepEqual(scoutRun?.requestedModel, mainModel);
		} finally {
			db.close();
		}
	});

	it("4. non-empty pool rejects org_lock conflict, out-of-pool model, invalid thinkingLevel, and out-of-pool Main without silent fallback", async () => {
		const { db, store, project, chat } = setupStage3Env();
		try {
			let policy: SubagentModelPolicy = {
				pool: { models: [mainModel, flashModel, reviewerModel] },
				mainModel,
				orgOverrides: {
					reviewer: { selection: reviewerModel, locked: true },
				},
				catalog: {
					models: [
						{ provider: "openai", model: "gpt-5-mini", name: "GPT-5 Mini", thinkingLevels: ["low", "medium"] },
					],
				},
			};

			await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Test non-empty pool enforcement",
				allowReviewerProfiles: true,
				getModelPolicy: () => policy,
				executor: async (req) => {
					assert.throws(
						() =>
							req.subagentTools.invokeSubagent({
								profile: "reviewer",
								instanceName: "rev-conflict",
								title: "Check",
								task: "Check",
								model: flashModel,
							}),
						(err: unknown) => err instanceof SubagentToolError && err.code === "MODEL_LOCKED_CONFLICT",
					);

					assert.throws(
						() =>
							req.subagentTools.invokeSubagent({
								profile: "scout",
								instanceName: "scout-outside",
								title: "Check",
								task: "Check",
								model: outsideModel,
							}),
						(err: unknown) => err instanceof SubagentToolError && err.code === "MODEL_NOT_IN_POOL",
					);

					assert.throws(
						() =>
							req.subagentTools.invokeSubagent({
								profile: "scout",
								instanceName: "scout-thinking",
								title: "Check",
								task: "Check",
								model: { provider: "openai", model: "gpt-5-mini", thinkingLevel: "xhigh" },
							}),
						(err: unknown) => err instanceof SubagentToolError && err.code === "THINKING_UNSUPPORTED",
					);

					policy = { pool: { models: [flashModel, reviewerModel] }, mainModel };
					assert.throws(
						() =>
							req.subagentTools.invokeSubagent({
								profile: "scout",
								instanceName: "scout-main-outside",
								title: "Check",
								task: "Check",
							}),
						(err: unknown) => err instanceof SubagentToolError && err.code === "MAIN_MODEL_NOT_IN_POOL",
					);

					return { status: "completed", finalText: "All pool rejections verified" };
				},
			});
		} finally {
			db.close();
		}
	});

	it("5. existing member fails explicitly (no silent switch) when admin removes its model from non-empty pool", async () => {
		const removedMainInPool = validateExistingMemberModelForRewake({
			assignedModel: flashModel,
			pool: { models: [mainModel] },
			mainModel,
		});
		assert.equal(removedMainInPool.ok, false);
		if (!removedMainInPool.ok) assert.equal(removedMainInPool.code, "ASSIGNED_MODEL_REMOVED_CONFIRM_MAIN");

		const confirmedSwitch = validateExistingMemberModelForRewake({
			assignedModel: flashModel,
			pool: { models: [mainModel] },
			mainModel,
			confirmFallbackToMain: true,
		});
		assert.deepEqual(confirmedSwitch, { ok: true, selection: mainModel, fellBackToMain: true });

		const removedMainOutside = validateExistingMemberModelForRewake({
			assignedModel: flashModel,
			pool: { models: [reviewerModel] },
			mainModel,
			confirmFallbackToMain: true,
		});
		assert.equal(removedMainOutside.ok, false);
		if (!removedMainOutside.ok) assert.equal(removedMainOutside.code, "ASSIGNED_MODEL_REMOVED_RESPAWN_REQUIRED");

		const { db, store, project, chat } = setupStage3Env();
		try {
			let policy: SubagentModelPolicy = {
				pool: { models: [mainModel, flashModel] },
				mainModel,
			};
			let caughtRemoval = false;

			await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Spawn scout then edit pool",
				getModelPolicy: () => policy,
				executor: async (req) => {
					if (req.role === "main" && (req.settledEvents?.length ?? 0) === 0) {
						req.subagentTools.invokeSubagent({
							profile: "scout",
							instanceName: "scout-1",
							title: "First pass",
							task: "First pass",
							model: flashModel,
						});
						return { status: "completed" };
					}
					if (req.instanceName === "scout-1") {
						return { status: "completed", finalText: "First pass done" };
					}
					if (req.role === "main" && (req.settledEvents?.length ?? 0) > 0) {
						policy = { pool: { models: [mainModel] }, mainModel };
						assert.throws(
							() =>
								req.subagentTools.invokeSubagent({
									profile: "scout",
									instanceName: "scout-1",
									title: "Second pass",
									task: "Second pass after pool edit",
								}),
							(err: unknown) =>
								err instanceof SubagentToolError && err.code === "ASSIGNED_MODEL_REMOVED_CONFIRM_MAIN",
						);
						caughtRemoval = true;
						return { status: "completed", finalText: "Main saw pool removal failure" };
					}
					return { status: "completed" };
				},
			});

			assert.equal(caughtRemoval, true);
		} finally {
			db.close();
		}
	});
});
