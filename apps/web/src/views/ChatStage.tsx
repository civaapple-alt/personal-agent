import { readNextStepsFromMetadata } from "@pa/contracts/next-steps";
import type { ReactNode } from "react";
import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchBoardPost } from "../api/board.ts";
import type {
	AccountUserDto,
	ApplyMatterRoleProposalsPayload,
	CollaboratorDto,
	MatterCollaborationMode,
	MatterDetailPayload,
	MatterEventType,
	MatterMessageDto,
	MatterProgressDto,
	OrganizationDto,
	OrganizationMemberDto,
	PendingDialogDto,
	RoleTemplateDto,
	TeamMemberDto,
	WorkspaceDto,
} from "../api.ts";
import { filterBusinessMembers, isSoloMemberId } from "../architectApi.ts";
import { AttachmentPreviewModals, useAttachmentPreview } from "../components/chat/AttachmentPreviewModals.tsx";
import { ChatStageHeader } from "../components/chat/ChatStageHeader.tsx";
import { ChatStageSideContent } from "../components/chat/ChatStageSideContent.tsx";
import { ComposerDock } from "../components/chat/ComposerDock.tsx";
import { FloatingClarificationDock } from "../components/chat/FloatingClarificationDock.tsx";
import type { BoardPaneFocus, BoardPaneTab } from "../components/chat/MatterBoardPane.tsx";
import { MatterInitiationPanel } from "../components/chat/MatterInitiationPanel.tsx";
import { MatterPaneDivider, useMatterPaneWidth } from "../components/chat/MatterPaneDivider.tsx";
import { MatterRosterPopover } from "../components/chat/MatterRosterPopover.tsx";
import { MessageFeed } from "../components/chat/MessageFeed.tsx";
import {
	fetchMatterDelegationMessages,
	locateDelegationBoardPost,
	mergeDelegationMessages,
	mirroredPostToMessage,
} from "../components/chat/matterDelegationMessages.ts";
import { useActiveClarification } from "../hooks/useActiveClarification.ts";
import { useChatScroll } from "../hooks/useChatScroll.ts";
import { useChatStageParticipants } from "../hooks/useChatStageParticipants.ts";
import { summarizeBoardStatus, useMatterBoard } from "../hooks/useMatterBoard.ts";
import { subscribeBoardSseEvents } from "../hooks/useMatterEventSync.ts";
import { useMatterSideDocs } from "../hooks/useMatterSideDocs.ts";
import { useStableCallback } from "../hooks/useStableCallback.ts";
import { Badge, Button } from "../primitives/index.ts";
import { ViewFade } from "../primitives/ViewTransitions.tsx";
import { cn } from "../utils/cn.ts";
import { buildMatterDelegations, type DelegationOpenTarget } from "../utils/matterDelegations.ts";
import { collectPendingDecisions } from "../utils/matterPendingDecisions.ts";
import { transitionView } from "../viewTransitions.ts";

const BOARD_PILL_BASE_CLASSES =
	"inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill border text-xs font-semibold cursor-pointer shrink-0 transition-colors hover:border-accent hover:bg-accent-soft hover:text-accent";
const NEXT_STEP_CHIP_BASE_CLASSES =
	"px-2.5 py-1 rounded-pill border bg-stage text-ink text-xs leading-snug cursor-pointer transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-45 disabled:pointer-events-none";
const BOARD_PILL_TONES: Record<"working" | "blocked" | "idle", string> = {
	working: "border-accent-border bg-surface-accent text-accent",
	blocked: "border-warn-border bg-warn-bg text-warn-text",
	idle: "border-line bg-stage text-ink-secondary",
};
const BOARD_DOT_TONES: Record<"working" | "blocked" | "idle", string> = {
	working: "bg-accent",
	blocked: "bg-warn-text",
	idle: "bg-ink-muted",
};

type ComposerDraftProps = Pick<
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
type MatterInitiationProps = Pick<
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

interface ChatStageProps {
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

/** Coordinates the active matter workspace: header bar, participant/collab popovers, scrollable stream, and composer. */
export function ChatStage(props: ChatStageProps) {
	const {
		composerDraft,
		initiation,
		currentUser,
		accountUser = null,
		isSuperAdmin = false,
		canDispatchAi,
		canManageMatter,
		orgMembersByOrgId = {},
		orgEffectiveMemberIds = null,
		selectedWorkspace,
		selectedWorkspaceId,
		selectedOrgId,
		workspaces,
		organizations,
		members,
		selectedMemberId,
		headerContact,
		selectedMatterId,
		matterDetail,
		activeMatterProgress,
		templateByRoleId,
		memberName,
		matterAiMemberIds,
		observerMemberIds,
		observersEnabled,
		onChangeLeadMember,
		onUpdateMatterObservers,
		onSendQuickPrompt,
		onOpenDeliverables,
		onRefresh,
	} = props;
	const { onExpandPastedFile, ...dockDraft } = composerDraft;
	const { composerText, pendingFiles } = dockDraft;
	const [delegationMessages, setDelegationMessages] = useState<MatterMessageDto[]>([]);
	// The fetch below must survive parent rerenders: an inline notice prop changes identity on every render,
	// so the effect depends on this stable wrapper instead of on the prop itself.
	const notify = useStableCallback(props.onNotice);
	const [boardFocus, setBoardFocus] = useState<BoardPaneFocus | null>(null);
	const boardFocusNonce = useRef(0);
	const [rosterOpen, setRosterOpen] = useState(false);
	const [rosterMode, setRosterMode] = useState<"view" | "add" | "remove">("view");
	const [rosterSearch, setRosterSearch] = useState("");
	const [boardPaneTab, setBoardPaneTab] = useState<BoardPaneTab>("members");
	const [boardEventAgentId, setBoardEventAgentId] = useState("");
	const [boardEventType, setBoardEventType] = useState<MatterEventType | "all">("all");
	const sideDocs = useMatterSideDocs({ selectedMatterId, matterDetail });

	useEffect(() => {
		setBoardPaneTab("members");
		setBoardEventAgentId("");
		setBoardEventType("all");
	}, [selectedMatterId]);
	const boardPaneOpen = sideDocs.visible && sideDocs.active === "board";
	const stageRef = useRef<HTMLDivElement | null>(null);
	const paneWidth = useMatterPaneWidth(stageRef);
	const matterCollaborationMode: MatterCollaborationMode = matterDetail?.matter.collaborationMode ?? "lead";
	const board = useMatterBoard({
		matterId: selectedMatterId,
		collaborationMode: matterCollaborationMode,
		paneOpen: boardPaneOpen,
		eventsTabActive: boardPaneOpen && boardPaneTab === "events",
		eventFilterAgentId: boardEventAgentId,
		eventFilterType: boardEventType,
	});
	const boardStatus = useMemo(
		() => summarizeBoardStatus(board.snapshot?.members ?? [], board.snapshot?.posts.length ?? 0),
		[board.snapshot],
	);
	const hasBoardActivity =
		matterCollaborationMode === "board" ||
		(board.snapshot?.members.length ?? 0) > 0 ||
		(board.snapshot?.posts.length ?? 0) > 0;
	const showBoardPane = Boolean(boardPaneOpen && selectedMatterId && matterDetail);
	const toggleBoardPane = useCallback(
		(targetTab?: BoardPaneTab) => {
			if (targetTab) setBoardPaneTab(targetTab);
			if (!targetTab && boardPaneOpen) sideDocs.closePane();
			else sideDocs.openBoard();
		},
		[boardPaneOpen, sideDocs],
	);

	const composerDockRef = useRef<HTMLDivElement | null>(null);
	const rosterPanelRef = useRef<HTMLDivElement | null>(null);
	const headerHumansBtnRef = useRef<HTMLButtonElement | null>(null);

	const { lightboxImage, setLightboxImage, previewFile, openFilePreview, closeFilePreview } = useAttachmentPreview();
	const isOwner = canDispatchAi ?? currentUser?.permissionRole !== "collaborator";

	const resetRoster = useCallback((open: boolean) => {
		setRosterOpen(open);
		setRosterMode("view");
		setRosterSearch("");
	}, []);
	const closeRoster = () => transitionView("panel", () => resetRoster(false));
	/**
	 * Chat-stream collaboration entries all land on the single pane: 「查看交接」 selects that conversation
	 * round and highlights its first mirrored post (the whole round stays visible), the history card selects
	 * the unconfirmed-round bucket, 「查看关系图」 opens the graph tab.
	 */
	const openDelegationTarget = (target: DelegationOpenTarget) => {
		if (target.kind === "graph") {
			boardFocusNonce.current += 1;
			setBoardFocus({ kind: "round", turnId: target.turnId, postNo: null, nonce: boardFocusNonce.current });
			toggleBoardPane("graph");
			return;
		}
		boardFocusNonce.current += 1;
		const nonce = boardFocusNonce.current;
		if (target.kind === "unconfirmed") {
			setBoardFocus({ kind: "unconfirmed", nonce });
			toggleBoardPane("board");
			return;
		}
		const postNo = locateDelegationBoardPost({
			turnId: target.turnId,
			delegations,
			messages: delegationMessages,
		});
		setBoardFocus({ kind: "round", turnId: target.turnId, postNo, nonce });
		toggleBoardPane("board");
		if (postNo === null) {
			notify("该记录尚未生成板帖，无法定位到具体板帖；已为你选中该轮次。");
		}
	};

	useEffect(() => {
		if (!rosterOpen) return;
		const onMouseDown = (event: MouseEvent) => {
			const target = event.target as Node | null;
			if (!target) return;
			if (!rosterPanelRef.current?.contains(target) && !headerHumansBtnRef.current?.contains(target)) {
				transitionView("panel", () => resetRoster(false));
			}
		};
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape") transitionView("panel", () => resetRoster(false));
		};
		document.addEventListener("mousedown", onMouseDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("mousedown", onMouseDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [rosterOpen, resetRoster]);

	const isTurnRunning = Boolean(selectedMatterId && activeMatterProgress);
	const loadedMatterId = matterDetail?.matter.id ?? null;
	const activeLoadedId = selectedMatterId && loadedMatterId === selectedMatterId ? loadedMatterId : null;
	const messageCount = matterDetail?.userMessages.length ?? 0;
	const streamLen = props.streamingDelta.length;

	const { chatScrollRef, chatStreamInnerRef, messagesEndRef, handleStreamScroll } = useChatScroll({
		activeLoadedId,
		messageCount,
		streamLen,
	});

	// Mirrored delegation records feed the feed's 「查看交接」 cards and the board-post lookup they jump to, so
	// they load with the matter: the cards are the entry point and must exist before any tab is opened.
	useEffect(() => {
		if (!selectedMatterId) return;
		let cancelled = false;
		let loading = false;
		let pending = false;
		setDelegationMessages([]);
		const refresh = async () => {
			if (loading) {
				pending = true;
				return;
			}
			loading = true;
			try {
				do {
					pending = false;
					const mirrored = await fetchMatterDelegationMessages(selectedMatterId);
					if (!cancelled) setDelegationMessages((current) => mergeDelegationMessages(mirrored, current));
				} while (pending && !cancelled);
			} catch (error) {
				if (!cancelled) notify(`读取委托记录失败：${error instanceof Error ? error.message : String(error)}`);
			} finally {
				loading = false;
			}
		};
		const unsubscribe = subscribeBoardSseEvents({
			onCollaborationUpdated: (matterId) => {
				if (matterId === selectedMatterId) void refresh();
			},
			onBoardPostCreated: (event) => {
				if (event.matterId !== selectedMatterId) return;
				void fetchBoardPost(selectedMatterId, event.postNo)
					.then(({ post }) => {
						if (cancelled) return;
						const message = mirroredPostToMessage(post);
						if (message) setDelegationMessages((current) => mergeDelegationMessages(current, [message]));
					})
					.catch(() => {
						if (!cancelled) void refresh();
					});
			},
		});
		void refresh();
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [selectedMatterId, notify]);

	const conversationMessages = matterDetail?.userMessages;
	const activeTurnId = activeMatterProgress?.sourceUserMessageId;
	const delegations = useMemo(
		() => buildMatterDelegations(conversationMessages ?? [], delegationMessages, activeTurnId),
		[conversationMessages, delegationMessages, activeTurnId],
	);

	const {
		effectiveOrgId,
		selectedOrganization,
		orgFilteredWorkspaces,
		orgMembers,
		scopedMembers,
		ownerCollab,
		humanPeerCandidates,
		assignedCollabIds,
		matterHumanParticipants,
		allActiveHumans,
		leadAi,
		inGroupAiMembers,
		nonLeadGroupAiMembers,
		removedAiMembers,
		observerAis,
		isArchitectMode,
		businessCount,
	} = useChatStageParticipants({
		isSuperAdmin,
		currentUser,
		orgMembersByOrgId,
		orgEffectiveMemberIds,
		selectedWorkspace,
		selectedOrgId,
		workspaces,
		organizations,
		members,
		selectedMemberId,
		headerContact,
		selectedMatterId,
		matterDetail,
		templateByRoleId,
		matterAiMemberIds,
		observerMemberIds,
		observersEnabled,
		draftCollaboratorIds: initiation.draftCollaboratorIds,
	});

	const decisionAssignees = matterDetail
		? (orgMembersByOrgId[matterDetail.matter.orgId ?? ""] ?? []).filter(
				({ userId, orgRole, userStatus }) =>
					orgRole !== "org_viewer" &&
					(!userStatus || userStatus === "active") &&
					(userId === matterDetail.matter.createdByUserId ||
						matterDetail.matter.collaboratorIds?.includes(userId)),
			)
		: [];
	const pendingDecisions = collectPendingDecisions(matterDetail);

	const activeFloatingClarification = useActiveClarification({
		matterDetail,
		organizations,
		isSuperAdmin,
		accountUser,
		canManageMatter,
		currentUser,
		memberName,
	});

	const isNewMatter = !selectedMatterId && !isArchitectMode;
	const latestBoardPost = board.snapshot?.posts.at(-1);
	const stageClass = cn(
		"relative flex-1 min-h-0",
		sideDocs.visible && paneWidth.resizable
			? "grid grid-cols-[minmax(380px,1fr)_8px_minmax(320px,min(var(--matter-side-width),calc(100%_-_388px)))] h-full overflow-hidden"
			: isNewMatter
				? "flex flex-col overflow-y-auto pb-10"
				: "flex flex-col",
	);
	const boardPillToneClass = showBoardPane
		? "border-accent bg-accent-soft text-accent"
		: BOARD_PILL_TONES[matterCollaborationMode === "board" ? boardStatus.tone : "idle"];
	const boardDotToneClass = BOARD_DOT_TONES[matterCollaborationMode === "board" ? boardStatus.tone : "idle"];
	const isArchived = matterDetail?.matter.status === "archived";
	const nextSteps =
		!activeFloatingClarification && !isTurnRunning && matterDetail?.userMessages.at(-1)?.senderType === "member"
			? readNextStepsFromMetadata(matterDetail.userMessages.at(-1)!.metadata)
			: [];
	const isSoloMode = isSoloMemberId(matterDetail?.matter.leadMemberId, members, templateByRoleId);
	const canSwitchBoardMode = Boolean(
		canManageMatter &&
			!isTurnRunning &&
			!isArchitectMode &&
			!isSoloMode &&
			matterDetail &&
			!isArchived &&
			props.onUpdateCollaborationMode,
	);
	const showBoardStrip = Boolean(
		activeLoadedId && matterDetail && !isSoloMode && (hasBoardActivity || !isArchitectMode),
	);
	const mentionMembers = [
		...filterBusinessMembers(inGroupAiMembers, templateByRoleId).map(({ id, displayName, roleTitle }) => ({
			id,
			displayName,
			roleTitle,
			kind: "ai" as const,
		})),
		...allActiveHumans
			.filter(
				(person) =>
					person.id !== currentUser?.id &&
					(person.id === matterDetail?.matter.createdByUserId ||
						assignedCollabIds.includes(person.id) ||
						(person.id === ownerCollab?.id &&
							(matterDetail?.matter.visibility ?? initiation.draftVisibility) !== "private")),
			)
			.map(({ id, name }) => ({ id, displayName: name, kind: "human" as const })),
	];

	return (
		<div
			ref={stageRef}
			className={stageClass}
			style={{ "--matter-side-width": `${paneWidth.width}px` } as React.CSSProperties}
		>
			<div className={cn("flex flex-col flex-1 min-w-0 min-h-0 relative", isNewMatter ? "h-auto" : "h-full")}>
				<ChatStageHeader
					selectedOrganization={selectedOrganization}
					selectedWorkspace={selectedWorkspace}
					headerTheme={props.headerTheme}
					contactLabel={
						!selectedMatterId && selectedMemberId === "auto"
							? "新事项"
							: (headerContact?.displayName ?? "AI 团队")
					}
					matterDetail={matterDetail}
					isArchitectMode={isArchitectMode}
					isTurnRunning={isTurnRunning}
					activeMatterProgress={activeMatterProgress}
					allActiveHumans={allActiveHumans}
					inGroupAiMembers={inGroupAiMembers}
					totalAiMembersCount={businessCount}
					leadAi={leadAi}
					nonLeadGroupAiMembers={nonLeadGroupAiMembers}
					observerAis={observerAis}
					observersEnabled={observersEnabled}
					rosterOpen={rosterOpen}
					headerHumansBtnRef={headerHumansBtnRef}
					onToggleRoster={() => transitionView("panel", () => resetRoster(!rosterOpen))}
					sidePaneOpen={sideDocs.visible}
					onToggleSidePane={sideDocs.togglePane}
				/>

				{showBoardStrip && matterDetail && (
					<section
						className="flex items-center justify-between gap-2.5 px-4 py-1.5 border-b border-line bg-subtle shrink-0 min-h-[38px]"
						aria-label="公告板协作状态"
					>
						<div className="flex items-center gap-2.5 min-w-0 flex-1">
							{hasBoardActivity ? (
								<>
									<button
										type="button"
										className={cn(BOARD_PILL_BASE_CLASSES, boardPillToneClass)}
										aria-expanded={showBoardPane}
										onClick={() => toggleBoardPane()}
									>
										<span
											className={cn("size-2 rounded-full shrink-0", boardDotToneClass)}
											aria-hidden="true"
										/>
										<span>{matterCollaborationMode === "board" ? boardStatus.label : "Lead · 协作记录"}</span>
									</button>
									{latestBoardPost && (
										<button
											type="button"
											className="border-0 bg-transparent px-1 py-0.5 text-xs text-ink-secondary text-left truncate min-w-0 cursor-pointer hover:text-ink hover:underline"
											title="打开公告板查看最新交接"
											onClick={() => toggleBoardPane("board")}
										>
											#{latestBoardPost.postNo} @{latestBoardPost.authorId} · {latestBoardPost.summary}
										</button>
									)}
								</>
							) : (
								<span className="text-xs text-ink-muted truncate">当前为轻量主责模式（Lead）</span>
							)}
						</div>
						<div className="flex items-center gap-2 shrink-0">
							{canSwitchBoardMode && (
								<Button
									variant="inline"
									size="xs"
									title={
										matterCollaborationMode === "board"
											? "保留已有看板交付与结论，切回轻量主责继续追问或微调"
											: "保留当前对话与资料空间文档，升级交由总控动态组建 Builder/Verifier 异步交付"
									}
									onClick={() =>
										props.onUpdateCollaborationMode?.(
											matterCollaborationMode === "board" ? "lead" : "board",
											matterCollaborationMode === "board"
												? null
												: (matterDetail.matter.coordinatorMemberId ??
														matterDetail.matter.leadMemberId ??
														null),
										)
									}
								>
									{matterCollaborationMode === "board" ? "切回轻量主责" : "升级为 Board 团队交付"}
								</Button>
							)}
							{(hasBoardActivity || matterCollaborationMode === "lead") && (
								<Button
									variant="secondary"
									size="xs"
									className={cn("rounded-pill", showBoardPane && "border-accent bg-accent-soft text-accent")}
									aria-expanded={showBoardPane}
									onClick={() => toggleBoardPane()}
								>
									{showBoardPane ? "收起看板" : "打开看板"}
								</Button>
							)}
						</div>
					</section>
				)}

				<div className="relative flex-1 min-h-0 flex flex-col">
					{rosterOpen && (
						<ViewFade type="panel">
							<MatterRosterPopover
								panelRef={rosterPanelRef}
								rosterMode={rosterMode}
								rosterSearch={rosterSearch}
								isOwner={isOwner && canManageMatter}
								isTurnRunning={isTurnRunning}
								selectedMatterId={selectedMatterId}
								currentUser={currentUser}
								ownerCollab={ownerCollab}
								nonOwnerCollaborators={humanPeerCandidates}
								matterHumanParticipants={matterHumanParticipants}
								assignedCollabIds={assignedCollabIds}
								members={scopedMembers}
								inGroupAiMembers={inGroupAiMembers}
								nonLeadGroupAiMembers={nonLeadGroupAiMembers}
								removedAiMembers={removedAiMembers}
								leadAi={leadAi}
								observersEnabled={observersEnabled}
								observerAis={observerAis}
								matterAiMemberIds={matterAiMemberIds}
								matterConsultMemberIds={props.matterConsultMemberIds ?? null}
								onSearchChange={setRosterSearch}
								onModeChange={setRosterMode}
								onClose={closeRoster}
								onOpenTeam={props.onOpenTeam}
								onChangeLeadMember={onChangeLeadMember}
								onUpdateMatterAiMembers={props.onUpdateMatterAiMembers}
								onUpdateMatterConsultMembers={props.onUpdateMatterConsultMembers}
								onToggleObserversEnabled={props.onToggleObserversEnabled}
								onUpdateMatterObservers={onUpdateMatterObservers}
								onUpdateMatterCollaborators={props.onUpdateMatterCollaborators}
								onConsultArchitect={props.onConsultArchitect}
							/>
						</ViewFade>
					)}

					{pendingDecisions.length > 0 && (
						<details className="px-4 py-1 border-b border-line bg-stage" key={selectedMatterId}>
							<summary className="cursor-pointer w-fit py-1 text-sm font-semibold text-ink">
								待人类决定 · {pendingDecisions.length}
							</summary>
							<ul className="list-none p-0 m-0 mb-1.5 max-h-40 overflow-y-auto">
								{pendingDecisions.map(({ id, label }) => (
									<li key={id}>
										<Button
											variant="inline"
											size="xs"
											className="text-left"
											onClick={() => {
												const target = document.getElementById(`matter-message-${id}`);
												target?.focus({ preventScroll: true });
												target?.scrollIntoView({ block: "start" });
											}}
										>
											{label}
										</Button>
									</li>
								))}
							</ul>
						</details>
					)}

					<MessageFeed
						chatScrollRef={chatScrollRef}
						chatStreamInnerRef={chatStreamInnerRef}
						messagesEndRef={messagesEndRef}
						onScroll={handleStreamScroll}
						selectedMatterId={selectedMatterId}
						selectedMemberId={selectedMemberId}
						headerContact={headerContact}
						headerTheme={props.headerTheme}
						selectedOrganization={selectedOrganization}
						selectedWorkspace={selectedWorkspace}
						templateByRoleId={templateByRoleId}
						matterDetail={matterDetail}
						activeMatterProgress={activeMatterProgress}
						activeDialogs={props.activeDialogs}
						floatingClarificationMessageId={activeFloatingClarification?.messageId ?? null}
						progressStartedAt={props.progressStartedAt}
						streamingDelta={props.streamingDelta}
						streamingSegments={props.streamingSegments}
						isNewMatter={isNewMatter}
						isOwner={isOwner}
						canManageMatter={canManageMatter}
						decisionAssignees={decisionAssignees}
						isSuperAdmin={isSuperAdmin}
						accountUser={accountUser}
						currentUser={currentUser}
						organizations={organizations}
						isTurnRunning={isTurnRunning}
						members={members}
						memberName={memberName}
						delegations={delegations}
						onOpenDelegations={openDelegationTarget}
						onOpenLightbox={setLightboxImage}
						onPreviewFile={openFilePreview}
						onOpenDeliverables={onOpenDeliverables}
						onOpenSideDoc={sideDocs.openDoc}
						onApproveAiRequest={isArchived ? undefined : props.onApproveAiRequest}
						onDismissAiRequest={isArchived ? undefined : props.onDismissAiRequest}
						onApplyRoleProposals={isArchived ? undefined : props.onApplyRoleProposals}
						onDismissRoleProposals={isArchived ? undefined : props.onDismissRoleProposals}
						onSendQuickPrompt={isArchived ? undefined : onSendQuickPrompt}
						onFillComposer={(text) => {
							dockDraft.onComposerTextChange(text);
							dockDraft.composerRef.current?.focus();
						}}
						onLaunchWithNewRoles={props.onLaunchWithNewRoles}
						onSkillProposalDone={() => void onRefresh()}
						onOpenSkillTrust={props.onOpenSkillTrust}
						onNotice={props.onNotice}
						onAbortMatter={props.onAbortMatter}
					/>

					{isArchived && matterDetail ? (
						<div className="w-[min(760px,calc(100%-32px))] mx-auto mb-4 px-4 py-3 border border-line rounded-lg bg-subtle flex items-center justify-between gap-3 flex-wrap shrink-0">
							<div className="inline-flex items-center gap-2.5 text-xs text-ink-secondary">
								<Badge tone="neutral" size="sm">
									已归档
								</Badge>
								<span>该事项已归档，当前为只读状态，不能继续发送消息。</span>
							</div>
							<div className="inline-flex items-center gap-2 shrink-0">
								{props.onToggleArchiveMatter && (
									<Button
										variant="primary"
										size="xs"
										className="rounded-pill"
										onClick={() => props.onToggleArchiveMatter?.(matterDetail.matter.id, false)}
									>
										恢复事项
									</Button>
								)}
								<Button variant="secondary" size="xs" className="rounded-pill" onClick={props.onNewMatter}>
									+ 新建事项
								</Button>
							</div>
						</div>
					) : (
						<>
							{activeFloatingClarification && matterDetail && (
								<FloatingClarificationDock
									key={`${activeFloatingClarification.messageId}:${activeFloatingClarification.decision.revision}`}
									matter={matterDetail.matter}
									messageId={activeFloatingClarification.messageId}
									decision={activeFloatingClarification.decision}
									requestedBy={activeFloatingClarification.requestedBy}
									isRunning={isTurnRunning}
									onAnswered={() => void onRefresh()}
								/>
							)}

							{nextSteps.length > 0 && (
								<section
									className="flex items-center gap-2 flex-wrap max-w-[820px] w-full mx-auto mb-2 px-3"
									aria-label="建议的下一步"
								>
									<span className="text-micro font-semibold text-ink-muted whitespace-nowrap">下一步</span>
									<div className="flex items-center gap-1.5 flex-wrap">
										{nextSteps.map((item) => (
											<button
												key={item.prompt}
												type="button"
												className={cn(
													NEXT_STEP_CHIP_BASE_CLASSES,
													item.kind === "capture"
														? "border-success-border"
														: item.kind === "verify"
															? "border-observer-border"
															: "border-line",
												)}
												title={`${item.prompt}\n（点击直接发送，Shift+点击填入输入框编辑）`}
												disabled={props.submitting}
												onClick={(ev) => {
													if (ev.shiftKey || !onSendQuickPrompt) {
														dockDraft.onComposerTextChange(item.prompt);
														dockDraft.composerRef.current?.focus();
														return;
													}
													void onSendQuickPrompt(item.prompt);
												}}
											>
												{item.label}
											</button>
										))}
									</div>
								</section>
							)}

							<ComposerDock
								{...dockDraft}
								modelControl={props.modelControl}
								initiationPanel={
									!selectedMatterId ? (
										<MatterInitiationPanel
											{...initiation}
											isOwner={isOwner}
											observersEnabled={observersEnabled}
											hasWorkspace={Boolean(selectedWorkspaceId)}
											hasPromptText={Boolean(
												composerText.trim() || pendingFiles.some((file) => file.content.trim()),
											)}
											members={scopedMembers}
											orgMembers={orgMembers}
											initiatorId={accountUser?.id ?? currentUser?.id}
											initiatorName={accountUser?.displayName ?? currentUser?.name}
											templateByRoleId={templateByRoleId}
											selectedMemberId={selectedMemberId}
											draftObserverMemberIds={observerMemberIds}
											onSelectLeadMember={onChangeLeadMember}
											onUpdateDraftObserverIds={onUpdateMatterObservers}
										/>
									) : undefined
								}
								composerDockRef={composerDockRef}
								isOwner={isOwner}
								mentionMembers={mentionMembers}
								leadMemberId={leadAi?.id ?? null}
								observerMemberIds={observerAis.map(({ id }) => id)}
								allowUnboundOrg={isSuperAdmin || organizations.length === 0}
								isArchitectMode={isArchitectMode}
								isTurnRunning={isTurnRunning}
								submitting={props.submitting}
								effectiveOrgId={effectiveOrgId}
								selectedWorkspaceId={selectedWorkspaceId}
								selectedMatterId={selectedMatterId}
								activeMatterProgress={activeMatterProgress}
								progressStartedAt={props.progressStartedAt}
								organizations={organizations}
								orgFilteredWorkspaces={orgFilteredWorkspaces}
								onCloseRoster={closeRoster}
								onSelectOrganization={props.onSelectOrganization}
								onSelectWorkspace={props.onSelectWorkspace}
								onNewMatter={props.onNewMatter}
								onSendPrompt={props.onSendPrompt}
								onAbortMatter={props.onAbortMatter}
								onOpenLightbox={setLightboxImage}
								onPreviewFile={openFilePreview}
							/>
						</>
					)}

					<AttachmentPreviewModals
						lightboxImage={lightboxImage}
						previewFile={previewFile}
						onCloseLightbox={() => setLightboxImage(null)}
						onCloseFilePreview={closeFilePreview}
						onExpandPastedFile={onExpandPastedFile}
						onNotice={props.onNotice}
					/>
				</div>
			</div>
			{sideDocs.visible && paneWidth.resizable && (
				<MatterPaneDivider stageRef={stageRef} width={paneWidth.width} onChange={paneWidth.changeWidth} />
			)}
			{sideDocs.tabs.length > 0 && activeLoadedId && matterDetail && (
				<ChatStageSideContent
					side={sideDocs}
					board={board}
					matter={matterDetail}
					activeProgress={activeMatterProgress}
					mode={matterCollaborationMode}
					boardTab={boardPaneTab}
					setBoardTab={setBoardPaneTab}
					eventAgentId={boardEventAgentId}
					setEventAgentId={setBoardEventAgentId}
					eventType={boardEventType}
					setEventType={setBoardEventType}
					canControl={Boolean(isOwner || canManageMatter)}
					allowBoard={!isSoloMode}
					boardFocus={boardFocus}
					overlay={!paneWidth.resizable}
					workspaces={workspaces}
					memberName={memberName}
					onOpenSpace={onOpenDeliverables}
					onNotice={props.onNotice}
				/>
			)}
		</div>
	);
}
