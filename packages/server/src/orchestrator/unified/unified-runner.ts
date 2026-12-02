/** Unified Stage 2 runner (P-1004-B): Main Agent direct path + board collaboration + Pi lightweight budget builders. */

import {
	type AgentProfileDto,
	type ModelSelection,
	normalizePiTools,
	projectAgentProfileSummaries,
	requiresWorkspaceWriteLock,
	type TaskRunActualModel,
} from "@pa/contracts";
import type { BoardModelPoolSettings } from "@pa/contracts/organization";
import type { ImageContent } from "@pa/pi-rpc";
import { SPEC_ALL_TOOLS, SPEC_READ_TOOLS } from "../../../../../pi-extensions/spec-graph/index.ts";
import { type BoardSchedulerLimits, UnifiedBoardScheduler } from "./board-scheduler.ts";
import {
	type BoardAddArgs,
	type BoardPostArgs,
	UnifiedBoardToolHandler,
	type UnifiedModelPolicy,
} from "./board-tools.ts";
import {
	captureWorkspaceTargetDigest,
	evaluateReviewFreshness,
	evaluateReviewIndependence,
	isReviewerInstance,
	type ReviewEvidenceRecord,
	validateExistingMemberModelForRewake,
	type WorkspaceTargetDigest,
} from "./review-evidence.ts";
import type { UnifiedBoardPostRecord, UnifiedRunStore, UnifiedTaskRunRecord } from "./run-state.ts";
import type { UnifiedSpaceTools } from "./space-tools.ts";
import { WorkspaceWriteQueue } from "./workspace-write-queue.ts";

/** Pi lightweight context & env budgets from P-1004-B §7. */
export const UNIFIED_MAIN_PROMPT_BUDGET_CHARS = 4_000;
export const UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS = 2_000;
export const UNIFIED_PA_ENV_BUDGET_BYTES = 4_096;

export interface UnifiedPiSpawnConfig {
	args: string[];
	env: Record<string, string>;
	systemPrompt: string;
	mcpServers: string[];
	extraExtensions: string[];
}

function formatStableModelPoolLines(pool: Pick<BoardModelPoolSettings, "models">): string[] {
	if (pool.models.length === 0) {
		return ["模型池：未限制（未指定模型时默认沿用 Main 模型）。"];
	}
	const sorted = pool.models
		.map((entry) => ({
			key: `${entry.provider}/${entry.model}/${entry.thinkingLevel ?? ""}`,
			label: entry.thinkingLevel
				? `${entry.provider}/${entry.model} (${entry.thinkingLevel})`
				: `${entry.provider}/${entry.model}`,
		}))
		.sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));

	const deduped: string[] = [];
	const seen = new Set<string>();
	for (const item of sorted) {
		if (seen.has(item.key)) continue;
		seen.add(item.key);
		deduped.push(item.label);
	}

	const shown = deduped.slice(0, 8);
	const hidden = deduped.length - shown.length;
	const suffix = hidden > 0 ? `；另有 ${hidden} 项` : "";
	return [`模型池（严格白名单）：${shown.join("，")}${suffix}`];
}

/**
 * Builds a cache-stable, byte-deterministic system prompt for Main Agent or a subagent.
 * Fixed inputs (profiles / modelPool / role / profile prompt) always yield identical bytes (Prompt-Cache friendly).
 * Never injects dynamic `Active tools:` lists, timestamps, or forced workflow routing.
 */
export function buildUnifiedSystemPrompt(input: {
	role: "main" | "subagent";
	profiles?: readonly AgentProfileDto[];
	modelPool?: Pick<BoardModelPoolSettings, "models"> | null;
	subagentProfile?: AgentProfileDto;
}): string {
	if (input.role === "main") {
		const summaries = projectAgentProfileSummaries(input.profiles ?? []);
		const lines = [
			"你是 Personal Agent 的全能通用主 Agent（Main Agent）。",
			"简单任务直接完成并回复用户；需要并行侦察、规划或分工时，通过 board_add 拉起子 Agent 并用 board_post 协作。",
			"对用户沟通唯一归口于主对话；子成员阻塞汇报到公告板 @main 后，由你裁决或统一向用户发起澄清。",
		];
		if (summaries.length > 0) {
			lines.push("", "可用子 Agent Profile（按名称排序）：");
			for (const summary of summaries) {
				const pinSuffix = summary.modelPinLabel ? ` [pin: ${summary.modelPinLabel}]` : "";
				lines.push(`- ${summary.name} (${summary.tools.join(",")}): ${summary.description}${pinSuffix}`);
			}
		}
		if (input.modelPool) {
			lines.push("", ...formatStableModelPoolLines(input.modelPool));
		}
		return lines.join("\n");
	}

	const profile = input.subagentProfile;
	const basePrompt = profile?.systemPrompt?.trim() || "你是受控协作子 Agent。";
	return [
		basePrompt,
		"协作规则：通过 board_post 向目标成员（或 @main）汇报结果；遇需用户拍板的阻塞统一 @main，不直接向用户发起澄清。",
	].join("\n\n");
}

/**
 * Builds native Pi CLI spawn config for `unified/` runs.
 * Enforces P-1004-B §5.4 red lines:
 * - Exact `--tools` allowlist (never `--tools *`).
 * - Subagents get zero MCP servers and zero non-essential extensions.
 * - `PA_*` env vars stay strictly compact (< 4 KiB).
 */
export function buildUnifiedPiSpawnConfig(input: {
	role: "main" | "subagent";
	tools: readonly string[];
	sessionFile: string;
	unifiedBoardExtensionPath?: string;
	spaceExtensionPath?: string;
	canSaveSpace?: boolean;
	specGraphExtensionPath?: string;
	specGraphSkillDir?: string;
	canWriteSpecs?: boolean;
	/** Optional `pa-extensions/workflow/pi/index.ts` path; strictly mounted only for `role === "main"`. */
	workflowExtensionPath?: string;
	bridgeUrl?: string;
	bridgeToken?: string;
	projectId?: string | null;
	instanceName: string;
	profiles?: readonly AgentProfileDto[];
	subagentProfile?: AgentProfileDto;
	skillDirs?: readonly string[];
}): UnifiedPiSpawnConfig {
	const spaceTools = input.spaceExtensionPath
		? input.canSaveSpace === false
			? ["read_space"]
			: ["read_space", "save_space_page"]
		: [];
	const specTools = input.specGraphExtensionPath
		? input.role === "main" && input.canWriteSpecs !== false
			? [...SPEC_ALL_TOOLS]
			: [...SPEC_READ_TOOLS]
		: [];
	const normalizedTools = normalizePiTools([
		...input.tools,
		...(input.unifiedBoardExtensionPath
			? input.role === "main"
				? ["board_add", "board_post"]
				: ["board_post"]
			: []),
		...spaceTools,
		...specTools,
	]);
	const args: string[] = ["--mode", "rpc", "--no-extensions", "--session", input.sessionFile];

	if (normalizedTools.length > 0) {
		args.push("--tools", normalizedTools.join(","));
	} else {
		args.push("--no-tools");
	}

	const extraExtensions: string[] = [];
	if (input.unifiedBoardExtensionPath) {
		args.push("--extension", input.unifiedBoardExtensionPath);
		extraExtensions.push(input.unifiedBoardExtensionPath);
	}
	if (input.spaceExtensionPath) {
		args.push("--extension", input.spaceExtensionPath);
		extraExtensions.push(input.spaceExtensionPath);
	}
	if (input.specGraphExtensionPath) {
		args.push("--extension", input.specGraphExtensionPath);
		extraExtensions.push(input.specGraphExtensionPath);
	}
	// Hard boundary (P-1008 S2): workflow router extension is strictly mounted for Main Agent only.
	if (input.role === "main" && input.workflowExtensionPath) {
		args.push("--extension", input.workflowExtensionPath);
		extraExtensions.push(input.workflowExtensionPath);
	}
	const combinedSkillDirs = [
		...(input.skillDirs ?? []),
		...(input.specGraphExtensionPath && input.specGraphSkillDir ? [input.specGraphSkillDir] : []),
	];
	for (const skillDir of combinedSkillDirs) {
		args.push("--skill", skillDir);
	}

	const env: Record<string, string> = {
		PA_UNIFIED_ROLE: input.role,
		PA_UNIFIED_INSTANCE: input.instanceName,
	};
	if (input.spaceExtensionPath && input.canSaveSpace === false) {
		env.PA_CAN_SAVE_SPACE = "false";
	}
	if (input.projectId) env.PA_UNIFIED_PROJECT_ID = input.projectId;
	if (input.bridgeUrl) env.PA_TEAM_BRIDGE_URL = input.bridgeUrl;
	if (input.bridgeToken) env.PA_TEAM_BRIDGE_TOKEN = input.bridgeToken;

	const systemPrompt = buildUnifiedSystemPrompt({
		role: input.role,
		profiles: input.profiles,
		subagentProfile: input.subagentProfile,
	});

	return {
		args,
		env,
		systemPrompt,
		mcpServers: [],
		extraExtensions,
	};
}

/** Computes total UTF-8 byte length of `PA_*` environment variables (budget < 4 KiB). */
export function measurePaEnvBytes(env: Record<string, string>): number {
	let total = 0;
	for (const [key, value] of Object.entries(env)) {
		if (!key.startsWith("PA_")) continue;
		total += Buffer.byteLength(`${key}=${value}\n`, "utf8");
	}
	return total;
}

export interface UnifiedTurnTools {
	boardAdd(args: BoardAddArgs): { memberName: string; postNo: number };
	boardPost(args: BoardPostArgs): { postNo: number; wakeTargets: string[]; ignoredSelfMention: boolean };
}

export interface UnifiedTurnExecutionRequest {
	run: UnifiedTaskRunRecord;
	role: "main" | "subagent";
	instanceName: string;
	tools: string[];
	systemPrompt: string;
	prompt: string;
	images?: ImageContent[];
	unreadPosts: UnifiedBoardPostRecord[];
	signal: AbortSignal;
	emitTextDelta(delta: string): void;
	boardTools: UnifiedTurnTools;
	spaceTools?: UnifiedSpaceTools;
	markWaitingHuman(): void;
}

export interface UnifiedTurnExecutionResult {
	status: "completed" | "failed" | "cancelled" | "waiting_human";
	finalText?: string;
	errorMessage?: string;
	/** Actual execution model evidence reported by Pi runtime_ready (P-0919 / P-1004-C). */
	actualModel?: TaskRunActualModel | null;
}

export type UnifiedTurnExecutor = (request: UnifiedTurnExecutionRequest) => Promise<UnifiedTurnExecutionResult>;

export interface RunUnifiedTurnInput {
	store: UnifiedRunStore;
	projectId: string;
	chatId: string;
	initiatorUserId: string;
	orgId?: string | null;
	userPrompt: string;
	images?: ImageContent[];
	spaceToolsFactory?: (ctx: {
		role: "main" | "subagent";
		instanceName: string;
		tools: readonly string[];
	}) => UnifiedSpaceTools | undefined;
	mainTools?: string[];
	mainSessionFile?: string;
	/** Stage 3: enables reviewer profiles (`read,grep,find,ls,bash`, no `edit`/`write`). */
	allowReviewerProfiles?: boolean;
	/** Stage 4: enables builtin write profiles (`edit`/`write`/`bash`) guarded by `WorkspaceWriteQueue`. */
	allowWriteProfiles?: boolean;
	/** Stage 3: dynamic model pool policy getter (empty pool = Main fallback; non-empty = strict whitelist). */
	getModelPolicy?: () => UnifiedModelPolicy | null;
	/** Stage 3: explicit confirmation to fall back to in-pool Main when an existing member's model was removed. */
	confirmFallbackToMain?: boolean;
	/** Stage 3/4: optional workspace dir(s) for drift detection and per-workspace serial write locking. */
	workspaceDir?: string | null;
	workspacePaths?: readonly string[];
	/** Stage 4: optional shared in-process write queue (defaults to a per-call queue). */
	writeQueue?: WorkspaceWriteQueue;
	captureTargetDigest?: () => WorkspaceTargetDigest;
	/** Stage 3: optional author TaskRun ID being reviewed; null/omitted yields `unconfirmed` independence. */
	reviewAuthorRunId?: string | null;
	signal?: AbortSignal;
	limits?: BoardSchedulerLimits;
	executor: UnifiedTurnExecutor;
}

export interface RunUnifiedTurnResult {
	mainRuns: UnifiedTaskRunRecord[];
	allRuns: UnifiedTaskRunRecord[];
	boardPosts: UnifiedBoardPostRecord[];
	reviewEvidence: ReviewEvidenceRecord[];
	finalReply: string;
	usedBoardCollaboration: boolean;
	circuitBroken: boolean;
	circuitBreakReason: string | null;
	cancelled: boolean;
	waitingHuman: boolean;
}

const DEFAULT_MAIN_TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"];

/**
 * Executes a user prompt through the unified Stage 2 loop:
 * - Simple tasks finish in a single Main Agent turn with 0 board posts and 0 scheduler overhead.
 * - Multi-agent tasks dynamically spawn read-only subagents via `board_add`, run them concurrently via
 *   `UnifiedBoardScheduler`, and settle cleanly back in Main without duplicate final replies.
 */
export async function runUnifiedTurn(input: RunUnifiedTurnInput): Promise<RunUnifiedTurnResult> {
	const access = input.store.checkProjectAccess({
		projectId: input.projectId,
		userId: input.initiatorUserId,
		orgId: input.orgId,
		mode: "execute",
	});
	if (!access.allowed) {
		throw new Error(access.reason);
	}

	const controller = new AbortController();
	const onExternalAbort = () => controller.abort(input.signal?.reason);
	if (input.signal) {
		if (input.signal.aborted) {
			controller.abort(input.signal.reason);
		} else {
			input.signal.addEventListener("abort", onExternalAbort, { once: true });
		}
	}
	const signal = controller.signal;

	const profiles = input.store.listAgentProfiles();
	const mainTools = input.mainTools ?? DEFAULT_MAIN_TOOLS;
	const initialModelPolicy = input.getModelPolicy?.() ?? null;
	const mainSystemPrompt = buildUnifiedSystemPrompt({
		role: "main",
		profiles,
		modelPool: initialModelPolicy?.pool ?? null,
	});
	const effectiveWorkspacePaths =
		input.workspacePaths && input.workspacePaths.length > 0
			? [...input.workspacePaths]
			: input.workspaceDir
				? [input.workspaceDir]
				: [];
	const writeQueue = input.writeQueue ?? new WorkspaceWriteQueue();

	let usedBoardCollaboration = false;
	let mainReadPostNo = input.store.listBoardPosts(input.projectId).at(-1)?.postNo ?? 0;
	let activeMainRunId: string | null = null;
	let waitingHuman = false;
	let circuitBroken = false;
	let circuitBreakReason: string | null = null;
	const mainRuns: UnifiedTaskRunRecord[] = [];
	let finalReply = "";

	let scheduler: UnifiedBoardScheduler | null = null;

	const toolHandler = new UnifiedBoardToolHandler(
		input.store,
		{
			onMemberAdded: (member) => {
				usedBoardCollaboration = true;
				scheduler?.enqueue(member.instanceName);
			},
			onPostCreated: (_post, wakeTargets) => {
				if (wakeTargets.some((target) => target !== "main")) {
					usedBoardCollaboration = true;
				}
				for (const target of wakeTargets) {
					scheduler?.enqueue(target);
				}
			},
		},
		{
			allowReviewerProfiles: input.allowReviewerProfiles ?? false,
			allowWriteProfiles: input.allowWriteProfiles ?? false,
			getModelPolicy: input.getModelPolicy,
		},
	);

	const makeBoardTools = (authorName: string): UnifiedTurnTools => ({
		boardAdd: (args) => {
			const res = toolHandler.boardAdd(
				{
					projectId: input.projectId,
					authorName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
				},
				args,
			);
			return { memberName: res.member.instanceName, postNo: res.post.postNo };
		},
		boardPost: (args) => {
			const res = toolHandler.boardPost(
				{
					projectId: input.projectId,
					authorName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
				},
				args,
			);
			return {
				postNo: res.post.postNo,
				wakeTargets: res.wakeTargets,
				ignoredSelfMention: res.ignoredSelfMention,
			};
		},
	});

	scheduler = new UnifiedBoardScheduler({
		store: input.store,
		projectId: input.projectId,
		signal,
		limits: input.limits,
		executeSubagentTurn: async (wakeCtx) => {
			const member = input.store.getBoardMember(input.projectId, wakeCtx.instanceName);
			if (!member) return { status: "failed", errorMessage: `成员 ${wakeCtx.instanceName} 不存在` };
			const profile = input.store.getAgentProfileByName(member.profileName);
			const sessionFile =
				member.piSessionFile ?? `/tmp/unified-sessions/${input.projectId}-${member.instanceName}.jsonl`;
			if (!member.piSessionFile) {
				input.store.updateMemberSessionFile(input.projectId, member.instanceName, sessionFile);
			}

			const currentPolicy = input.getModelPolicy?.() ?? null;
			let requestedModel: ModelSelection | null = member.assignedModel;
			if (currentPolicy && member.assignedModel) {
				const rewakeCheck = validateExistingMemberModelForRewake({
					assignedModel: member.assignedModel,
					pool: currentPolicy.pool,
					mainModel: currentPolicy.mainModel,
					confirmFallbackToMain: input.confirmFallbackToMain,
				});
				if (!rewakeCheck.ok) {
					const failedRun = input.store.createTaskRun({
						chatId: input.chatId,
						projectId: input.projectId,
						parentRunId: activeMainRunId,
						instanceName: member.instanceName,
						profileId: member.profileId,
						tools: member.tools,
						initiatorUserId: input.initiatorUserId,
						triggerPostNo: wakeCtx.maxDeliveredPostNo,
						requestedModel: member.assignedModel,
						piSessionFile: sessionFile,
					});
					input.store.transitionTaskRunStatus(failedRun.id, "failed", { errorMessage: rewakeCheck.message });
					return { status: "failed", errorMessage: rewakeCheck.message };
				}
				requestedModel = rewakeCheck.selection;
			}

			const run = input.store.createTaskRun({
				chatId: input.chatId,
				projectId: input.projectId,
				parentRunId: activeMainRunId,
				instanceName: member.instanceName,
				profileId: member.profileId,
				tools: member.tools,
				initiatorUserId: input.initiatorUserId,
				triggerPostNo: wakeCtx.maxDeliveredPostNo,
				requestedModel,
				piSessionFile: sessionFile,
			});

			const liveAccess = input.store.checkProjectAccess({
				projectId: input.projectId,
				userId: input.initiatorUserId,
				orgId: input.orgId,
				mode: "execute",
			});
			if (!liveAccess.allowed) {
				input.store.transitionTaskRunStatus(run.id, "failed", { errorMessage: liveAccess.reason });
				return { status: "failed", errorMessage: liveAccess.reason };
			}

			const runSubagentBody = async () => {
				input.store.transitionTaskRunStatus(run.id, "running");

				const captureDigest = () =>
					input.captureTargetDigest
						? input.captureTargetDigest()
						: captureWorkspaceTargetDigest(input.workspaceDir);
				const isReviewer = isReviewerInstance(member.profileName, member.tools);
				let reviewStartDigest: WorkspaceTargetDigest | null = null;
				if (isReviewer) {
					reviewStartDigest = captureDigest();
					const authorRun = input.reviewAuthorRunId ? input.store.getTaskRun(input.reviewAuthorRunId) : null;
					const independenceStatus = evaluateReviewIndependence({
						reviewerInstanceName: member.instanceName,
						reviewerSessionFile: sessionFile,
						authorRun: authorRun
							? {
									id: authorRun.id,
									instanceName: authorRun.instanceName,
									piSessionFile: authorRun.piSessionFile,
								}
							: null,
					});
					input.store.recordReviewEvidence({
						taskRunId: run.id,
						projectId: input.projectId,
						reviewerInstanceName: member.instanceName,
						reviewerSessionFile: sessionFile,
						authorRunId: authorRun?.id ?? null,
						authorInstanceName: authorRun?.instanceName ?? null,
						independenceStatus,
						startDigest: reviewStartDigest,
					});
				}

				const subSystemPrompt = buildUnifiedSystemPrompt({
					role: "subagent",
					subagentProfile: profile ?? undefined,
				});
				const promptText = wakeCtx.unreadPosts
					.map(
						(p) =>
							`#${p.postNo} [@${p.authorName} -> ${p.mentions.map((m) => `@${m}`).join(", ")}]\n${p.message}`,
					)
					.join("\n\n");

				const outcome = await input.executor({
					run: input.store.getTaskRun(run.id) ?? run,
					role: "subagent",
					instanceName: member.instanceName,
					tools: member.tools,
					systemPrompt: subSystemPrompt,
					prompt: promptText,
					unreadPosts: wakeCtx.unreadPosts,
					signal: wakeCtx.signal,
					emitTextDelta: (delta) => input.store.appendTaskRunOutputText(run.id, delta),
					boardTools: makeBoardTools(member.instanceName),
					spaceTools: input.spaceToolsFactory?.({
						role: "subagent",
						instanceName: member.instanceName,
						tools: member.tools,
					}),
					markWaitingHuman: () => {
						throw new Error("子 Agent 禁止直接进入 waiting_human，请通过 board_post(@main) 汇报");
					},
				});

				if (isReviewer && reviewStartDigest) {
					const endDigest = captureDigest();
					const freshness = evaluateReviewFreshness(reviewStartDigest, endDigest);
					input.store.finalizeReviewEvidence(run.id, endDigest, freshness);
				}

				const latestText = input.store.getTaskRun(run.id)?.outputText ?? "";
				const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;

				if (wakeCtx.signal.aborted || outcome.status === "cancelled") {
					input.store.transitionTaskRunStatus(run.id, "cancelled", {
						outputText: finalOutput,
						actualModel: outcome.actualModel,
					});
					return { status: "cancelled" as const };
				}
				if (outcome.status === "failed") {
					input.store.transitionTaskRunStatus(run.id, "failed", {
						errorMessage: outcome.errorMessage ?? "子成员执行失败",
						outputText: finalOutput,
						actualModel: outcome.actualModel,
					});
					return { status: "failed" as const, errorMessage: outcome.errorMessage };
				}
				input.store.transitionTaskRunStatus(run.id, "completed", {
					outputText: finalOutput,
					actualModel: outcome.actualModel,
				});
				return { status: "completed" as const };
			};

			try {
				const needsWriteLock = requiresWorkspaceWriteLock(member.tools) && effectiveWorkspacePaths.length > 0;
				return needsWriteLock
					? await writeQueue.runExclusive(effectiveWorkspacePaths, wakeCtx.signal, runSubagentBody)
					: await runSubagentBody();
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const status = wakeCtx.signal.aborted ? "cancelled" : "failed";
				input.store.transitionTaskRunStatus(run.id, status, {
					errorMessage: status === "failed" ? message : null,
				});
				return { status, errorMessage: message };
			}
		},
	});

	try {
		let nextPrompt = input.userPrompt;
		let unreadForMain: UnifiedBoardPostRecord[] = [];
		const maxMainRounds = 8;

		for (let round = 0; round < maxMainRounds; round += 1) {
			if (signal.aborted) break;

			const run = input.store.createTaskRun({
				chatId: input.chatId,
				projectId: input.projectId,
				parentRunId: null,
				instanceName: "main",
				profileId: null,
				tools: mainTools,
				initiatorUserId: input.initiatorUserId,
				triggerPostNo: unreadForMain.at(-1)?.postNo ?? null,
				piSessionFile: input.mainSessionFile ?? `/tmp/unified-sessions/${input.projectId}-main.jsonl`,
			});
			activeMainRunId = run.id;
			input.store.transitionTaskRunStatus(run.id, "running");

			let roundDispatchedBoard = false;
			const wrappedMainTools: UnifiedTurnTools = {
				boardAdd: (args) => {
					const res = makeBoardTools("main").boardAdd(args);
					roundDispatchedBoard = true;
					return res;
				},
				boardPost: (args) => {
					const res = makeBoardTools("main").boardPost(args);
					if (res.wakeTargets.some((t) => t !== "main")) {
						roundDispatchedBoard = true;
					}
					return res;
				},
			};

			let enteredWaitingHuman = false;
			const executeMainTurn = () =>
				input.executor({
					run: input.store.getTaskRun(run.id) ?? run,
					role: "main",
					instanceName: "main",
					tools: mainTools,
					systemPrompt: mainSystemPrompt,
					prompt: nextPrompt,
					images: round === 0 ? input.images : undefined,
					unreadPosts: unreadForMain,
					signal,
					emitTextDelta: (delta) => input.store.appendTaskRunOutputText(run.id, delta),
					boardTools: wrappedMainTools,
					spaceTools: input.spaceToolsFactory?.({
						role: "main",
						instanceName: "main",
						tools: mainTools,
					}),
					markWaitingHuman: () => {
						enteredWaitingHuman = true;
						waitingHuman = true;
						scheduler?.setPausedForHuman(true);
						input.store.transitionTaskRunStatus(run.id, "waiting_human");
					},
				});

			// Main holds the per-workspace write lock ONLY during its single turn and releases BEFORE scheduler.drain()
			// so spawned workers/reviewers can acquire the lock without Main->Worker deadlock (P-1004-D §1).
			const mainNeedsWriteLock = requiresWorkspaceWriteLock(mainTools) && effectiveWorkspacePaths.length > 0;
			const outcome = mainNeedsWriteLock
				? await writeQueue.runExclusive(effectiveWorkspacePaths, signal, executeMainTurn)
				: await executeMainTurn();

			const latestText = input.store.getTaskRun(run.id)?.outputText ?? "";
			const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;

			if (signal.aborted || outcome.status === "cancelled") {
				const updated = input.store.transitionTaskRunStatus(run.id, "cancelled", {
					outputText: finalOutput,
					actualModel: outcome.actualModel,
				});
				mainRuns.push(updated);
				finalReply = updated.outputText;
				await scheduler.drain();
				break;
			}
			if (enteredWaitingHuman || outcome.status === "waiting_human") {
				if (!enteredWaitingHuman) {
					waitingHuman = true;
					scheduler.setPausedForHuman(true);
					input.store.transitionTaskRunStatus(run.id, "waiting_human", {
						outputText: finalOutput,
						actualModel: outcome.actualModel,
					});
				}
				const updated = input.store.getTaskRun(run.id) ?? run;
				mainRuns.push(updated);
				finalReply = updated.outputText;
				break;
			}
			if (outcome.status === "failed") {
				const updated = input.store.transitionTaskRunStatus(run.id, "failed", {
					errorMessage: outcome.errorMessage ?? "Main Agent 执行失败",
					outputText: finalOutput,
					actualModel: outcome.actualModel,
				});
				mainRuns.push(updated);
				finalReply = updated.outputText;
				break;
			}

			const completedRun = input.store.transitionTaskRunStatus(run.id, "completed", {
				outputText: finalOutput,
				actualModel: outcome.actualModel,
			});
			mainRuns.push(completedRun);
			finalReply = completedRun.outputText;

			if (!roundDispatchedBoard) {
				// Direct path or final settlement turn: no further subagents dispatched.
				break;
			}

			// Wait for all active/coalesced subagents to settle before triggering Main settlement turn.
			const drainResult = await scheduler.drain();
			if (drainResult.circuitBroken) {
				circuitBroken = true;
				circuitBreakReason = drainResult.circuitBreakReason;
			}
			if (signal.aborted || drainResult.cancelled) break;

			unreadForMain = input.store.listBoardPosts(input.projectId, mainReadPostNo);
			if (unreadForMain.length > 0) {
				mainReadPostNo = unreadForMain[unreadForMain.length - 1]?.postNo ?? mainReadPostNo;
			}
			nextPrompt = [
				"公告板协作者已全部结算，请汇总以下进展并完成收口回复（如需继续协作可再次调用 board_add / board_post）：",
				...unreadForMain.map(
					(p) => `#${p.postNo} [@${p.authorName} -> ${p.mentions.map((m) => `@${m}`).join(", ")}]\n${p.message}`,
				),
			].join("\n\n");
		}
	} finally {
		input.signal?.removeEventListener("abort", onExternalAbort);
	}

	return {
		mainRuns,
		allRuns: input.store.listTaskRuns(input.projectId),
		boardPosts: input.store.listBoardPosts(input.projectId),
		reviewEvidence: input.store.listReviewEvidence(input.projectId),
		finalReply,
		usedBoardCollaboration,
		circuitBroken,
		circuitBreakReason,
		cancelled: signal.aborted,
		waitingHuman,
	};
}
