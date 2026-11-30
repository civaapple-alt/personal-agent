import type { BoardPostKind } from "@pa/contracts/board";
import type { BoardMemberRecord, BoardPostRecord } from "../../storage/repos/board-repo.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { Matter, TeamMember, WorkspaceLink } from "../../storage/types.ts";
import { resolveSpawnModelOverride } from "../runtime/board-model-pool.ts";
import type { MatterRun } from "../types.ts";
import { toBoardMemberDto, toBoardPostSummaryDto } from "./board-mappers.ts";
import type { BoardRunState } from "./board-run-state.ts";
import type { BoardWorkerToolCall } from "./worker-runner.ts";

interface BoardToolGatewayOptions {
	store: PersonalAgentStore;
	matter: Matter;
	workspace: WorkspaceLink | null;
	coordinatorBaseMember: TeamMember;
	effectiveOrgId: string | null;
	repoPath: string;
	run: MatterRun;
	state: BoardRunState;
	emitMember: (member: BoardMemberRecord) => void;
	routePostCreated: (post: BoardPostRecord, persistedClarification?: { member: BoardMemberRecord }) => void;
}

/** Host-authoritative gateway for Board spawn, post and read tools. */
export function createBoardToolGateway(options: BoardToolGatewayOptions) {
	const {
		store,
		matter,
		workspace,
		coordinatorBaseMember,
		effectiveOrgId,
		repoPath,
		run,
		state,
		emitMember,
		routePostCreated,
	} = options;

	return async (callerAgentId: string, call: BoardWorkerToolCall): Promise<unknown> => {
		state.lastActivityAt = Date.now();
		if (call.tool === "spawn_board_agent") {
			const caller = store.getBoardMember(matter.id, callerAgentId);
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
			const sourceMember = call.sourceMemberId ? store.getMember(call.sourceMemberId) : null;
			if (call.sourceMemberId && !sourceMember) {
				throw new Error(`Unknown sourceMemberId: ${call.sourceMemberId}`);
			}
			const existing = store.getBoardMember(matter.id, call.agentId);
			const spawnModel = resolveSpawnModelOverride({
				pool: store.getPlatformSettings().boardModelPool,
				role: call.boardRole,
				requested: call.modelOverride ?? null,
				existing: existing?.modelOverride ?? null,
			});
			if (!spawnModel.ok) {
				throw new Error(spawnModel.error);
			}
			const spawned = store.upsertBoardMember({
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
			const post = store.getBoardPost(matter.id, call.postNo);
			if (!post) {
				throw new Error(`Board post #${call.postNo} not found`);
			}
			return { post };
		}

		const caller = store.getBoardMember(matter.id, callerAgentId);
		if (!caller) {
			throw new Error(`Unknown board agent: ${callerAgentId}`);
		}
		const normalizedMentions = call.mentions.map((mention) => mention.trim().replace(/^@+/, "")).filter(Boolean);
		if (normalizedMentions.some((mention) => mention.toLowerCase() === "all")) {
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
				const refPost = store.getBoardPost(matter.id, refNo);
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
			const persistedClarification = store.createAgentBoardClarificationAndApplyWaitState({
				post: postInput,
				coordinatorMemberId: coordinatorBaseMember.id,
				repoPath,
				sourceUserMessageId: run.userMessageId,
			});
			routePostCreated(persistedClarification.post, { member: persistedClarification.member });
			return { posted: true, post: toBoardPostSummaryDto(persistedClarification.post) };
		}
		const created = store.createBoardPost(postInput);
		routePostCreated(created);
		return { posted: true, post: toBoardPostSummaryDto(created) };
	};
}
