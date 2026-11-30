import { extractAssistantTextSegments } from "../../rpc/pi-rpc-worker.ts";
import type { MatterEventRecord } from "../../storage/repos/board-repo.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { Matter, TeamMember, WorkspaceLink } from "../../storage/types.ts";
import { buildProgressSnapshot, type DispatchMatterResult, type MatterRun } from "../types.ts";
import type { BoardRunState } from "./board-run-state.ts";

interface BoardOutcomeOptions {
	store: PersonalAgentStore;
	matter: Matter;
	workspace: WorkspaceLink | null;
	coordinatorBaseMember: TeamMember;
	effectiveOrgId: string | null;
	repoPath: string;
	run: MatterRun;
	state: BoardRunState;
	maxTotalSteps: number;
	onMatterStatusUpdated?: (event: { matterId: string; status: "open" | "waiting_user" }) => void;
	emitEvent: (event: MatterEventRecord) => void;
}

/** Classifies, persists and projects the final Board run result in one transaction boundary. */
export function persistBoardOutcome(options: BoardOutcomeOptions): DispatchMatterResult {
	const {
		store,
		matter,
		workspace,
		coordinatorBaseMember,
		effectiveOrgId,
		repoPath,
		run,
		state,
		maxTotalSteps,
		onMatterStatusUpdated,
		emitEvent,
	} = options;
	const stepLimitReached =
		state.totalSteps >= maxTotalSteps &&
		(state.wakeQueue.length > 0 || state.unresolvedTargets.size > 0) &&
		!run.cancelled &&
		!run.timedOut;
	const lastSummaryPost = state.summaryPost;
	const hasUnhandledFailure =
		state.coordinatorFailed ||
		Boolean(run.timedOut) ||
		stepLimitReached ||
		(state.workerFailures.length > 0 && !state.lastCoordinatorText && !lastSummaryPost);
	const failureDetail =
		state.coordinatorError ||
		(run.timedOut && run.controller.signal.reason instanceof Error ? run.controller.signal.reason.message : "") ||
		(stepLimitReached ? `已达到 ${maxTotalSteps} 个执行步骤的上限` : "") ||
		state.workerFailures.at(-1)?.error ||
		"未知执行异常";
	const summaryText = hasUnhandledFailure
		? run.timedOut
			? `Board 协作超过时限，本轮未完成：${failureDetail}`
			: stepLimitReached
				? `Board 协作达到运行步数上限，本轮未完成：${failureDetail}`
				: `看板总控执行失败，未能完成本轮协同：${failureDetail}。本轮可能已产生未完整记录的文件或外部副作用，请先核实后再决定是否重试。`
		: state.lastCoordinatorText ||
			(lastSummaryPost ? lastSummaryPost.body || lastSummaryPost.summary : "") ||
			state.clarificationSummary ||
			"已完成本轮看板协同。";

	const abortedReply =
		run.cancelReason === "shutdown"
			? "[服务关闭中断]\n\n服务关闭中断了本轮 Board 协作。重启后请检查看板与未处理帖子，确认外部操作结果后再决定是否继续。系统不会自动重放操作。"
			: "[已中断执行]\n\n已按你的要求停止本轮 Board 协作。未处理帖子保留在看板中，请检查后再决定是否继续。";
	const replyText = run.cancelled
		? abortedReply
		: state.pausedForHuman
			? `需要你确认后再继续推进：${state.clarificationSummary}`
			: summaryText;
	const terminationEventInput =
		run.cancelled || run.timedOut || stepLimitReached
			? {
					matterId: matter.id,
					runId: run.userMessageId || "board",
					agentId: "coordinator",
					eventType: "monitor_alert",
					payload: run.timedOut
						? { reason: "matter_turn_timeout", message: failureDetail }
						: stepLimitReached
							? { reason: "board_step_limit", message: failureDetail }
							: {
									reason: run.cancelReason === "shutdown" ? "host_shutdown_interrupted" : "user_cancelled",
									message: replyText,
								},
				}
			: undefined;

	const currentMatter = store.getMatter(matter.id) ?? matter;
	const finalStatus = state.pausedForHuman && !run.cancelled ? "waiting_user" : "open";
	const coordinatorResult = state.coordinatorResult;
	const coordinatorTexts = extractAssistantTextSegments(state.coordinatorAssistantMessages);
	const intermediateCoordinatorTexts =
		!run.cancelled && !hasUnhandledFailure && summaryText === state.lastCoordinatorText
			? coordinatorTexts.slice(0, -1)
			: coordinatorTexts;
	const persistedOutcome = store.persistBoardRunOutcome({
		matterId: matter.id,
		status: finalStatus,
		summary: replyText.slice(0, 240),
		...(terminationEventInput ? { terminationEvent: terminationEventInput } : {}),
		...(!state.pausedForHuman || run.cancelled
			? {
					leadingMessages: intermediateCoordinatorTexts.map((content, index) => ({
						matterId: matter.id,
						channel: "user" as const,
						senderType: "member" as const,
						senderId: coordinatorBaseMember.id,
						content,
						metadata: {
							turnSegment: "intermediate",
							segmentIndex: index + 1,
							workspaceId: workspace?.id ?? null,
							repoPath,
							orgId: effectiveOrgId,
							sourceUserMessageId: run.userMessageId,
						},
					})),
					finalMessage: {
						matterId: matter.id,
						channel: "user",
						senderType: "member",
						senderId: coordinatorBaseMember.id,
						content: replyText,
						metadata: {
							workspaceId: workspace?.id ?? null,
							repoPath,
							orgId: effectiveOrgId,
							sourceUserMessageId: run.userMessageId,
							...(hasUnhandledFailure ? { failed: true, error: failureDetail } : {}),
							...(run.cancelled ? { aborted: true, cancelReason: run.cancelReason ?? "user" } : {}),
							...(lastSummaryPost ? { boardPostNo: lastSummaryPost.postNo } : {}),
							...(run.effects.savedDocuments.length > 0 ? { spaceDocuments: run.effects.savedDocuments } : {}),
							...(run.effects.skillProposals.length > 0 ? { skillProposals: run.effects.skillProposals } : {}),
							progressSnapshot: buildProgressSnapshot({
								outcome: hasUnhandledFailure ? "failed" : run.cancelled ? "aborted" : "completed",
								progress: run.lastProgress,
								startedAtMs: run.startedAt,
								leadMember: coordinatorBaseMember,
							}),
						},
					},
				}
			: {}),
	});
	const finalMatter = persistedOutcome.matter;
	if (finalStatus === "open" && currentMatter.status === "waiting_user") {
		onMatterStatusUpdated?.({ matterId: matter.id, status: "open" });
	}
	if (persistedOutcome.terminationEvent) emitEvent(persistedOutcome.terminationEvent);
	return {
		matter: finalMatter,
		assignedMember: coordinatorBaseMember,
		workspace,
		replyText,
		runResult: coordinatorResult
			? {
					...coordinatorResult,
					aborted: Boolean(run.cancelled || run.timedOut || coordinatorResult.aborted),
				}
			: {
					disposition: "started",
					aborted: Boolean(run.cancelled || run.timedOut),
					assistantText: replyText,
					assistantMessages: [],
					toolExecutions: [],
					notices: [],
					dialogs: [],
					events: [],
				},
	};
}
