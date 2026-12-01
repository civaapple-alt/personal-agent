import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildUnifiedPiSpawnConfig,
	openUnifiedDatabase,
	REVIEWER_NON_SANDBOX_NOTICE,
	runUnifiedTurn,
	UnifiedBoardToolError,
	type UnifiedModelPolicy,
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
	it("1. reviewer spawn config excludes edit/write, includes bash + read-only tools + board_post, and records non-sandbox notice", () => {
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
			assert.ok(toolList.includes("board_post"));
			assert.equal(toolList.includes("edit"), false);
			assert.equal(toolList.includes("write"), false);
			assert.equal(toolList.includes("board_add"), false);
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
				// No reviewAuthorRunId linked -> independence must be explicitly marked unconfirmed.
				captureTargetDigest: () => {
					digestStep += 1;
					return {
						headCommit: "abc1234",
						dirtyDigest: digestStep === 1 ? "before-hash" : "after-hash-drifted",
					};
				},
				executor: async (req) => {
					if (req.role === "main" && req.unreadPosts.length === 0) {
						req.boardTools.boardAdd({
							profile: "reviewer",
							name: "reviewer-1",
							brief: "Inspect diff and run tests",
						});
						return { status: "completed", finalText: "Dispatched reviewer" };
					}
					if (req.instanceName === "reviewer-1") {
						req.boardTools.boardPost({
							mentions: ["main"],
							message: "Ran checks; 1 minor issue found in parser.ts:42.",
						});
						return {
							status: "completed",
							finalText: "Review report posted",
							actualModel: { provider: "openai", model: "gpt-5", thinkingLevel: "low" },
						};
					}
					return { status: "completed", finalText: "Main accepted review notes" };
				},
			});

			assert.equal(result.reviewEvidence.length, 1);
			const evidence = result.reviewEvidence[0];
			assert.equal(evidence?.reviewerInstanceName, "reviewer-1");
			assert.equal(evidence?.independenceStatus, "unconfirmed");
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
					if (req.role === "main" && req.unreadPosts.length === 0) {
						req.boardTools.boardAdd({ profile: "reviewer", name: "reviewer-1", brief: "Verify worker-1" });
						return { status: "completed" };
					}
					if (req.instanceName === "reviewer-1") {
						req.boardTools.boardPost({ mentions: ["main"], message: "All tests pass." });
						return { status: "completed" };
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

	it("3. empty model pool allows board_add omitting model and falls back to Main model", async () => {
		const { db, store, project, chat } = setupStage3Env();
		try {
			const policy: UnifiedModelPolicy = { pool: { models: [] }, mainModel };
			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Scout with empty pool",
				getModelPolicy: () => policy,
				executor: async (req) => {
					if (req.role === "main" && req.unreadPosts.length === 0) {
						req.boardTools.boardAdd({ profile: "scout", name: "scout-1", brief: "Scan files" });
						return { status: "completed" };
					}
					if (req.instanceName === "scout-1") {
						req.boardTools.boardPost({ mentions: ["main"], message: "Scanned." });
						return { status: "completed" };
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
			let policy: UnifiedModelPolicy = {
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
					// 4a. Locked org override conflict -> MODEL_LOCKED_CONFLICT
					assert.throws(
						() =>
							req.boardTools.boardAdd({
								profile: "reviewer",
								name: "rev-conflict",
								brief: "Check",
								model: flashModel,
							}),
						(err: unknown) => err instanceof UnifiedBoardToolError && err.code === "MODEL_LOCKED_CONFLICT",
					);

					// 4b. Explicit out-of-pool model -> MODEL_NOT_IN_POOL
					assert.throws(
						() =>
							req.boardTools.boardAdd({
								profile: "scout",
								name: "scout-outside",
								brief: "Check",
								model: outsideModel,
							}),
						(err: unknown) => err instanceof UnifiedBoardToolError && err.code === "MODEL_NOT_IN_POOL",
					);

					// 4c. Unsupported thinkingLevel -> THINKING_UNSUPPORTED
					assert.throws(
						() =>
							req.boardTools.boardAdd({
								profile: "scout",
								name: "scout-thinking",
								brief: "Check",
								model: { provider: "openai", model: "gpt-5-mini", thinkingLevel: "xhigh" },
							}),
						(err: unknown) => err instanceof UnifiedBoardToolError && err.code === "THINKING_UNSUPPORTED",
					);

					// 4d. Main model itself not in non-empty pool -> MAIN_MODEL_NOT_IN_POOL
					policy = { pool: { models: [flashModel, reviewerModel] }, mainModel };
					assert.throws(
						() =>
							req.boardTools.boardAdd({
								profile: "scout",
								name: "scout-main-outside",
								brief: "Check",
							}),
						(err: unknown) => err instanceof UnifiedBoardToolError && err.code === "MAIN_MODEL_NOT_IN_POOL",
					);

					return { status: "completed", finalText: "All pool rejections verified" };
				},
			});
		} finally {
			db.close();
		}
	});

	it("5. existing board member fails explicitly (no silent switch) when admin removes its model from non-empty pool", async () => {
		// Direct pure contract checks
		const removedMainInPool = validateExistingMemberModelForRewake({
			assignedModel: flashModel,
			pool: { models: [mainModel] },
			mainModel,
		});
		assert.equal(removedMainInPool.ok, false);
		if (!removedMainInPool.ok) assert.equal(removedMainInPool.code, "ASSIGNED_MODEL_REMOVED_CONFIRM_MAIN");

		// Explicit confirmation allows switching to in-pool Main
		const confirmedSwitch = validateExistingMemberModelForRewake({
			assignedModel: flashModel,
			pool: { models: [mainModel] },
			mainModel,
			confirmFallbackToMain: true,
		});
		assert.deepEqual(confirmedSwitch, { ok: true, selection: mainModel, fellBackToMain: true });

		// When Main is also not in pool, even confirmFallbackToMain cannot silently switch
		const removedMainOutside = validateExistingMemberModelForRewake({
			assignedModel: flashModel,
			pool: { models: [reviewerModel] },
			mainModel,
			confirmFallbackToMain: true,
		});
		assert.equal(removedMainOutside.ok, false);
		if (!removedMainOutside.ok) assert.equal(removedMainOutside.code, "ASSIGNED_MODEL_REMOVED_RESPAWN_REQUIRED");

		// End-to-end mid-session pool edit during runUnifiedTurn
		const { db, store, project, chat } = setupStage3Env();
		try {
			let policy: UnifiedModelPolicy = {
				pool: { models: [mainModel, flashModel] },
				mainModel,
			};

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Spawn scout then edit pool",
				getModelPolicy: () => policy,
				executor: async (req) => {
					if (req.role === "main" && req.unreadPosts.length === 0) {
						req.boardTools.boardAdd({
							profile: "scout",
							name: "scout-1",
							brief: "First pass",
							model: flashModel,
						});
						return { status: "completed" };
					}
					if (req.instanceName === "scout-1") {
						req.boardTools.boardPost({ mentions: ["main"], message: "First pass done" });
						return { status: "completed" };
					}
					if (req.role === "main" && req.unreadPosts.some((p) => p.message === "First pass done")) {
						// Admin removes flashModel from pool before second wakeup!
						policy = { pool: { models: [mainModel] }, mainModel };
						req.boardTools.boardPost({ mentions: ["scout-1"], message: "Second pass after pool edit" });
						return { status: "completed" };
					}
					return { status: "completed", finalText: "Main saw pool removal failure" };
				},
			});

			const scoutRuns = result.allRuns.filter((r) => r.instanceName === "scout-1");
			assert.equal(scoutRuns.length, 2);
			assert.equal(scoutRuns[0]?.status, "completed");
			assert.equal(scoutRuns[1]?.status, "failed");
			assert.match(scoutRuns[1]?.errorMessage ?? "", /已移出模型池（禁止静默替换）/);
		} finally {
			db.close();
		}
	});
});
