import type { BoardMemberDto, BoardPostSummaryDto, MatterEventDto } from "@pa/contracts/board";
import type { BoardMemberRecord, BoardPostRecord, MatterEventRecord } from "../../storage/repos/board-repo.ts";

export function toBoardPostSummaryDto(post: BoardPostRecord): BoardPostSummaryDto {
	return {
		id: post.id,
		matterId: post.matterId,
		postNo: post.postNo,
		authorType: post.authorType,
		authorId: post.authorId,
		kind: post.kind,
		mentions: post.mentions,
		refPostNos: post.refPostNos,
		summary: post.summary,
		hasBody: Boolean(post.body && post.body.length > 0),
		artifacts: post.artifacts,
		verification: post.verification,
		orgId: post.orgId,
		workspaceId: post.workspaceId,
		createdAt: post.createdAt,
	};
}

export function toBoardMemberDto(member: BoardMemberRecord): BoardMemberDto {
	return {
		matterId: member.matterId,
		agentId: member.agentId,
		sourceMemberId: member.sourceMemberId,
		displayName: member.displayName,
		boardRole: member.boardRole,
		brief: member.brief,
		skills: member.skills,
		status: member.status,
		ownedScope: member.ownedScope,
		acceptanceCriteria: member.acceptanceCriteria,
		lastReadPostNo: member.lastReadPostNo,
		activePostNo: member.activePostNo,
		modelOverride: member.modelOverride,
		worktreePath: member.worktreePath,
		metrics: member.metrics,
		updatedAt: member.updatedAt,
	};
}

export function toMatterEventDto(event: MatterEventRecord): MatterEventDto {
	return {
		id: event.id,
		matterId: event.matterId,
		runId: event.runId,
		agentId: event.agentId,
		boardPostNo: event.boardPostNo,
		eventType: event.eventType as MatterEventDto["eventType"],
		payload: event.payload,
		createdAt: event.createdAt,
	};
}
