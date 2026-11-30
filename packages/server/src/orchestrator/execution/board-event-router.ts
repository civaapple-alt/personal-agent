import type { BoardMemberRecord, BoardPostRecord, MatterEventRecord } from "../../storage/repos/board-repo.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { Matter, TeamMember, WorkspaceLink } from "../../storage/types.ts";
import { type DispatchProgressEvent, type MatterRun, truncateInline } from "../types.ts";
import type { BoardRunState } from "./board-run-state.ts";

interface BoardEventRouterOptions {
	store: PersonalAgentStore;
	matter: Matter;
	workspace: WorkspaceLink | null;
	coordinatorBaseMember: TeamMember;
	effectiveOrgId: string | null;
	repoPath: string;
	run: MatterRun;
	state: BoardRunState;
	maxReworkRounds: number;
	enqueueAgent: (agentId: string) => void;
	emitPost: (post: BoardPostRecord) => void;
	emitMember: (member: BoardMemberRecord) => void;
	emitEvent: (event: MatterEventRecord) => void;
	emitDispatchProgress: (progress: DispatchProgressEvent) => void;
	onMatterStatusUpdated?: (event: { matterId: string; status: "open" | "waiting_user" }) => void;
}

function shouldWakeCoordinatorOnPost(post: BoardPostRecord): boolean {
	if (post.authorType === "agent" && post.authorId === "coordinator") return false;
	if (post.mentions.includes("coordinator")) return true;
	if (post.kind === "escalate" || post.kind === "summary") return true;
	return (
		post.kind === "clarification" &&
		post.authorType === "agent" &&
		!post.mentions.includes("user") &&
		post.mentions.length === 0
	);
}

function resolveReworkTarget(post: BoardPostRecord, memberMap: Map<string, BoardMemberRecord>): string | null {
	const explicitAuthor = post.verification?.authorAgentId?.trim();
	if (explicitAuthor && explicitAuthor !== "coordinator" && memberMap.has(explicitAuthor)) {
		return explicitAuthor;
	}
	for (const mention of post.mentions) {
		if (mention !== "coordinator" && mention !== "user" && mention !== "monitor" && memberMap.has(mention)) {
			return mention;
		}
	}
	const targetHint = post.verification?.target?.trim();
	return targetHint && targetHint !== "coordinator" && memberMap.has(targetHint) ? targetHint : null;
}

/** Routes every persisted Board post through one wake, HITL, rework and summary state transition. */
export function createBoardEventRouter(options: BoardEventRouterOptions) {
	const {
		store,
		matter,
		workspace,
		coordinatorBaseMember,
		effectiveOrgId,
		repoPath,
		run,
		state,
		maxReworkRounds,
		enqueueAgent,
		emitPost,
		emitMember,
		emitEvent,
		emitDispatchProgress,
		onMatterStatusUpdated,
	} = options;

	const routePostCreated = (post: BoardPostRecord, persistedClarification?: { member: BoardMemberRecord }): void => {
		state.lastActivityAt = Date.now();
		emitPost(post);

		const memberMap = new Map(store.listBoardMembers(matter.id).map((member) => [member.agentId, member]));
		if (post.authorType === "agent") {
			if (
				post.kind === "handoff" ||
				post.kind === "verify_pass" ||
				post.kind === "verify_rework" ||
				post.kind === "escalate" ||
				post.kind === "summary"
			) {
				state.unresolvedTargets.delete(post.authorId);
			}
			if (post.kind === "verify_pass") {
				state.needsCoordinatorSummary = true;
				const passedTarget = post.verification?.authorAgentId?.trim() || post.verification?.target?.trim() || "";
				if (passedTarget) state.reworkCounts.delete(passedTarget);
			}
			if (post.authorId === "coordinator" && post.kind === "summary") {
				state.coordinatorSummarized = true;
				state.needsCoordinatorSummary = false;
				state.summaryPost = post;
			}
		}

		if (post.kind === "verify_rework") {
			const reworkTarget = resolveReworkTarget(post, memberMap);
			if (reworkTarget) {
				const nextReworkCount = (state.reworkCounts.get(reworkTarget) ?? 0) + 1;
				state.reworkCounts.set(reworkTarget, nextReworkCount);
				if (nextReworkCount >= maxReworkRounds) {
					state.unresolvedTargets.delete(reworkTarget);
					const alertEvent = store.appendEvent({
						matterId: matter.id,
						runId: run.userMessageId || "board",
						agentId: reworkTarget,
						boardPostNo: post.postNo,
						eventType: "monitor_alert",
						payload: {
							targetAgentId: reworkTarget,
							reworkCount: nextReworkCount,
							maxReworkRounds,
							reason: "rework_limit_exceeded",
						},
					});
					emitEvent(alertEvent);
					const escalatePost = store.createBoardPost({
						matterId: matter.id,
						authorType: "monitor",
						authorId: "monitor",
						kind: "escalate",
						mentions: ["coordinator"],
						refPostNos: [post.postNo],
						summary: `@monitor 熔断告警：@${reworkTarget} 连续返工达到上限 (${nextReworkCount}/${maxReworkRounds})，已停止自动派发并升级 @coordinator 裁决。`,
						body: "",
						orgId: effectiveOrgId,
						workspaceId: workspace?.id ?? null,
					});
					routePostCreated(escalatePost);
					return;
				}
			}
		}

		if (post.kind === "clarification" && post.mentions.includes("user")) {
			state.pausedForHuman = true;
			state.clarificationSummary = post.summary;
			if (post.authorType === "agent") {
				state.blockedHumanTargets.add(post.authorId);
				const blocked =
					persistedClarification?.member ??
					store.updateBoardMemberState(matter.id, post.authorId, { status: "blocked_human" });
				if (blocked) emitMember(blocked);
			}
			if (!persistedClarification) store.updateMatterStatus(matter.id, "waiting_user");
			onMatterStatusUpdated?.({ matterId: matter.id, status: "waiting_user" });
			if (!persistedClarification) {
				store.appendMessage({
					matterId: matter.id,
					channel: "user",
					senderType: "member",
					senderId: coordinatorBaseMember.id,
					content: post.body ? `${post.summary}\n\n${post.body}` : post.summary,
					metadata: {
						workspaceId: workspace?.id ?? null,
						repoPath,
						orgId: effectiveOrgId,
						sourceUserMessageId: run.userMessageId,
						boardPostNo: post.postNo,
						humanDecision: {
							version: 1,
							status: "pending",
							revision: 1,
							requests: [
								{
									id: `bclar_${post.postNo}`,
									kind: "clarification",
									question: post.summary,
									context: post.body || undefined,
								},
							],
						},
					},
				});
			}
			emitDispatchProgress({
				stage: "waiting_user",
				label: `等待人工确认：${truncateInline(post.summary, 48)}`,
			});
			return;
		}
		if (post.authorType === "user" && post.kind === "clarification" && !post.mentions.includes("user")) {
			const answeredTargets = post.mentions.length > 0 ? post.mentions : [...state.blockedHumanTargets];
			for (const target of answeredTargets) state.blockedHumanTargets.delete(target);
			if (state.blockedHumanTargets.size === 0) {
				state.pausedForHuman = false;
				state.clarificationSummary = "";
			}
		}

		if (post.kind === "assign" || post.kind === "handoff" || post.kind === "verify_rework") {
			for (const target of post.mentions) {
				const targetMember = memberMap.get(target);
				if (targetMember && targetMember.agentId !== "coordinator") {
					state.unresolvedTargets.add(targetMember.agentId);
				}
			}
		}

		const targetsToWake = new Set<string>();
		for (const mention of post.mentions) {
			if (mention === "user" || mention === post.authorId) continue;
			if (mention === "coordinator") {
				if (shouldWakeCoordinatorOnPost(post)) targetsToWake.add("coordinator");
			} else if (memberMap.has(mention)) {
				targetsToWake.add(mention);
			}
		}
		if (!targetsToWake.has("coordinator") && shouldWakeCoordinatorOnPost(post)) {
			targetsToWake.add("coordinator");
		}
		for (const targetId of targetsToWake) enqueueAgent(targetId);
	};

	return routePostCreated;
}
