import { resolve } from "node:path";
import type { BoardPostKind } from "@pa/contracts/board";
import { extractAssistantTextSegments, type PromptRunResult } from "../../rpc/pi-rpc-worker.ts";
import type { BoardMemberRecord, BoardPostRecord, MatterEventRecord } from "../../storage/repos/board-repo.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { CollaboratorRole, Matter, TeamMember, WorkspaceLink } from "../../storage/types.ts";
import { resolveSpawnModelOverride } from "../runtime/board-model-pool.ts";
import {
	buildProgressSnapshot,
	type DispatchMatterInput,
	type DispatchMatterResult,
	type DispatchProgressEvent,
	type MatterRun,
	truncateInline,
} from "../types.ts";
import { toBoardMemberDto, toBoardPostSummaryDto, toMatterEventDto } from "./board-mappers.ts";
import { buildLeadToBoardHandoffBlock } from "./mode-handoff.ts";
import { buildBoardInterruptionResumeBrief } from "./prompts.ts";
import type { BoardWorkerToolCall, ExecuteWorkerInput } from "./worker-runner.ts";

export interface BoardRunnerDeps {
	store: PersonalAgentStore;
	defaultCwd: string;
	requireMatter: (matterId: string) => Matter;
	executeWithWorker: (input: ExecuteWorkerInput) => Promise<PromptRunResult>;
}

export interface RunBoardCollaborationContext {
	matter: Matter;
	workspace: WorkspaceLink | null;
	coordinatorBaseMember: TeamMember;
	effectiveOrgId: string | null;
	input: DispatchMatterInput;
	run: MatterRun;
	emitDispatchProgress: (progress: DispatchProgressEvent) => void;
	author?: {
		collaboratorId: string;
		name: string;
		roleTitle: string;
		permissionRole: CollaboratorRole;
	};
}

function formatBoardRoster(members: BoardMemberRecord[]): string {
	if (members.length === 0) return "No dynamic board agents spawned yet.";
	return members
		.map((m) => {
			const scope = m.ownedScope.length > 0 ? ` scope=[${m.ownedScope.join(", ")}]` : "";
			return `- ${m.agentId} (${m.displayName}, role=${m.boardRole}, status=${m.status}${scope})`;
		})
		.join("\n");
}

function formatUnreadPostSummaries(posts: BoardPostSummaryRecordLike[]): string {
	if (posts.length === 0) return "No unread board posts.";
	return posts
		.map((post) => {
			const mentions = post.mentions.length > 0 ? ` -> ${post.mentions.map((m) => `@${m}`).join(", ")}` : "";
			const refs = post.refPostNos.length > 0 ? ` (refs: ${post.refPostNos.map((n) => `#${n}`).join(", ")})` : "";
			const bodyHint = post.hasBody ? " [has full body: call read_board_post if needed]" : "";
			const verHint = post.verification
				? ` [verification=${post.verification.verdict} target=${post.verification.target}${post.verification.authorAgentId ? ` author=${post.verification.authorAgentId}` : ""}]`
				: "";
			return `- #${post.postNo} [${post.kind}] ${post.authorType}:${post.authorId}${mentions}${refs}: ${post.summary}${verHint}${bodyHint}`;
		})
		.join("\n");
}

type BoardPostSummaryRecordLike = ReturnType<PersonalAgentStore["listBoardPostSummaries"]>[number];

function abortableDelay(ms: number, signal: AbortSignal): Promise<"timeout" | "aborted"> {
	if (signal.aborted) return Promise.resolve("aborted");
	return new Promise((resolvePromise) => {
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolvePromise("timeout");
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			resolvePromise("aborted");
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

function normalizeMonitorSilenceMs(explicitMs?: number): number {
	if (typeof explicitMs === "number" && Number.isFinite(explicitMs) && explicitMs > 0) {
		return explicitMs;
	}
	const rawEnv = process.env.PA_BOARD_MONITOR_SILENCE_MS;
	if (rawEnv) {
		const parsed = Number(rawEnv);
		if (Number.isFinite(parsed) && parsed > 0) return parsed;
	}
	return 30_000;
}

function normalizeMaxReworkRounds(explicitRounds?: number): number {
	if (typeof explicitRounds === "number" && Number.isFinite(explicitRounds) && explicitRounds > 0) {
		return Math.trunc(explicitRounds);
	}
	const rawEnv = process.env.PA_BOARD_MAX_REWORK_ROUNDS;
	if (rawEnv) {
		const parsed = Number(rawEnv);
		if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed);
	}
	return 3;
}

/**
 * Orchestrates 0.9.0 Board collaboration mode:
 * - Dynamic Coordinator-driven agent spawning (`spawn_board_agent`)
 * - Asynchronous `@mention` wakeup with incremental cursor (`last_read_post_no`) & summary-only injection
 * - Observe-by-default Coordinator filtering (Builder<->Verifier loops do not wake Coordinator)
 * - Read/test-only Verifier boundary, anti-self-verification guard, same-repo builder write serialization
 * - HITL `clarification @user` pause, `verify_rework` circuit breaker, `@monitor` stall detection & fault escalation
 */
export async function runBoardCollaborationTurn(
	deps: BoardRunnerDeps,
	ctx: RunBoardCollaborationContext,
): Promise<DispatchMatterResult> {
	const { matter, workspace, coordinatorBaseMember, effectiveOrgId, input, run, emitDispatchProgress } = ctx;
	const repoPath = resolve(workspace?.repoPath ?? deps.defaultCwd);
	const silenceThresholdMs = normalizeMonitorSilenceMs(input.boardMonitorSilenceMs);
	const maxReworkRounds = normalizeMaxReworkRounds(input.boardMaxReworkRounds);
	const maxTotalSteps = 48;

	const emitMember = (member: BoardMemberRecord) => {
		input.onBoardMemberUpdated?.({ matterId: matter.id, member: toBoardMemberDto(member) });
	};
	const emitPost = (post: BoardPostRecord) => {
		input.onBoardPostCreated?.({ matterId: matter.id, post: toBoardPostSummaryDto(post) });
	};
	const emitEvent = (event: MatterEventRecord) => {
		input.onMatterEventAppended?.({ matterId: matter.id, event: toMatterEventDto(event) });
	};

	let coordinatorRecord = deps.store.getBoardMember(matter.id, "coordinator");
	if (!coordinatorRecord) {
		coordinatorRecord = deps.store.upsertBoardMember({
			matterId: matter.id,
			agentId: "coordinator",
			sourceMemberId: coordinatorBaseMember.id,
			displayName: coordinatorBaseMember.displayName,
			boardRole: "coordinator",
			brief: "Matter Coordinator: decompose tasks, dynamically spawn builders/verifiers with ownedScope and acceptanceCriteria, observe by default, intervene on exceptions, and deliver final verified summary.",
			status: "waiting",
			lastReadPostNo: 0,
		});
		emitMember(coordinatorRecord);
	} else if (coordinatorRecord.status === "stopped") {
		coordinatorRecord =
			deps.store.updateBoardMemberState(matter.id, "coordinator", { status: "waiting" }) ?? coordinatorRecord;
		emitMember(coordinatorRecord);
	}

	const wakeQueue: string[] = [];
	const queuedSet = new Set<string>();
	const pendingRewake = new Set<string>();
	const activeWorkers = new Map<string, Promise<void>>();
	const activeBuilderRepoPaths = new Map<string, string>();
	const unresolvedTargets = new Set<string>();
	let acceptingExternalPosts = true;
	const nudgeCounts = new Map<string, number>();
	const reworkCounts = new Map<string, number>();

	let pausedForHuman = false;
	let clarificationSummary = "";
	const blockedHumanTargets = new Set<string>();
	let coordinatorSummarized = false;
	let needsCoordinatorSummary = false;
	let coordinatorRetries = 0;
	let coordinatorFailed = false;
	let coordinatorError = "";
	const workerFailures: Array<{ agentId: string; boardRole: string; error: string }> = [];
	const coordinatorResultState: { current: PromptRunResult | null } = { current: null };
	const coordinatorAssistantMessages: PromptRunResult["assistantMessages"] = [];
	let lastCoordinatorText = "";
	const summaryState: { post: BoardPostRecord | null } = { post: null };
	let lastActivityAt = Date.now();
	let totalSteps = 0;

	const resolveMemberRepoKey = (member: BoardMemberRecord): string =>
		member.worktreePath?.trim() ? resolve(member.worktreePath) : repoPath;

	const enqueueAgent = (agentId: string) => {
		const normalized = agentId.trim().replace(/^@+/, "");
		if (!normalized) return;
		if (activeWorkers.has(normalized)) {
			pendingRewake.add(normalized);
			return;
		}
		if (queuedSet.has(normalized)) return;
		const member = deps.store.getBoardMember(matter.id, normalized);
		if (!member || member.status === "stopped" || member.status === "retired" || member.status === "blocked_human") {
			return;
		}
		queuedSet.add(normalized);
		wakeQueue.push(normalized);
	};

	const shouldWakeCoordinatorOnPost = (post: BoardPostRecord): boolean => {
		if (post.authorType === "agent" && post.authorId === "coordinator") return false;
		if (post.mentions.includes("coordinator")) return true;
		if (post.kind === "escalate" || post.kind === "summary") return true;
		if (
			post.kind === "clarification" &&
			post.authorType === "agent" &&
			!post.mentions.includes("user") &&
			post.mentions.length === 0
		) {
			return true;
		}
		return false;
	};

	const resolveReworkTarget = (post: BoardPostRecord, memberMap: Map<string, BoardMemberRecord>): string | null => {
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
		if (targetHint && targetHint !== "coordinator" && memberMap.has(targetHint)) {
			return targetHint;
		}
		return null;
	};

	const routePostCreated = (post: BoardPostRecord, persistedClarification?: { member: BoardMemberRecord }) => {
		lastActivityAt = Date.now();
		emitPost(post);

		const members = deps.store.listBoardMembers(matter.id);
		const memberMap = new Map(members.map((m) => [m.agentId, m]));

		if (post.authorType === "agent") {
			if (
				post.kind === "handoff" ||
				post.kind === "verify_pass" ||
				post.kind === "verify_rework" ||
				post.kind === "escalate" ||
				post.kind === "summary"
			) {
				unresolvedTargets.delete(post.authorId);
			}
			if (post.kind === "verify_pass") {
				needsCoordinatorSummary = true;
				const passedTarget = post.verification?.authorAgentId?.trim() || post.verification?.target?.trim() || "";
				if (passedTarget) reworkCounts.delete(passedTarget);
			}
			if (post.authorId === "coordinator" && post.kind === "summary") {
				coordinatorSummarized = true;
				needsCoordinatorSummary = false;
				summaryState.post = post;
			}
		}

		if (post.kind === "verify_rework") {
			const reworkTarget = resolveReworkTarget(post, memberMap);
			if (reworkTarget) {
				const nextReworkCount = (reworkCounts.get(reworkTarget) ?? 0) + 1;
				reworkCounts.set(reworkTarget, nextReworkCount);
				if (nextReworkCount >= maxReworkRounds) {
					unresolvedTargets.delete(reworkTarget);
					const alertEvent = deps.store.appendEvent({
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
					const escalatePost = deps.store.createBoardPost({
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
			pausedForHuman = true;
			clarificationSummary = post.summary;
			if (post.authorType === "agent") {
				blockedHumanTargets.add(post.authorId);
				const blocked =
					persistedClarification?.member ??
					deps.store.updateBoardMemberState(matter.id, post.authorId, { status: "blocked_human" });
				if (blocked) emitMember(blocked);
			}
			if (!persistedClarification) deps.store.updateMatterStatus(matter.id, "waiting_user");
			input.onMatterStatusUpdated?.({ matterId: matter.id, status: "waiting_user" });
			if (!persistedClarification) {
				deps.store.appendMessage({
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
			const answeredTargets = post.mentions.length > 0 ? post.mentions : [...blockedHumanTargets];
			for (const target of answeredTargets) blockedHumanTargets.delete(target);
			if (blockedHumanTargets.size === 0) {
				pausedForHuman = false;
				clarificationSummary = "";
			}
		}

		if (post.kind === "assign" || post.kind === "handoff" || post.kind === "verify_rework") {
			for (const target of post.mentions) {
				const targetMember = memberMap.get(target);
				if (targetMember && targetMember.agentId !== "coordinator") {
					unresolvedTargets.add(targetMember.agentId);
				}
			}
		}

		const targetsToWake = new Set<string>();
		for (const mention of post.mentions) {
			if (mention === "user") continue;
			if (mention === post.authorId) continue;
			if (mention === "coordinator") {
				if (shouldWakeCoordinatorOnPost(post)) targetsToWake.add("coordinator");
			} else if (memberMap.has(mention)) {
				targetsToWake.add(mention);
			}
		}
		if (!targetsToWake.has("coordinator") && shouldWakeCoordinatorOnPost(post)) {
			targetsToWake.add("coordinator");
		}
		for (const targetId of targetsToWake) {
			enqueueAgent(targetId);
		}
	};
	run.notifyBoardPost = (postNo) => {
		if (!acceptingExternalPosts || run.cancelled || run.timedOut || run.controller.signal.aborted) return false;
		const post = deps.store.getBoardPost(matter.id, postNo);
		if (!post) return false;
		routePostCreated(post);
		return true;
	};

	const validateAndExecuteToolCall = async (callerAgentId: string, call: BoardWorkerToolCall): Promise<unknown> => {
		lastActivityAt = Date.now();
		if (call.tool === "spawn_board_agent") {
			const caller = deps.store.getBoardMember(matter.id, callerAgentId);
			if (!caller || caller.boardRole !== "coordinator") {
				throw new Error("Only the coordinator can invoke spawn_board_agent");
			}
			if (
				call.agentId === "coordinator" ||
				call.agentId === "user" ||
				call.agentId === "monitor" ||
				call.agentId === "all"
			) {
				throw new Error(`Reserved board agentId: ${call.agentId}`);
			}
			const sourceMember = call.sourceMemberId ? deps.store.getMember(call.sourceMemberId) : null;
			if (call.sourceMemberId && !sourceMember) {
				throw new Error(`Unknown sourceMemberId: ${call.sourceMemberId}`);
			}
			const existing = deps.store.getBoardMember(matter.id, call.agentId);
			// Host-side Board auto-configuration. This tool path only spawns builders/verifiers (the bridge
			// rejects other roles), so the pool never touches the coordinator's own model.
			const spawnModel = resolveSpawnModelOverride({
				pool: deps.store.getPlatformSettings().boardModelPool,
				role: call.boardRole,
				requested: call.modelOverride ?? null,
				existing: existing?.modelOverride ?? null,
			});
			if (!spawnModel.ok) {
				throw new Error(spawnModel.error);
			}
			const spawned = deps.store.upsertBoardMember({
				matterId: matter.id,
				agentId: call.agentId,
				sourceMemberId: sourceMember?.id ?? existing?.sourceMemberId ?? coordinatorBaseMember.id,
				displayName: call.displayName ?? sourceMember?.displayName ?? call.agentId,
				boardRole: call.boardRole,
				brief: call.brief,
				skills: call.skills ?? existing?.skills ?? [],
				ownedScope: call.ownedScope ?? existing?.ownedScope ?? [],
				acceptanceCriteria: call.acceptanceCriteria ?? existing?.acceptanceCriteria ?? "",
				status: existing?.status === "stopped" || existing?.status === "retired" ? existing.status : "waiting",
				lastReadPostNo: existing?.lastReadPostNo ?? 0,
				activePostNo: existing?.activePostNo ?? null,
				modelOverride: spawnModel.resolution.modelOverride,
			});
			emitMember(spawned);
			return { spawned: true, member: toBoardMemberDto(spawned) };
		}

		if (call.tool === "read_board_post") {
			const post = deps.store.getBoardPost(matter.id, call.postNo);
			if (!post) {
				throw new Error(`Board post #${call.postNo} not found`);
			}
			return { post };
		}

		// post_to_board
		const caller = deps.store.getBoardMember(matter.id, callerAgentId);
		if (!caller) {
			throw new Error(`Unknown board agent: ${callerAgentId}`);
		}
		const normalizedMentions = call.mentions.map((m) => m.trim().replace(/^@+/, "")).filter(Boolean);
		if (normalizedMentions.some((m) => m.toLowerCase() === "all")) {
			throw new Error("Unrestricted @all mentions are forbidden; mention specific agentId(s) explicitly.");
		}
		const isVerificationKind: boolean =
			call.kind === "verify_pass" || call.kind === "verify_rework" || Boolean(call.verification);
		if (isVerificationKind) {
			if (caller.boardRole === "builder") {
				throw new Error("Builders cannot post verification verdicts (use handoff to request verification)");
			}
			if (call.verification?.authorAgentId && call.verification.authorAgentId === callerAgentId) {
				throw new Error("Self-verification is forbidden: author cannot verify their own work");
			}
			for (const refNo of call.refPostNos ?? []) {
				const refPost = deps.store.getBoardPost(matter.id, refNo);
				if (refPost && refPost.authorType === "agent" && refPost.authorId === callerAgentId) {
					throw new Error(
						`Self-verification is forbidden: agent '${callerAgentId}' authored referenced post #${refNo}`,
					);
				}
			}
		}

		const postInput: Parameters<PersonalAgentStore["createBoardPost"]>[0] = {
			matterId: matter.id,
			authorType: "agent",
			authorId: callerAgentId,
			kind: call.kind as BoardPostKind,
			mentions: normalizedMentions,
			refPostNos: call.refPostNos,
			summary: call.summary,
			body: call.body ?? "",
			artifacts: call.artifacts ?? null,
			verification: call.verification ?? null,
			orgId: effectiveOrgId,
			workspaceId: workspace?.id ?? null,
		};
		if (call.kind === "clarification" && normalizedMentions.includes("user")) {
			const persistedClarification = deps.store.createAgentBoardClarificationAndApplyWaitState({
				post: postInput,
				coordinatorMemberId: coordinatorBaseMember.id,
				repoPath,
				sourceUserMessageId: run.userMessageId,
			});
			routePostCreated(persistedClarification.post, { member: persistedClarification.member });
			return { posted: true, post: toBoardPostSummaryDto(persistedClarification.post) };
		}
		const created = deps.store.createBoardPost(postInput);
		routePostCreated(created);
		return { posted: true, post: toBoardPostSummaryDto(created) };
	};

	const launchBoardAgentTurn = (agentId: string): Promise<void> => {
		const memberRow = deps.store.getBoardMember(matter.id, agentId);
		if (!memberRow) return Promise.resolve();

		const baseMember =
			(memberRow.sourceMemberId ? deps.store.getMember(memberRow.sourceMemberId) : null) ?? coordinatorBaseMember;
		const unreadSummaries = deps.store.listBoardPostSummaries(matter.id, {
			afterPostNo: memberRow.lastReadPostNo,
			order: "asc",
		});
		const maxSeenPostNo = unreadSummaries.at(-1)?.postNo ?? memberRow.lastReadPostNo;
		const workingRecord = deps.store.updateBoardMemberState(matter.id, agentId, {
			status: "working",
			activePostNo: unreadSummaries.at(-1)?.postNo ?? memberRow.activePostNo,
		});
		if (workingRecord) emitMember(workingRecord);

		const allMembers = deps.store.listBoardMembers(matter.id);
		const interruptionResumeBrief =
			agentId === "coordinator"
				? buildBoardInterruptionResumeBrief({
						messages: deps.store.listMessages(matter.id, "user"),
						currentUserMessageId: run.userMessageId,
						workspaceId: workspace?.id ?? null,
						orgId: effectiveOrgId,
						repoPath,
					})
				: "";
		const turnPromptContext = [
			"## Current Board Roster",
			formatBoardRoster(allMembers),
			"",
			`## Unread Board Post Summaries (since post #${memberRow.lastReadPostNo})`,
			formatUnreadPostSummaries(unreadSummaries),
			"",
			"Use `read_board_post` to inspect full post details when `hasBody` is indicated, and `post_to_board` to communicate asynchronously via `@mention`.",
			...(interruptionResumeBrief ? ["", interruptionResumeBrief] : []),
		].join("\n");

		const leadHandoffContext =
			agentId === "coordinator" && memberRow.lastReadPostNo === 0 && unreadSummaries.length === 0
				? buildLeadToBoardHandoffBlock(deps.store, matter.id, run.userMessageId)
				: "";
		const baseInitialPrompt = input.prompt.trim() || "Coordinate this matter on the collaboration board.";
		const taskPrompt =
			agentId === "coordinator" && unreadSummaries.length === 0
				? [baseInitialPrompt, leadHandoffContext].filter(Boolean).join("\n\n")
				: `Process your board wakeup for unread posts since #${memberRow.lastReadPostNo}.${agentId === "coordinator" && input.prompt.trim() ? `\n\n[User Request Context]\n${input.prompt.trim()}` : ""}`;

		emitDispatchProgress({
			stage: "thinking",
			speakerMemberId: baseMember.id,
			label: `${memberRow.displayName}正在处理公告板动态`,
		});

		const runPromise = (async () => {
			const finalizedPostNo = maxSeenPostNo;
			let shouldRetryCoordinator = false;
			let coordinatorToolActivity = false;
			let workerErrored = false;
			try {
				const result = await deps.executeWithWorker({
					matterId: matter.id,
					member: baseMember,
					workspace,
					taskPrompt,
					run,
					chain: [baseMember.id],
					signal: run.controller.signal,
					effectsTarget: run.effects,
					sessionMode: memberRow.boardRole === "verifier" ? "verifier" : "internal",
					boardContext: {
						agentId: memberRow.agentId,
						boardRole: memberRow.boardRole,
						displayName: memberRow.displayName,
						brief: memberRow.brief,
						skills: memberRow.skills,
						ownedScope: memberRow.ownedScope,
						acceptanceCriteria: memberRow.acceptanceCriteria,
						modelOverride: memberRow.modelOverride,
						turnPromptContext,
						onToolCall: (call) => {
							if (agentId === "coordinator") coordinatorToolActivity = true;
							return validateAndExecuteToolCall(memberRow.agentId, call);
						},
						onToolActivityStarted: () => {
							if (agentId === "coordinator") coordinatorToolActivity = true;
						},
						onEventAppended: (ev) => {
							emitEvent(ev);
						},
					},
					onTextDelta: agentId === "coordinator" ? input.onTextDelta : undefined,
					onTextSegmentStart: agentId === "coordinator" ? input.onTextSegmentStart : undefined,
					onProgress: (p) =>
						emitDispatchProgress({
							...p,
							speakerMemberId: baseMember.id,
						}),
					// The worker-startup notice is written by worker-runner, so it needs this callback to reach
					// the shared channel. Board-owned events keep using `boardContext.onEventAppended` above.
					onMatterEventAppended: input.onMatterEventAppended,
				});
				if (agentId === "coordinator") {
					coordinatorResultState.current = result;
					coordinatorAssistantMessages.push(...result.assistantMessages);
					if (result.assistantText.trim()) {
						lastCoordinatorText = result.assistantText.trim();
					}
				}
			} catch (error) {
				if (!run.cancelled && !run.controller.signal.aborted) {
					workerErrored = true;
					const errMsg = error instanceof Error ? error.message : String(error);
					workerFailures.push({ agentId, boardRole: memberRow.boardRole, error: errMsg });
					const failEvent = deps.store.appendEvent({
						matterId: matter.id,
						runId: run.userMessageId || "board",
						agentId,
						eventType: "monitor_alert",
						payload: {
							agentId,
							boardRole: memberRow.boardRole,
							error: truncateInline(errMsg, 320),
							reason: "worker_execution_failed",
						},
					});
					emitEvent(failEvent);
					if (agentId === "coordinator") {
						if (coordinatorRetries < 1 && !coordinatorToolActivity) {
							coordinatorRetries += 1;
							shouldRetryCoordinator = true;
							const retryEvent = deps.store.appendEvent({
								matterId: matter.id,
								runId: run.userMessageId || "board",
								agentId: "coordinator",
								eventType: "monitor_alert",
								payload: {
									agentId: "coordinator",
									retryCount: coordinatorRetries,
									error: truncateInline(errMsg, 320),
									reason: "coordinator_retry",
								},
							});
							emitEvent(retryEvent);
						} else {
							coordinatorFailed = true;
							coordinatorError = errMsg;
							wakeQueue.length = 0;
							queuedSet.clear();
							pendingRewake.clear();
						}
					} else {
						unresolvedTargets.delete(agentId);
						const stoppedMember = deps.store.updateBoardMemberState(matter.id, agentId, { status: "stopped" });
						if (stoppedMember) emitMember(stoppedMember);
						const failPost = deps.store.createBoardPost({
							matterId: matter.id,
							authorType: "monitor",
							authorId: "monitor",
							kind: "escalate",
							mentions: ["coordinator"],
							summary: `@monitor 故障告警：@${agentId} (${memberRow.boardRole}) 执行异常已暂停；可能已产生未记录副作用，请核实后再恢复。`,
							body: `Error: ${errMsg}\n\n本次执行可能已经产生未完整记录的文件或外部副作用。请先核实操作结果，再决定是否由 @coordinator 接管或重新分工；不要盲目重放。`,
							orgId: effectiveOrgId,
							workspaceId: workspace?.id ?? null,
						});
						routePostCreated(failPost);
					}
				}
			} finally {
				lastActivityAt = Date.now();
				const latestMember = deps.store.getBoardMember(matter.id, agentId);
				if (latestMember) {
					const interrupted = run.cancelled || run.timedOut || run.controller.signal.aborted;
					const nextLastRead =
						workerErrored || interrupted
							? latestMember.lastReadPostNo
							: Math.max(latestMember.lastReadPostNo, finalizedPostNo);
					const preserveStatus =
						latestMember.status === "blocked_human" ||
						latestMember.status === "stopped" ||
						latestMember.status === "retired";
					const nextStatus =
						agentId === "coordinator" && coordinatorFailed
							? "stopped"
							: preserveStatus
								? latestMember.status
								: "waiting";
					const settled = deps.store.updateBoardMemberState(matter.id, agentId, {
						status: nextStatus,
						lastReadPostNo: nextLastRead,
						activePostNo: null,
					});
					if (settled) emitMember(settled);
				}
				activeBuilderRepoPaths.delete(agentId);
				activeWorkers.delete(agentId);
				if (shouldRetryCoordinator && !pausedForHuman && !run.cancelled && !run.controller.signal.aborted) {
					enqueueAgent("coordinator");
				} else if (pendingRewake.delete(agentId) && !pausedForHuman && !coordinatorFailed) {
					enqueueAgent(agentId);
				}
			}
		})();

		activeWorkers.set(agentId, runPromise);
		return runPromise;
	};

	// Bootstrap wakeup
	if (input.resumeFromBoardPostNo) {
		const triggerPost = deps.store.getBoardPost(matter.id, input.resumeFromBoardPostNo);
		if (triggerPost) {
			routePostCreated(triggerPost);
		} else {
			enqueueAgent("coordinator");
		}
	} else {
		enqueueAgent("coordinator");
	}

	const checkAndRunMonitor = async (): Promise<boolean> => {
		const elapsed = Date.now() - lastActivityAt;
		if (elapsed < silenceThresholdMs) {
			const delayResult = await abortableDelay(silenceThresholdMs - elapsed, run.controller.signal);
			if (delayResult === "aborted") return false;
		}
		if (run.cancelled || run.controller.signal.aborted || pausedForHuman) return false;
		if (wakeQueue.length > 0 || activeWorkers.size > 0) return true;
		if (unresolvedTargets.size === 0) return false;

		const stalledId = [...unresolvedTargets][0]!;
		const nextNudge = (nudgeCounts.get(stalledId) ?? 0) + 1;
		nudgeCounts.set(stalledId, nextNudge);

		const alertEvent = deps.store.appendEvent({
			matterId: matter.id,
			runId: run.userMessageId || "board",
			agentId: stalledId,
			eventType: "monitor_alert",
			payload: {
				targetAgentId: stalledId,
				nudgeCount: nextNudge,
				silenceThresholdMs,
				reason: nextNudge <= 2 ? "silent_stall_nudge" : "silent_stall_escalate",
			},
		});
		emitEvent(alertEvent);

		if (nextNudge <= 2) {
			const nudgePost = deps.store.createBoardPost({
				matterId: matter.id,
				authorType: "monitor",
				authorId: "monitor",
				kind: "progress",
				mentions: [stalledId],
				summary: `@monitor 提醒 @${stalledId}：已静默超过阈值，请补充进度、发起 handoff 或说明阻塞原因（第 ${nextNudge} 次）。`,
				body: "",
				orgId: effectiveOrgId,
				workspaceId: workspace?.id ?? null,
			});
			routePostCreated(nudgePost);
			return true;
		}

		unresolvedTargets.delete(stalledId);
		const escalatePost = deps.store.createBoardPost({
			matterId: matter.id,
			authorType: "monitor",
			authorId: "monitor",
			kind: "escalate",
			mentions: ["coordinator"],
			summary: `@monitor 升级告警：@${stalledId} 连续 ${nextNudge - 1} 次催促未交接，请 @coordinator 介入重新分工或接管。`,
			body: "",
			orgId: effectiveOrgId,
			workspaceId: workspace?.id ?? null,
		});
		routePostCreated(escalatePost);
		return true;
	};

	while (!run.cancelled && !run.controller.signal.aborted && !coordinatorFailed && totalSteps < maxTotalSteps) {
		const deferredBuilders: string[] = [];
		while (wakeQueue.length > 0 && !pausedForHuman && !coordinatorFailed && totalSteps < maxTotalSteps) {
			const nextAgentId = wakeQueue.shift()!;
			queuedSet.delete(nextAgentId);
			if (activeWorkers.has(nextAgentId)) {
				pendingRewake.add(nextAgentId);
				continue;
			}
			const memberRow = deps.store.getBoardMember(matter.id, nextAgentId);
			if (
				!memberRow ||
				memberRow.status === "stopped" ||
				memberRow.status === "retired" ||
				memberRow.status === "blocked_human"
			) {
				continue;
			}
			if (memberRow.boardRole === "builder") {
				const repoKey = resolveMemberRepoKey(memberRow);
				let repoBusy = false;
				for (const [busyAgentId, busyRepoKey] of activeBuilderRepoPaths.entries()) {
					if (busyAgentId !== nextAgentId && busyRepoKey === repoKey) {
						repoBusy = true;
						break;
					}
				}
				if (repoBusy) {
					deferredBuilders.push(nextAgentId);
					continue;
				}
				activeBuilderRepoPaths.set(nextAgentId, repoKey);
			}
			totalSteps += 1;
			void launchBoardAgentTurn(nextAgentId);
		}
		for (const deferredId of deferredBuilders) {
			if (!queuedSet.has(deferredId)) {
				queuedSet.add(deferredId);
				wakeQueue.push(deferredId);
			}
		}

		if (activeWorkers.size > 0) {
			const anySettled = Promise.race([...activeWorkers.values()]);
			await Promise.race([anySettled, abortableDelay(Math.min(silenceThresholdMs, 5000), run.controller.signal)]);
			continue;
		}

		if (pausedForHuman || coordinatorFailed) break;
		if (wakeQueue.length > 0) continue;

		if (unresolvedTargets.size === 0) {
			if (needsCoordinatorSummary && !coordinatorSummarized) {
				coordinatorSummarized = true;
				enqueueAgent("coordinator");
				continue;
			}
			break;
		}

		const nudged = await checkAndRunMonitor();
		if (!nudged && wakeQueue.length === 0 && activeWorkers.size === 0) break;
	}

	if (activeWorkers.size > 0) {
		await Promise.allSettled([...activeWorkers.values()]);
	}
	acceptingExternalPosts = false;
	run.notifyBoardPost = undefined;

	const stepLimitReached =
		totalSteps >= maxTotalSteps &&
		(wakeQueue.length > 0 || unresolvedTargets.size > 0) &&
		!run.cancelled &&
		!run.timedOut;
	const lastSummaryPost = summaryState.post;
	const hasUnhandledFailure =
		coordinatorFailed ||
		Boolean(run.timedOut) ||
		stepLimitReached ||
		(workerFailures.length > 0 && !lastCoordinatorText && !lastSummaryPost);
	const failureDetail =
		coordinatorError ||
		(run.timedOut && run.controller.signal.reason instanceof Error ? run.controller.signal.reason.message : "") ||
		(stepLimitReached ? `已达到 ${maxTotalSteps} 个执行步骤的上限` : "") ||
		workerFailures.at(-1)?.error ||
		"未知执行异常";
	const summaryText = hasUnhandledFailure
		? run.timedOut
			? `Board 协作超过时限，本轮未完成：${failureDetail}`
			: stepLimitReached
				? `Board 协作达到运行步数上限，本轮未完成：${failureDetail}`
				: `看板总控执行失败，未能完成本轮协同：${failureDetail}。本轮可能已产生未完整记录的文件或外部副作用，请先核实后再决定是否重试。`
		: lastCoordinatorText ||
			(lastSummaryPost ? lastSummaryPost.body || lastSummaryPost.summary : "") ||
			clarificationSummary ||
			"已完成本轮看板协同。";

	const abortedReply =
		run.cancelReason === "shutdown"
			? "[服务关闭中断]\n\n服务关闭中断了本轮 Board 协作。重启后请检查看板与未处理帖子，确认外部操作结果后再决定是否继续。系统不会自动重放操作。"
			: "[已中断执行]\n\n已按你的要求停止本轮 Board 协作。未处理帖子保留在看板中，请检查后再决定是否继续。";
	const replyText = run.cancelled
		? abortedReply
		: pausedForHuman
			? `需要你确认后再继续推进：${clarificationSummary}`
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

	const currentMatter = deps.store.getMatter(matter.id) ?? matter;
	const finalStatus = pausedForHuman && !run.cancelled ? "waiting_user" : "open";
	const coordinatorResult = coordinatorResultState.current;
	const coordinatorTexts = extractAssistantTextSegments(coordinatorAssistantMessages);
	const intermediateCoordinatorTexts =
		!run.cancelled && !hasUnhandledFailure && summaryText === lastCoordinatorText
			? coordinatorTexts.slice(0, -1)
			: coordinatorTexts;
	const persistedOutcome = deps.store.persistBoardRunOutcome({
		matterId: matter.id,
		status: finalStatus,
		summary: replyText.slice(0, 240),
		...(terminationEventInput ? { terminationEvent: terminationEventInput } : {}),
		...(!pausedForHuman || run.cancelled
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
		input.onMatterStatusUpdated?.({ matterId: matter.id, status: "open" });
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
