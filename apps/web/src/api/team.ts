import type { MatterDto, MatterMessageDto } from "@pa/contracts/matter";
import type {
	ApplyMatterRoleProposalsPayload,
	ApplyMemberAdjustmentPayload,
	CreateMemberPayload,
	MemberSkillDetailDto,
	MetaArchitectBlueprintProposalDto,
	MetaArchitectChatResultDto,
	MetaArchitectFormationSuggestionDto,
	MetaArchitectHealthFindingDto,
	MetaArchitectMessageDto,
	MetaArchitectRoleAdjustmentDto,
	NewSkillDraftDto,
	RoleArchitectDraftDto,
	RoleInteractionStyle,
	RoleScope,
	RoleTemplateDto,
	RoleWorkspaceScope,
	SkillStorageScope,
	TeamMemberDto,
} from "@pa/contracts/team";
import { requestJson } from "./client.ts";

export type {
	ApplyMatterRoleProposalsPayload,
	ApplyMemberAdjustmentPayload,
	CreateMemberPayload,
	MemberSkillDetailDto,
	MetaArchitectBlueprintProposalDto,
	MetaArchitectChatResultDto,
	MetaArchitectFormationSuggestionDto,
	MetaArchitectHealthFindingDto,
	MetaArchitectMessageDto,
	MetaArchitectRoleAdjustmentDto,
	NewSkillDraftDto,
	RoleArchitectDraftDto,
	RoleInteractionStyle,
	RoleScope,
	RoleTemplateDto,
	RoleWorkspaceScope,
	SkillStorageScope,
	TeamMemberDto,
};

export function applyMatterRoleProposals(
	matterId: string,
	messageId: string,
	input: ApplyMatterRoleProposalsPayload,
): Promise<{
	ok: boolean;
	createdMembers: TeamMemberDto[];
	updatedMembers: TeamMemberDto[];
	message: MatterMessageDto | null;
	matter: MatterDto;
}> {
	return requestJson(
		`/api/matters/${encodeURIComponent(matterId)}/messages/${encodeURIComponent(messageId)}/apply-role-proposals`,
		{
			method: "POST",
			body: JSON.stringify(input),
		},
	);
}

export async function actOnSkillProposal(
	matterId: string,
	messageId: string,
	payload: {
		proposalId: string;
		action: "apply" | "dismiss";
		storageScope?: "global" | "org" | "personal" | "workspace";
	},
): Promise<{ ok: true; writtenPaths: string[] }> {
	return requestJson(
		`/api/matters/${encodeURIComponent(matterId)}/messages/${encodeURIComponent(messageId)}/skill-proposals`,
		{
			method: "POST",
			body: JSON.stringify(payload),
		},
	);
}
