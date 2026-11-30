import type { ComponentProps, ReactNode } from "react";
import type {
	AccountUserDto,
	ApplyMatterRoleProposalsPayload,
	CollaboratorDto,
	MatterCollaborationMode,
	MatterDetailPayload,
	MatterProgressDto,
	OrganizationDto,
	OrganizationMemberDto,
	PendingDialogDto,
	RoleTemplateDto,
	TeamMemberDto,
	WorkspaceDto,
} from "../api.ts";
import type { ComposerDock } from "../components/chat/ComposerDock.tsx";
import type { MatterInitiationPanel } from "../components/chat/MatterInitiationPanel.tsx";

export type ComposerDraftProps = Pick<
	ComponentProps<typeof ComposerDock>,
	| "composerRef"
	| "composerText"
	| "pendingImages"
	| "pendingFiles"
	| "onComposerTextChange"
	| "onAddAttachments"
	| "onAddPastedText"
	| "onRemoveImage"
	| "onRemoveFile"
> & { onExpandPastedFile: (fileId: string) => void };

export type MatterInitiationProps = Pick<
	ComponentProps<typeof MatterInitiationPanel>,
	| "draftAiMemberIds"
	| "draftConsultMemberIds"
	| "draftCollaboratorIds"
	| "draftVisibility"
	| "draftCollaborationMode"
	| "assessment"
	| "modelAssessing"
	| "modelAssessmentError"
	| "onUpdateDraftAiMemberIds"
	| "onUpdateDraftCollaboratorIds"
	| "onUpdateDraftVisibility"
	| "onUpdateDraftCollaborationMode"
	| "onSetScopeMode"
	| "onToggleObserverPreset"
	| "onToggleDraftMemberConsult"
	| "onToggleDraftMemberObserver"
	| "onApplyPresetMode"
	| "onApplyRecommendation"
	| "onRequestModelAssessment"
	| "onCancelModelAssessment"
	| "onStartArchitectMatter"
>;

export interface ChatStageProps {
	composerDraft: ComposerDraftProps;
	initiation: MatterInitiationProps;
	currentUser?: CollaboratorDto | null;
	accountUser?: AccountUserDto | null;
	isSuperAdmin?: boolean;
	canDispatchAi?: boolean;
	canManageMatter: boolean;
	orgMembersByOrgId?: Record<string, OrganizationMemberDto[]>;
	orgEffectiveMemberIds?: string[] | null;
	selectedWorkspace: WorkspaceDto | null;
	selectedWorkspaceId: string;
	selectedOrgId: string;
	workspaces: WorkspaceDto[];
	organizations: OrganizationDto[];
	members: TeamMemberDto[];
	selectedMemberId: string;
	headerContact: TeamMemberDto | null;
	headerTheme: { bg: string; tilt: string };
	selectedMatterId: string | null;
	matterDetail: MatterDetailPayload | null;
	activeDialogs: PendingDialogDto[];
	activeMatterProgress: MatterProgressDto | null;
	progressStartedAt: number | null;
	streamingDelta: string;
	streamingSegments: string[];
	submitting: boolean;
	templateByRoleId: Map<string, RoleTemplateDto>;
	memberName: (id: string) => string;
	onSelectOrganization: (orgId: string) => void;
	onSelectWorkspace: (workspaceId: string) => void;
	matterAiMemberIds: string[];
	matterConsultMemberIds?: string[] | null;
	observerMemberIds: string[];
	observersEnabled: boolean;
	onChangeLeadMember: (memberId: string) => void;
	onUpdateMatterAiMembers: (aiMemberIds: string[]) => void;
	onUpdateMatterConsultMembers?: (consultMemberIds: string[] | null) => void;
	onToggleObserversEnabled?: (enabled: boolean) => void;
	onUpdateMatterObservers: (observerIds: string[]) => void;
	onUpdateMatterCollaborators?: (collaboratorIds: string[]) => void;
	onUpdateCollaborationMode?: (mode: MatterCollaborationMode, coordinatorMemberId?: string | null) => void;
	onToggleArchiveMatter?: (matterId: string, archived: boolean) => void;
	onApproveAiRequest?: (matterId: string, messageId: string) => void;
	onDismissAiRequest?: (matterId: string, messageId: string) => void;
	onApplyRoleProposals?: (
		matterId: string,
		messageId: string,
		payload: ApplyMatterRoleProposalsPayload,
	) => Promise<void>;
	onDismissRoleProposals?: (matterId: string, messageId: string) => Promise<void>;
	onSendQuickPrompt?: (prompt: string, options?: { preferredMemberId?: string }) => Promise<boolean>;
	onConsultArchitect?: () => void;
	onLaunchWithNewRoles?: (memberIds: string[]) => void;
	modelControl?: ReactNode;
	onSendPrompt: () => void;
	onAbortMatter: (matterId: string) => void;
	onNewMatter: () => void;
	onOpenDeliverables: (deliverableId?: string) => void;
	onOpenTeam: () => void;
	onOpenSkillTrust?: () => void;
	onRefresh: () => Promise<void>;
	onNotice: (message: string) => void;
}
