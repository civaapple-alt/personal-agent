/**
 * Unified runner (P-1010 S2):
 * - Main Agent direct path + pure-async `define_subagent` / `invoke_subagent` delegation
 * - SQLite pub-sub (`ProjectEventBus`) with single-batch Main wakeup & Stop suppression
 * - Single-instance FIFO `SubagentScheduler` + `WorkspaceWriteQueue` serial lock
 * - Direct user-to-subagent idle turn (`runDirectSubagentTurn`, no Main wakeup)
 */

import {
	type AgentProfileDto,
	normalizePiTools,
	type ProjectEventDto,
	projectAgentProfileSummaries,
	requiresWorkspaceWriteLock,
	type TaskRunActualModel,
	type TaskRunArtifactDto,
} from "@pa/contracts";
import type { BoardModelPoolSettings } from "@pa/contracts/organization";
import type { ImageContent } from "@pa/pi-rpc";
import { SPEC_ALL_TOOLS, SPEC_READ_TOOLS } from "../../../../../pi-extensions/spec-graph/index.ts";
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
import { SubagentScheduler } from "./subagent-scheduler.ts";
import {
	type DefineSubagentArgs,
	type InvokeSubagentArgs,
	type ReportArtifactsArgs,
	type SubagentInvokeResult,
	type SubagentModelPolicy,
	SubagentToolHandler,
} from "./subagent-tools.ts";
import { WorkspaceWriteQueue } from "./workspace-write-queue.ts";

/** Pi lightweight context & env budgets. */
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

export interface ActiveWorkerSteerHandle {
	runId: string;
	chatId: string;
	instanceName: string;
	steer(message: string, images?: ImageContent[]): Promise<boolean>;
}

export interface UnifiedTurnTools {
	defineSubagent(args: DefineSubagentArgs): { profile: { id: string; name: string; tools: string[] } };
	invokeSubagent(args: InvokeSubagentArgs): SubagentInvokeResult;
	reportArtifacts(args: ReportArtifactsArgs): { artifacts: TaskRunArtifactDto[] };
}

export interface UnifiedBackgroundCommandArgs {
	action: "start" | "list" | "output" | "stop";
	command?: string;
	id?: string;
	tailBytes?: number;
}

export interface UnifiedBackgroundCommandTools {
	execute(args: UnifiedBackgroundCommandArgs): Promise<unknown> | unknown;
}

export interface UnifiedTurnExecutionRequest {
	run: UnifiedTaskRunRecord;
	role: "main" | "subagent";
	instanceName: string;
	tools: string[];
	systemPrompt: string;
	prompt: string;
	images?: ImageContent[];
	settledEvents?: ProjectEventDto[];
	signal: AbortSignal;
	emitTextDelta: (delta: string) => void;
	subagentTools: UnifiedTurnTools;
	spaceTools?: UnifiedSpaceTools;
	backgroundCommandTools?: UnifiedBackgroundCommandTools;
	markWaitingHuman: () => void;
	registerSteerHandle?: (handle: ActiveWorkerSteerHandle) => () => void;
}

export interface UnifiedTurnExecutionResult {
	status: "completed" | "failed" | "cancelled" | "waiting_human";
	finalText?: string;
	errorMessage?: string;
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
	mainTools?: string[];
	mainSessionFile?: string;
	executor: UnifiedTurnExecutor;
	signal?: AbortSignal;
	maxSubagentSteps?: number;
	allowReviewerProfiles?: boolean;
	allowWriteProfiles?: boolean;
	getModelPolicy?: () => SubagentModelPolicy | null;
	confirmFallbackToMain?: boolean;
	workspaceDir?: string;
	workspacePaths?: string[];
	writeQueue?: WorkspaceWriteQueue;
	reviewAuthorRunId?: string | null;
	captureTargetDigest?: () => WorkspaceTargetDigest;
	spaceToolsFactory?: (ctx: {
		role: "main" | "subagent";
		instanceName: string;
		tools: readonly string[];
		activeRunId?: string | null;
	}) => UnifiedSpaceTools | undefined;
	registerSteerHandle?: (handle: ActiveWorkerSteerHandle) => () => void;
}

export interface RunUnifiedTurnResult {
	mainRuns: UnifiedTaskRunRecord[];
	allRuns: UnifiedTaskRunRecord[];
	boardPosts: UnifiedBoardPostRecord[];
	reviewEvidence: ReviewEvidenceRecord[];
	finalReply: string;
	usedSubagents: boolean;
	circuitBroken: boolean;
	cancelled: boolean;
	waitingHuman: boolean;
}

const DEFAULT_MAIN_TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"];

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
 * Fixed inputs always yield identical bytes (Prompt-Cache friendly).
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
			"简单任务直接完成并回复用户；需要并行侦察、规划、实现或独立审验时，使用 invoke_subagent 异步派工（需要自定义角色时先调用 define_subagent）。",
			"对用户沟通唯一归口于主对话；子代理完成后将结果通过系统总线自动汇总给你收口。",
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
		"协作规则：专注完成分配给你的任务；若用户在运行中发送纠偏，请合并考虑后一并交付结果；产出文档或工件写入自己的 Space 目录并用 report_artifacts 声明，完成后系统会自动向 Main 汇报。",
	].join("\n\n");
}

/**
 * Builds native Pi CLI spawn config for `unified/` runs.
 * Enforces exact `--tools` allowlist (never `--tools *`) and compact `PA_*` env (< 4 KiB).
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
	workflowExtensionPath?: string;
	askUserQuestionExtensionPath?: string;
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
	const hasBash = input.tools.includes("bash");
	const normalizedTools = normalizePiTools([
		...input.tools,
		...(input.unifiedBoardExtensionPath
			? input.role === "main"
				? ["define_subagent", "invoke_subagent"]
				: ["report_artifacts"]
			: []),
		...(input.unifiedBoardExtensionPath && hasBash ? ["background_command"] : []),
		...(input.role === "main" && input.askUserQuestionExtensionPath ? ["ask_user_question"] : []),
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
	if (input.role === "main" && input.workflowExtensionPath) {
		args.push("--extension", input.workflowExtensionPath);
		extraExtensions.push(input.workflowExtensionPath);
	}
	if (input.role === "main" && input.askUserQuestionExtensionPath) {
		args.push("--extension", input.askUserQuestionExtensionPath);
		extraExtensions.push(input.askUserQuestionExtensionPath);
	}

	const allSkillDirs = [...(input.skillDirs ?? []), ...(input.specGraphSkillDir ? [input.specGraphSkillDir] : [])];
	for (const skillDir of allSkillDirs) {
		if (skillDir.trim()) {
			args.push("--skill", skillDir.trim());
		}
	}

	const env: Record<string, string> = {
		PA_UNIFIED_ROLE: input.role,
		PA_UNIFIED_INSTANCE: input.instanceName,
	};
	if (input.projectId) env.PA_UNIFIED_PROJECT_ID = input.projectId;
	if (input.bridgeUrl) env.PA_TEAM_BRIDGE_URL = input.bridgeUrl;
	if (input.bridgeToken) env.PA_TEAM_BRIDGE_TOKEN = input.bridgeToken;
	if (input.unifiedBoardExtensionPath && hasBash) {
		env.PA_UNIFIED_HAS_BASH = "1";
	}
	if (input.spaceExtensionPath && input.canSaveSpace === false) {
		env.PA_CAN_SAVE_SPACE = "false";
	}
	if (input.specGraphExtensionPath && (input.role !== "main" || input.canWriteSpecs === false)) {
		env.PA_CAN_WRITE_SPECS = "false";
	}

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

/** Measures total UTF-8 byte size of `PA_*` environment variables. */
export function measurePaEnvBytes(env: Record<string, string>): number {
	let total = 0;
	for (const [key, value] of Object.entries(env)) {
		if (key.startsWith("PA_")) {
			total += Buffer.byteLength(`${key}=${value}\n`, "utf8");
		}
	}
	return total;
}

function formatSettledBatchPrompt(events: ProjectEventDto[]): string {
	const lines = [
		"以下子代理/后台任务已结算（单批聚合通知），请汇总结果并向用户收口回复（如需继续派工可再次调用 invoke_subagent）：",
	];
	for (const ev of events) {
		const p = ev.payload;
		const instanceName = String(p.instanceName ?? ev.producer);
		const title = String(p.title ?? "");
		const status = String(p.status ?? "completed");
		const summary = String(p.summary ?? "");
		const errorMessage = typeof p.errorMessage === "string" && p.errorMessage ? `\n错误：${p.errorMessage}` : "";
		const artifacts = Array.isArray(p.artifacts) ? (p.artifacts as TaskRunArtifactDto[]) : [];
		const artifactText =
			artifacts.length > 0
				? `\n自报成果：${artifacts.map((a) => `${a.label}${a.path ? ` (${a.path})` : ""}`).join("、")}`
				: "";
		lines.push(
			`--- [${ev.eventType} #${ev.seq}] @${instanceName} · ${title || ev.runId || ""} (${status}) ---\n${summary || "(无文本输出)"}${errorMessage}${artifactText}`,
		);
	}
	return lines.join("\n\n");
}

/**
 * Executes a user prompt on Main Agent with pure-async subagent delegation,
 * single-instance FIFO queueing, SQLite pub-sub single-batch Main aggregation, and Stop suppression.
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

	let usedSubagents = false;
	let waitingHuman = false;
	const mainRuns: UnifiedTaskRunRecord[] = [];
	let finalReply = "";

	let scheduler: SubagentScheduler | null = null;

	const toolHandler = new SubagentToolHandler(
		input.store,
		{
			onTaskDispatched: (info) => {
				usedSubagents = true;
				return (
					scheduler?.enqueue({
						runId: info.run.id,
						instanceName: info.member.instanceName,
						title: info.title,
						task: info.task,
						dispatchedSeq: info.dispatchedSeq,
					}) ?? "queued"
				);
			},
		},
		{
			allowReviewerProfiles: input.allowReviewerProfiles ?? true,
			allowWriteProfiles: input.allowWriteProfiles ?? true,
			getModelPolicy: input.getModelPolicy,
			resolveSessionFile: (projectId, instanceName) => `/tmp/unified-sessions/${projectId}-${instanceName}.jsonl`,
		},
	);

	const makeTurnTools = (authorName: string, activeRunId: string | null): UnifiedTurnTools => ({
		defineSubagent: (args) =>
			toolHandler.defineSubagent(
				{
					projectId: input.projectId,
					authorName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId,
				},
				args,
			),
		invokeSubagent: (args) =>
			toolHandler.invokeSubagent(
				{
					projectId: input.projectId,
					authorName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId,
				},
				args,
			),
		reportArtifacts: (args) =>
			toolHandler.reportArtifacts(
				{
					projectId: input.projectId,
					authorName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId,
				},
				args,
			),
	});

	scheduler = new SubagentScheduler({
		maxSteps: input.maxSubagentSteps ?? 32,
		signal,
		runTask: async (scheduled) => {
			const member = input.store.getBoardMember(input.projectId, scheduled.instanceName);
			const run = input.store.getTaskRun(scheduled.runId);
			if (!member || !run) return;

			const profile = input.store.getAgentProfileByName(member.profileName);
			const sessionFile =
				member.piSessionFile ?? `/tmp/unified-sessions/${input.projectId}-${member.instanceName}.jsonl`;
			if (!member.piSessionFile) {
				input.store.updateMemberSessionFile(input.projectId, member.instanceName, sessionFile);
			}

			const currentPolicy = input.getModelPolicy?.() ?? null;
			if (currentPolicy && member.assignedModel) {
				const rewakeCheck = validateExistingMemberModelForRewake({
					assignedModel: member.assignedModel,
					pool: currentPolicy.pool,
					mainModel: currentPolicy.mainModel,
					confirmFallbackToMain: input.confirmFallbackToMain,
				});
				if (!rewakeCheck.ok) {
					input.store.settleTaskRunWithEvent(run.id, "failed", {
						errorMessage: rewakeCheck.message,
						ackDispatchedSeq: scheduled.dispatchedSeq,
					});
					return;
				}
			}

			const liveAccess = input.store.checkProjectAccess({
				projectId: input.projectId,
				userId: input.initiatorUserId,
				orgId: input.orgId,
				mode: "execute",
			});
			if (!liveAccess.allowed) {
				input.store.settleTaskRunWithEvent(run.id, "failed", {
					errorMessage: liveAccess.reason,
					ackDispatchedSeq: scheduled.dispatchedSeq,
				});
				return;
			}

			const runSubagentBody = async () => {
				input.store.transitionTaskRunStatus(run.id, "running", { piSessionFile: sessionFile });

				const captureDigest = () =>
					input.captureTargetDigest
						? input.captureTargetDigest()
						: captureWorkspaceTargetDigest(input.workspaceDir);
				const isReviewer = isReviewerInstance(member.profileName, member.tools);
				let reviewStartDigest: WorkspaceTargetDigest | null = null;
				if (isReviewer) {
					reviewStartDigest = captureDigest();
					const resolvedAuthorRun =
						(input.reviewAuthorRunId ? input.store.getTaskRun(input.reviewAuthorRunId) : null) ??
						input.store
							.listTaskRuns(input.projectId)
							.filter(
								(r) => r.id !== run.id && r.instanceName !== member.instanceName && r.status === "completed",
							)
							.at(-1) ??
						null;
					const independenceStatus = evaluateReviewIndependence({
						reviewerInstanceName: member.instanceName,
						reviewerSessionFile: sessionFile,
						authorRun: resolvedAuthorRun
							? {
									id: resolvedAuthorRun.id,
									instanceName: resolvedAuthorRun.instanceName,
									piSessionFile: resolvedAuthorRun.piSessionFile,
								}
							: null,
					});
					input.store.recordReviewEvidence({
						taskRunId: run.id,
						projectId: input.projectId,
						reviewerInstanceName: member.instanceName,
						reviewerSessionFile: sessionFile,
						authorRunId: resolvedAuthorRun?.id ?? null,
						authorInstanceName: resolvedAuthorRun?.instanceName ?? null,
						independenceStatus,
						startDigest: reviewStartDigest,
					});
				}

				const subSystemPrompt = buildUnifiedSystemPrompt({
					role: "subagent",
					subagentProfile: profile ?? undefined,
				});

				const outcome = await input.executor({
					run: input.store.getTaskRun(run.id) ?? run,
					role: "subagent",
					instanceName: member.instanceName,
					tools: member.tools,
					systemPrompt: subSystemPrompt,
					prompt: `任务标题：${scheduled.title}\n\n${scheduled.task}`,
					signal,
					emitTextDelta: (delta) => input.store.appendTaskRunOutputText(run.id, delta),
					subagentTools: makeTurnTools(member.instanceName, run.id),
					spaceTools: input.spaceToolsFactory?.({
						role: "subagent",
						instanceName: member.instanceName,
						tools: member.tools,
						activeRunId: run.id,
					}),
					markWaitingHuman: () => {
						throw new Error("子 Agent 禁止直接进入 waiting_human，请返回阻塞说明由 Main 裁决");
					},
					registerSteerHandle: input.registerSteerHandle,
				});

				if (isReviewer && reviewStartDigest) {
					const endDigest = captureDigest();
					const freshness = evaluateReviewFreshness(reviewStartDigest, endDigest);
					input.store.finalizeReviewEvidence(run.id, endDigest, freshness);
				}

				const latestText = input.store.getTaskRun(run.id)?.outputText ?? "";
				const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;

				if (signal.aborted || outcome.status === "cancelled") {
					input.store.settleTaskRunWithEvent(run.id, "cancelled", {
						outputText: finalOutput,
						actualModel: outcome.actualModel,
						ackDispatchedSeq: scheduled.dispatchedSeq,
					});
					return;
				}
				if (outcome.status === "failed") {
					input.store.settleTaskRunWithEvent(run.id, "failed", {
						errorMessage: outcome.errorMessage ?? "子成员执行失败",
						outputText: finalOutput,
						actualModel: outcome.actualModel,
						ackDispatchedSeq: scheduled.dispatchedSeq,
					});
					return;
				}
				input.store.settleTaskRunWithEvent(run.id, "completed", {
					outputText: finalOutput,
					actualModel: outcome.actualModel,
					ackDispatchedSeq: scheduled.dispatchedSeq,
				});
			};

			try {
				const needsWriteLock = requiresWorkspaceWriteLock(member.tools) && effectiveWorkspacePaths.length > 0;
				if (needsWriteLock) {
					await writeQueue.runExclusive(effectiveWorkspacePaths, signal, runSubagentBody);
				} else {
					await runSubagentBody();
				}
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const status = signal.aborted ? "cancelled" : "failed";
				input.store.settleTaskRunWithEvent(run.id, status, {
					errorMessage: status === "failed" ? message : null,
					ackDispatchedSeq: scheduled.dispatchedSeq,
				});
			}
		},
	});

	try {
		let nextPrompt = input.userPrompt;
		let pendingBatch: ProjectEventDto[] = [];
		const maxMainRounds = 8;

		for (let round = 0; round < maxMainRounds; round += 1) {
			if (signal.aborted) {
				input.store.events.suppressPendingWakeups(input.projectId, "main");
				break;
			}

			const run = input.store.createTaskRun({
				chatId: input.chatId,
				projectId: input.projectId,
				parentRunId: null,
				instanceName: "main",
				profileId: null,
				tools: mainTools,
				initiatorUserId: input.initiatorUserId,
				title: round === 0 ? input.userPrompt.trim().slice(0, 80) : "汇总子代理结果",
				triggerSource: "user_main",
				piSessionFile: input.mainSessionFile ?? `/tmp/unified-sessions/${input.projectId}-main.jsonl`,
			});
			input.store.transitionTaskRunStatus(run.id, "running");

			let roundDispatchedSubagent = false;
			const baseMainTools = makeTurnTools("main", run.id);
			const wrappedMainTools: UnifiedTurnTools = {
				defineSubagent: (args) => baseMainTools.defineSubagent(args),
				invokeSubagent: (args) => {
					const res = baseMainTools.invokeSubagent(args);
					roundDispatchedSubagent = true;
					return res;
				},
				reportArtifacts: (args) => baseMainTools.reportArtifacts(args),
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
					settledEvents: pendingBatch,
					signal,
					emitTextDelta: (delta) => input.store.appendTaskRunOutputText(run.id, delta),
					subagentTools: wrappedMainTools,
					spaceTools: input.spaceToolsFactory?.({
						role: "main",
						instanceName: "main",
						tools: mainTools,
						activeRunId: run.id,
					}),
					markWaitingHuman: () => {
						enteredWaitingHuman = true;
						waitingHuman = true;
						input.store.transitionTaskRunStatus(run.id, "waiting_human");
					},
				});

			// Main holds the per-workspace write lock ONLY during its own turn and releases BEFORE scheduler.drain()
			// so pure-async invoked workers can acquire the lock without Main->Worker deadlock.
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
				input.store.events.suppressPendingWakeups(input.projectId, "main");
				await scheduler.drain();
				input.store.events.suppressPendingWakeups(input.projectId, "main");
				break;
			}
			if (enteredWaitingHuman || outcome.status === "waiting_human") {
				if (!enteredWaitingHuman) {
					waitingHuman = true;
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

			// Ack the settled events consumed by this Main round monotonically.
			if (pendingBatch.length > 0) {
				const maxSeq = pendingBatch[pendingBatch.length - 1]!.seq;
				input.store.events.ackConsumerOffset(input.projectId, "main", maxSeq);
				pendingBatch = [];
			}

			if (!roundDispatchedSubagent) {
				// Check if any newly settled wakeable events arrived while Main was busy; otherwise finish.
				const lateBatch = input.store.events.listUnconsumedEvents(input.projectId, "main", { onlyWakeable: true });
				if (lateBatch.length === 0) break;
				pendingBatch = lateBatch;
				nextPrompt = formatSettledBatchPrompt(pendingBatch);
				continue;
			}

			// Wait for all dispatched/queued subagents to settle, then wake Main in ONE single aggregated batch.
			await scheduler.drain();
			if (signal.aborted) {
				input.store.events.suppressPendingWakeups(input.projectId, "main");
				break;
			}

			pendingBatch = input.store.events.listUnconsumedEvents(input.projectId, "main", { onlyWakeable: true });
			if (pendingBatch.length === 0) break;
			nextPrompt = formatSettledBatchPrompt(pendingBatch);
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
		usedSubagents,
		circuitBroken: scheduler.stats.circuitBroken,
		cancelled: signal.aborted,
		waitingHuman,
	};
}

/**
 * Runs an idle direct user follow-up on a named subagent tab (`triggerSource = "user_direct_subagent"`).
 * Uses the subagent's own Pi `--session` and profile tools, and NEVER publishes `task.settled` to Main.
 */
export async function runDirectSubagentTurn(input: {
	store: UnifiedRunStore;
	projectId: string;
	chatId: string;
	instanceName: string;
	initiatorUserId: string;
	orgId?: string | null;
	userPrompt: string;
	images?: ImageContent[];
	executor: UnifiedTurnExecutor;
	signal?: AbortSignal;
	workspacePaths?: string[];
	writeQueue?: WorkspaceWriteQueue;
	spaceToolsFactory?: RunUnifiedTurnInput["spaceToolsFactory"];
	registerSteerHandle?: (handle: ActiveWorkerSteerHandle) => () => void;
}): Promise<UnifiedTaskRunRecord> {
	const access = input.store.checkProjectAccess({
		projectId: input.projectId,
		userId: input.initiatorUserId,
		orgId: input.orgId,
		mode: "execute",
	});
	if (!access.allowed) {
		throw new Error(access.reason);
	}

	const member = input.store.getBoardMember(input.projectId, input.instanceName);
	if (!member) {
		throw new Error(`未找到子代理实例：${input.instanceName}`);
	}
	const profile = input.store.getAgentProfileByName(member.profileName);
	const sessionFile = member.piSessionFile ?? `/tmp/unified-sessions/${input.projectId}-${member.instanceName}.jsonl`;
	if (!member.piSessionFile) {
		input.store.updateMemberSessionFile(input.projectId, member.instanceName, sessionFile);
	}

	const run = input.store.createTaskRun({
		chatId: input.chatId,
		projectId: input.projectId,
		parentRunId: null,
		instanceName: member.instanceName,
		profileId: member.profileId,
		tools: member.tools,
		initiatorUserId: input.initiatorUserId,
		title: input.userPrompt.trim().slice(0, 80),
		triggerSource: "user_direct_subagent",
		requestedModel: member.assignedModel,
		piSessionFile: sessionFile,
	});

	const controller = new AbortController();
	const onExternalAbort = () => controller.abort(input.signal?.reason);
	if (input.signal) {
		if (input.signal.aborted) controller.abort(input.signal.reason);
		else input.signal.addEventListener("abort", onExternalAbort, { once: true });
	}
	const signal = controller.signal;
	const writeQueue = input.writeQueue ?? new WorkspaceWriteQueue();
	const subSystemPrompt = buildUnifiedSystemPrompt({
		role: "subagent",
		subagentProfile: profile ?? undefined,
	});

	const toolHandler = new SubagentToolHandler(input.store);
	const subagentTools: UnifiedTurnTools = {
		defineSubagent: (args) =>
			toolHandler.defineSubagent(
				{
					projectId: input.projectId,
					authorName: member.instanceName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId: run.id,
				},
				args,
			),
		invokeSubagent: (args) =>
			toolHandler.invokeSubagent(
				{
					projectId: input.projectId,
					authorName: member.instanceName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId: run.id,
				},
				args,
			),
		reportArtifacts: (args) =>
			toolHandler.reportArtifacts(
				{
					projectId: input.projectId,
					authorName: member.instanceName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId: run.id,
				},
				args,
			),
	};

	const execBody = async () => {
		input.store.transitionTaskRunStatus(run.id, "running");
		const outcome = await input.executor({
			run: input.store.getTaskRun(run.id) ?? run,
			role: "subagent",
			instanceName: member.instanceName,
			tools: member.tools,
			systemPrompt: subSystemPrompt,
			prompt: input.userPrompt,
			images: input.images,
			signal,
			emitTextDelta: (delta) => input.store.appendTaskRunOutputText(run.id, delta),
			subagentTools,
			spaceTools: input.spaceToolsFactory?.({
				role: "subagent",
				instanceName: member.instanceName,
				tools: member.tools,
				activeRunId: run.id,
			}),
			markWaitingHuman: () => {
				throw new Error("子 Agent 禁止直接进入 waiting_human");
			},
			registerSteerHandle: input.registerSteerHandle,
		});

		const latestText = input.store.getTaskRun(run.id)?.outputText ?? "";
		const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;
		const terminal =
			signal.aborted || outcome.status === "cancelled"
				? "cancelled"
				: outcome.status === "failed"
					? "failed"
					: "completed";
		// settleTaskRunWithEvent sees triggerSource === "user_direct_subagent" and does NOT publish task.settled to Main.
		return input.store.settleTaskRunWithEvent(run.id, terminal, {
			outputText: finalOutput,
			errorMessage: terminal === "failed" ? (outcome.errorMessage ?? "子成员执行失败") : null,
			actualModel: outcome.actualModel,
		}).run;
	};

	try {
		const needsWriteLock = requiresWorkspaceWriteLock(member.tools) && (input.workspacePaths?.length ?? 0) > 0;
		return needsWriteLock ? await writeQueue.runExclusive(input.workspacePaths!, signal, execBody) : await execBody();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const terminal = signal.aborted ? "cancelled" : "failed";
		return input.store.settleTaskRunWithEvent(run.id, terminal, {
			errorMessage: terminal === "failed" ? message : null,
		}).run;
	} finally {
		input.signal?.removeEventListener("abort", onExternalAbort);
	}
}
