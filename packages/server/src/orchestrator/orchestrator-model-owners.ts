import type { MatterModelNextConfigDto } from "@pa/contracts/model-runs";
import type { ModelSelection } from "@pa/contracts/model-selection";
import type { BoardMemberRecord } from "../storage/repos/board-types.ts";
import type { Matter, TeamMember } from "../storage/types.ts";

export interface OrchestratorModelOwner {
	ownerKind: MatterModelNextConfigDto["ownerKind"];
	ownerId: string;
	memberId: string | null;
	templateId: string | null;
	boardOverride: ModelSelection | null;
	matterOverride: ModelSelection | null;
}

export interface BuildOrchestratorModelOwnersInput {
	matter: Pick<Matter, "leadMemberId" | "aiMemberIds" | "consultMemberIds" | "observerMemberIds" | "modelSelection">;
	effectiveMemberIds: readonly string[];
	members: readonly Pick<TeamMember, "id" | "templateId">[];
	boardMembers: readonly Pick<BoardMemberRecord, "agentId" | "sourceMemberId" | "modelOverride">[];
}

/**
 * Pure owner projection for next-model configuration cards.
 * The caller supplies resolved effective member IDs for a null AI roster; this helper performs no store or runtime lookup.
 */
export function buildOrchestratorModelOwners(input: BuildOrchestratorModelOwnersInput): OrchestratorModelOwner[] {
	const { matter, effectiveMemberIds, members, boardMembers } = input;
	const owners: OrchestratorModelOwner[] = [];

	const roster =
		matter.aiMemberIds === null
			? effectiveMemberIds
			: [
					...new Set(
						[
							matter.leadMemberId,
							...(matter.aiMemberIds ?? []),
							...(matter.consultMemberIds ?? []),
							...(matter.observerMemberIds ?? []),
						].filter((id): id is string => Boolean(id)),
					),
				];

	const membersById = new Map(members.map((member) => [member.id, member]));
	for (const memberId of roster) {
		owners.push({
			ownerKind: "member",
			ownerId: memberId,
			memberId,
			templateId: membersById.get(memberId)?.templateId ?? memberId,
			boardOverride: null,
			matterOverride: memberId === matter.leadMemberId ? (matter.modelSelection ?? null) : null,
		});
	}

	for (const boardMember of boardMembers) {
		owners.push({
			ownerKind: "board",
			ownerId: boardMember.agentId,
			memberId: boardMember.sourceMemberId ?? null,
			templateId: null,
			boardOverride: boardMember.modelOverride ?? null,
			matterOverride: null,
		});
	}

	return owners;
}
