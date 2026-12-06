import {
	type BackgroundCommandDto,
	type ChatDto,
	canProjectMemberExecute,
	type ModelSelection,
	type ProjectDto,
	type ProjectMemberDto,
	type ProjectMemberRole,
} from "@pa/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SpaceDocumentMetaDto } from "../api/space.ts";
import {
	abortUnifiedChat,
	createChat,
	fetchChatRuns,
	fetchProjectBackgroundCommands,
	fetchProjectBoard,
	fetchProjectDetail,
	fetchProjectRuns,
	type PiNativeCommandDto,
	resumeInterruptedProjectRun,
	sendUnifiedChatMessage,
	stopProjectBackgroundCommand,
	type UnifiedBoardMemberDto,
	type UnifiedTaskRunDto,
	updateChat,
} from "../api/unified.ts";
import type { PendingDialogDto } from "../api.ts";
import { AttachmentPreviewModals, useAttachmentPreview } from "../components/chat/AttachmentPreviewModals.tsx";
import { DialogApprovalCard } from "../components/chat/DialogApprovalCard.tsx";
import { useModelCatalog } from "../components/ModelPicker.tsx";
import { agentStripItems } from "../components/unified/agent-strip-items.ts";
import { ProjectInviteModal } from "../components/unified/ProjectInviteModal.tsx";
import { mergeTranscript, type PendingPrompt, visiblePendingPrompts } from "../components/unified/pending-prompts.ts";
import { addSpaceDocRef, composePromptWithSpaceDocs, type SpaceDocRef } from "../components/unified/space-doc-refs.ts";
import { UnifiedAgentsStrip } from "../components/unified/UnifiedAgentsStrip.tsx";
import { UnifiedComposerDock } from "../components/unified/UnifiedComposerDock.tsx";
import { UnifiedAgentTabs, UnifiedProjectHeader } from "../components/unified/UnifiedProjectHeader.tsx";
import { UnifiedProjectRightPane, type UnifiedRightPaneTab } from "../components/unified/UnifiedProjectRightPane.tsx";
import { UnifiedTranscript } from "../components/unified/UnifiedTranscript.tsx";
import { collectBoundWorkspaces, sortWorkspaceChoices } from "../components/unified/unified-workspaces.ts";
import { useOpenAgentTabs } from "../components/unified/use-open-agent-tabs.ts";
import { useComposerDraft } from "../hooks/useComposerDraft.ts";
import { usePiSlashCommands } from "../hooks/usePiSlashCommands.ts";
import { useProjectInvite } from "../hooks/useProjectInvite.ts";
import { useChatSpaceDocIndex, useUnifiedSseSync } from "../hooks/useUnifiedLiveSync.ts";
import { Banner } from "../primitives/index.ts";
import { useSessionStore, useWorkbenchStore } from "../stores/index.ts";

interface UnifiedProjectViewProps {
	projectId: string | null;
	unifiedChatId: string | null;
	defaultWorkspaceId?: string | null;
	onChangeWorkspaceId?: (workspaceId: string) => void;
	onSelectChat?: (chatId: string) => void;
	onSelectProject?: (projectId: string) => void;
	onOpenSpace: (spaceId?: string) => void;
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
}

/**
 * 0.10.0 unified container stage (P-1004-F2 / P-1005 S2–S3):
 * - Default landing (`#/` / `+ New Chat` / Repositories `+`): quick-start composer; creates a lightweight chat on send (Repos `+` binds selectedWorkspaceId first).
 * - Project mode: top `Main` + named sub-agent multi-Tab observation, top-right `+ Invite` modal,
 *   collapsible `Agents` active strip, `/` Pi native command autocomplete, and pure-observation activity + Spaces pane.
 * - Personal single-repo Chat mode: lightweight single-Main conversation without Board/Invite chrome.
 */
export function UnifiedProjectView({
	projectId,
	unifiedChatId,
	defaultWorkspaceId = null,
	onChangeWorkspaceId,
	onSelectChat,
	onOpenSpace,
	onNotice,
	onError,
}: UnifiedProjectViewProps) {
	const bootstrap = useSessionStore((s) => s.bootstrap);
	const requestedAgentTab = useWorkbenchStore((s) => s.requestedAgentTab);
	const clearRequestedAgentTab = useWorkbenchStore((s) => s.clearRequestedAgentTab);
	const { catalog } = useModelCatalog();

	const [project, setProject] = useState<ProjectDto | null>(null);
	const [projectMembers, setProjectMembers] = useState<ProjectMemberDto[]>([]);
	const [myProjectRole, setMyProjectRole] = useState<ProjectMemberRole | null>(null);
	const [chats, setChats] = useState<ChatDto[]>([]);
	const [personalChat, setPersonalChat] = useState<ChatDto | null>(null);
	const [boardMembers, setBoardMembers] = useState<UnifiedBoardMemberDto[]>([]);
	const [backgroundCommands, setBackgroundCommands] = useState<BackgroundCommandDto[]>([]);
	const [spaceDocs, setSpaceDocs] = useState<SpaceDocumentMetaDto[]>([]);
	const [requestedFileDoc, setRequestedFileDoc] = useState<{ doc: SpaceDocumentMetaDto; nonce: number } | null>(null);
	const [runs, setRuns] = useState<UnifiedTaskRunDto[]>([]);
	const [pendingPrompts, setPendingPrompts] = useState<PendingPrompt[]>([]);
	const [pendingSpaceDocs, setPendingSpaceDocs] = useState<SpaceDocRef[]>([]);
	const [activeAgentTab, setActiveAgentTab] = useState<string>("main");
	const [agentsStripOpen, setAgentsStripOpen] = useState(false);
	const [rightPaneTab, setRightPaneTab] = useState<UnifiedRightPaneTab>("activity");
	const [personalSpacesOpen, setPersonalSpacesOpen] = useState(false);
	const rightPaneOpen = useWorkbenchStore((s) => s.rightPaneOpen);
	const setRightPaneOpen = useWorkbenchStore((s) => s.setRightPaneOpen);
	const [spaceRefreshToken, setSpaceRefreshToken] = useState(0);
	const [specRefreshToken, setSpecRefreshToken] = useState(0);
	const [pendingDialogs, setPendingDialogs] = useState<PendingDialogDto[]>([]);
	const [dialogInputs, setDialogInputs] = useState<Record<string, string>>({});
	const [sending, setSending] = useState(false);
	const [isRunning, setIsRunning] = useState(false);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	/** Held until the first send creates a personal chat on the landing composer. */
	const [draftModelSelection, setDraftModelSelection] = useState<ModelSelection | null>(null);
	const { lightboxImage, setLightboxImage, previewFile, openFilePreview, closeFilePreview } = useAttachmentPreview();

	const { openTabs, resetAgentTabs, markLoadedRuns, openAgentTab, closeAgentTab } = useOpenAgentTabs(runs);
	const selectAgentTab = useCallback(
		(name: string) => {
			openAgentTab(name);
			setActiveAgentTab(name);
		},
		[openAgentTab],
	);
	const handleCloseAgentTab = (name: string) => {
		closeAgentTab(name);
		if (activeAgentTab === name) setActiveAgentTab("main");
	};

	const invite = useProjectInvite(projectId, setProjectMembers, onNotice);

	const composerRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const transcriptRef = useRef<HTMLDivElement | null>(null);
	const followTranscriptRef = useRef(true);
	const draftKey =
		projectId && activeAgentTab !== "main"
			? `unified:${projectId}:agent:${activeAgentTab}`
			: `unified:${projectId ?? unifiedChatId ?? "none"}`;
	const setComposerError = useCallback(
		(message: string | null) => {
			if (message) onError?.(message);
		},
		[onError],
	);
	const {
		composerText: promptText,
		setComposerText: setPromptText,
		composerImages: pendingImages,
		composerFiles: pendingFiles,
		clearSentComposer,
		handleAddComposerAttachments,
		handleAddPastedText,
		handleRemoveComposerImage,
		handleRemoveComposerFile,
		handleExpandPastedFile,
	} = useComposerDraft(draftKey, composerRef, setComposerError);

	const {
		slashState,
		slashIdx,
		setSlashIdx,
		filteredCommands,
		loading: slashLoading,
		syncSlashFromCursor,
		closeSlash,
	} = usePiSlashCommands(
		(projectId
			? chats.find(
					(chat) =>
						chat.instanceName === activeAgentTab || (activeAgentTab === "main" && chat.chatRole === "main"),
				)?.workspaceId
			: personalChat?.workspaceId) ?? defaultWorkspaceId,
	);

	const mainChatId = useMemo(() => {
		if (projectId) {
			return chats.find((c) => c.chatRole === "main")?.id ?? chats[0]?.id ?? null;
		}
		return unifiedChatId;
	}, [projectId, chats, unifiedChatId]);

	const reload = useCallback(async () => {
		if (!projectId && !unifiedChatId) {
			setProject(null);
			setProjectMembers([]);
			setMyProjectRole(null);
			setChats([]);
			setPersonalChat(null);
			setBoardMembers([]);
			setBackgroundCommands([]);
			setSpaceDocs([]);
			setRequestedFileDoc(null);
			setPendingDialogs([]);
			setRuns([]);
			setIsRunning(false);
			setLoadError(null);
			return;
		}
		setLoading(true);
		setLoadError(null);
		try {
			if (projectId) {
				const [detail, board, runsRes, bgRes] = await Promise.all([
					fetchProjectDetail(projectId),
					fetchProjectBoard(projectId),
					fetchProjectRuns(projectId),
					fetchProjectBackgroundCommands(projectId).catch(() => ({ commands: [] as BackgroundCommandDto[] })),
				]);
				setProject(detail.project);
				setProjectMembers(detail.members);
				setMyProjectRole(detail.myRole ?? null);
				setChats(detail.chats);
				setPersonalChat(null);
				setBoardMembers(board.boardMembers);
				setBackgroundCommands(bgRes.commands);
				setPendingDialogs(board.pendingDialogs ?? []);
				setRuns(runsRes.runs);
				markLoadedRuns(runsRes.runs);
				setIsRunning(runsRes.runs.some((r) => r.status === "running" || r.status === "queued"));
			} else if (unifiedChatId) {
				const res = await fetchChatRuns(unifiedChatId);
				setProject(null);
				setProjectMembers([]);
				setMyProjectRole(null);
				setChats([]);
				setPersonalChat(res.chat);
				setBoardMembers([]);
				setBackgroundCommands([]);
				setPendingDialogs(res.pendingDialogs ?? []);
				setRuns(res.runs);
				markLoadedRuns(res.runs);
				setIsRunning(res.running);
			}
		} catch (err: unknown) {
			setLoadError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [projectId, unifiedChatId, markLoadedRuns]);

	useEffect(() => {
		setActiveAgentTab("main");
		resetAgentTabs();
		setRightPaneTab("activity");
		setRequestedFileDoc(null);
		followTranscriptRef.current = true;
		void reload();
	}, [reload, resetAgentTabs]);

	useLayoutEffect(() => {
		const el = transcriptRef.current;
		if (el && followTranscriptRef.current) el.scrollTop = el.scrollHeight;
	}, [runs, pendingPrompts, activeAgentTab]);

	// Consume sidebar subagent click requests targeting this project.
	useEffect(() => {
		if (!projectId || !requestedAgentTab) return;
		if (requestedAgentTab.projectId !== projectId) return;
		selectAgentTab(requestedAgentTab.instanceName);
		clearRequestedAgentTab();
	}, [projectId, requestedAgentTab, clearRequestedAgentTab, selectAgentTab]);

	const bumpSpaceRefresh = useCallback(() => setSpaceRefreshToken((n) => n + 1), []);
	const bumpSpecRefresh = useCallback(() => setSpecRefreshToken((n) => n + 1), []);
	useChatSpaceDocIndex({
		sharedSpaceId: project?.sharedSpaceId ?? null,
		chatWorkspaceId: personalChat?.workspaceId ?? null,
		refreshToken: spaceRefreshToken,
		setSpaceDocs,
	});
	useUnifiedSseSync({
		projectId,
		mainChatId,
		reload,
		onError,
		setIsRunning,
		setRuns,
		setPendingDialogs,
		bumpSpaceRefresh,
		bumpSpecRefresh,
	});

	const agentTabs = useMemo(() => ["main", ...openTabs], [openTabs]);
	const knownAgentNames = useMemo(() => {
		const names = new Set<string>(["main"]);
		for (const member of boardMembers) names.add(member.instanceName);
		for (const run of runs) names.add(run.instanceName);
		return names;
	}, [boardMembers, runs]);
	const stripAgents = useMemo(() => agentStripItems(boardMembers, runs, !project), [boardMembers, project, runs]);
	const memberByName = useMemo(
		() => new Map(boardMembers.map((member) => [member.instanceName, member])),
		[boardMembers],
	);
	const activeSubagentMember = activeAgentTab !== "main" ? (memberByName.get(activeAgentTab) ?? null) : null;

	const boundWorkspaces = useMemo(
		() =>
			collectBoundWorkspaces({
				workspaces: bootstrap?.workspaces ?? [],
				project,
				chats,
				activeAgentTab,
				fallbackWorkspaceId: personalChat?.workspaceId ?? defaultWorkspaceId,
			}),
		[bootstrap?.workspaces, project, activeAgentTab, chats, personalChat?.workspaceId, defaultWorkspaceId],
	);

	/** Landing New Chat draft: no Project and no persisted personal chat yet. */
	const isLandingNewChat = !projectId && !unifiedChatId && !personalChat;
	const workspaceChoices = useMemo(
		() => (isLandingNewChat ? sortWorkspaceChoices(bootstrap?.workspaces ?? []) : undefined),
		[bootstrap?.workspaces, isLandingNewChat],
	);

	const handleOpenSpaceDocTab = useCallback((doc: SpaceDocumentMetaDto) => {
		setRequestedFileDoc((prev) => ({ doc, nonce: (prev?.nonce ?? 0) + 1 }));
	}, []);

	const filteredRuns = useMemo(
		() => runs.filter((run) => run.instanceName === activeAgentTab),
		[runs, activeAgentTab],
	);

	const insertSlashCommand = (cmd: PiNativeCommandDto) => {
		if (!slashState) return;
		const el = composerRef.current;
		const inserted = `/${cmd.name} `;
		const next = promptText.slice(0, slashState.start) + inserted + promptText.slice(slashState.end);
		const nextCaret = slashState.start + inserted.length;
		setPromptText(next);
		closeSlash();
		requestAnimationFrame(() => {
			el?.focus();
			el?.setSelectionRange(nextCaret, nextCaret);
		});
	};

	const canExecuteBase = !project || (myProjectRole ? canProjectMemberExecute(myProjectRole) : true);
	/** Non-Project specialist tabs are view-only (Grok-Build-like); Project subagent tabs stay interactive. */
	const lightweightViewOnly = !project && activeAgentTab !== "main";
	const canExecute = canExecuteBase && !lightweightViewOnly;
	const isProjectOwner = Boolean(project) && myProjectRole === "owner";

	// Autofocus composer on landing New Chat, workspace rebind via Repos +, and personal/repo chat open.
	useEffect(() => {
		if (projectId) return;
		const frame = requestAnimationFrame(() => composerRef.current?.focus());
		return () => cancelAnimationFrame(frame);
	}, [projectId, unifiedChatId, defaultWorkspaceId]);

	const activeTargetChatId = useMemo(() => {
		if (!projectId) return unifiedChatId;
		if (activeAgentTab !== "main") {
			const subChat = chats.find((c) => c.chatRole === "subagent" && c.instanceName === activeAgentTab);
			if (subChat) return subChat.id;
		}
		return mainChatId;
	}, [projectId, unifiedChatId, activeAgentTab, chats, mainChatId]);
	const transcriptItems = useMemo(
		() =>
			mergeTranscript(filteredRuns, visiblePendingPrompts(pendingPrompts, activeTargetChatId, activeAgentTab, runs)),
		[filteredRuns, pendingPrompts, activeTargetChatId, activeAgentTab, runs],
	);

	const mainChat = useMemo(() => chats.find((c) => c.chatRole === "main") ?? null, [chats]);
	const activeMainChat = projectId ? mainChat : personalChat;
	const modelSelection = activeMainChat?.modelSelection ?? draftModelSelection;
	const platformDefaultModel = catalog?.platformDefault ?? catalog?.defaultModel ?? null;

	useEffect(() => {
		if (activeMainChat) setDraftModelSelection(null);
	}, [activeMainChat?.id]);

	const handleChangeModelSelection = useCallback(
		async (value: ModelSelection | null) => {
			if (!canExecute) return;
			if (!activeMainChat) {
				setDraftModelSelection(value);
				return;
			}
			try {
				const res = await updateChat(activeMainChat.id, { modelSelection: value });
				if (projectId) {
					setChats((prev) => prev.map((chat) => (chat.id === res.chat.id ? res.chat : chat)));
				} else {
					setPersonalChat(res.chat);
				}
			} catch (error) {
				onError?.(error instanceof Error ? error.message : String(error));
				throw error;
			}
		},
		[activeMainChat, canExecute, onError, projectId],
	);

	const handleSend = async (overridePrompt?: string) => {
		if (!canExecute) return;
		const isOverride = typeof overridePrompt === "string";
		const trimmed = composePromptWithSpaceDocs(
			(isOverride ? overridePrompt : promptText).trim(),
			isOverride ? [] : pendingSpaceDocs,
		);
		const hasAttachments = !isOverride && (pendingImages.length > 0 || pendingFiles.length > 0);
		if ((!trimmed && !hasAttachments) || sending) return;
		setSending(true);
		const pendingId = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
		try {
			let targetChatId = activeTargetChatId;
			if (!targetChatId) {
				const created = await createChat({
					workspaceId: defaultWorkspaceId || workspaceChoices?.[0]?.id || null,
					title: trimmed ? trimmed.slice(0, 48) : "新对话",
					modelSelection: draftModelSelection,
				});
				targetChatId = created.chat.id;
				setPersonalChat(created.chat);
				setDraftModelSelection(null);
				onSelectChat?.(targetChatId);
			}
			if (trimmed) {
				followTranscriptRef.current = true;
				const pending: PendingPrompt = {
					id: pendingId,
					chatId: targetChatId,
					instanceName: activeAgentTab,
					text: trimmed,
					sentAt: new Date().toISOString(),
					baselineRunIds: runs.map((r) => r.id),
					steered: false,
				};
				setPendingPrompts((prev) => [...prev, pending]);
			}
			const sendRes = await sendUnifiedChatMessage(targetChatId, {
				prompt: trimmed,
				images:
					!isOverride && pendingImages.length > 0
						? pendingImages.map((img) => ({ data: img.data, mimeType: img.mimeType, name: img.name }))
						: undefined,
				files:
					!isOverride && pendingFiles.length > 0
						? pendingFiles.map((f) => ({ kind: f.kind, name: f.name, mimeType: f.mimeType, content: f.content }))
						: undefined,
			});
			if (!isOverride) {
				clearSentComposer();
				setPendingSpaceDocs([]);
			}
			closeSlash();
			if (sendRes.notice) {
				onNotice?.(sendRes.notice);
			}
			if (sendRes.delivery === "steered") {
				setPendingPrompts((prev) => prev.map((p) => (p.id === pendingId ? { ...p, steered: true } : p)));
			} else {
				setIsRunning(true);
			}
		} catch (err: unknown) {
			setPendingPrompts((prev) => prev.filter((p) => p.id !== pendingId));
			const msg = err instanceof Error ? err.message : String(err);
			onError?.(msg);
		} finally {
			setSending(false);
		}
	};

	const handleAbort = async () => {
		if (!canExecute || !mainChatId) return;
		try {
			await abortUnifiedChat(mainChatId);
			onNotice?.("已发送中止信号，将保留已生成文本");
			await reload();
		} catch (err: unknown) {
			onError?.(err instanceof Error ? err.message : String(err));
		}
	};

	const handleStopBackgroundCommand = async (cmdId: string) => {
		if (!projectId || !canExecute) return;
		try {
			await stopProjectBackgroundCommand(projectId, cmdId);
			onNotice?.("已停止后台命令");
			await reload();
		} catch (err: unknown) {
			onError?.(err instanceof Error ? err.message : String(err));
		}
	};

	const handleResumeInterruptedRun = async (runId: string) => {
		if (!projectId || !canExecute) return;
		try {
			const res = await resumeInterruptedProjectRun(projectId, runId);
			onNotice?.(res.notice ?? "已带简报发起中断任务续接");
			setIsRunning(true);
			await reload();
		} catch (err: unknown) {
			onError?.(err instanceof Error ? err.message : String(err));
		}
	};

	const paneOpen = project ? rightPaneOpen : personalSpacesOpen;
	const openRightPane = () => (project ? setRightPaneOpen(true) : setPersonalSpacesOpen(true));

	return (
		<div className="flex-1 min-h-0 flex flex-col bg-stage overflow-hidden">
			<UnifiedProjectHeader
				project={project}
				projectMemberCount={projectMembers.length}
				isLandingNewChat={isLandingNewChat}
				personalChatTitle={personalChat?.title ?? null}
				paneOpen={paneOpen}
				onTogglePane={() => {
					if (project) setRightPaneOpen((open) => !open);
					else setPersonalSpacesOpen((open) => !open);
				}}
				isProjectOwner={isProjectOwner}
				onInvite={() => invite.setOpen(true)}
				loading={loading}
				onReload={() => void reload()}
			/>

			{(project || agentTabs.length > 1) && (
				<UnifiedAgentTabs
					isProject={Boolean(project)}
					agentTabs={agentTabs}
					activeAgentTab={activeAgentTab}
					memberByName={memberByName}
					runs={runs}
					onSelectAgentTab={setActiveAgentTab}
					onCloseAgentTab={handleCloseAgentTab}
				/>
			)}

			{loadError && (
				<div className="px-4 pt-3 shrink-0">
					<Banner tone="danger">加载容器失败：{loadError}</Banner>
				</div>
			)}

			{/* Main content + pure-observation right pane */}
			<div className="flex-1 min-h-0 flex overflow-hidden">
				{/* Left/Center: Run stream + collapsible Agents strip + composer */}
				<div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
					<UnifiedTranscript
						transcriptRef={transcriptRef}
						followTranscriptRef={followTranscriptRef}
						isProject={Boolean(project)}
						activeAgentTab={activeAgentTab}
						activeSubagentMember={activeSubagentMember}
						transcriptItems={transcriptItems}
						knownAgentNames={knownAgentNames}
						spaceDocs={spaceDocs}
						canExecute={canExecute}
						onSelectAgentTab={selectAgentTab}
						onUseSuggestion={(value) => {
							setPromptText(value);
							requestAnimationFrame(() => composerRef.current?.focus());
						}}
						onOpenSpaceDocTab={(doc) => {
							openRightPane();
							handleOpenSpaceDocTab(doc);
						}}
						onOpenSpacePane={() => {
							openRightPane();
							setRightPaneTab("spaces");
						}}
						onResumeInterruptedRun={project ? handleResumeInterruptedRun : undefined}
					/>

					<div className="relative shrink-0">
						{/* DialogBroker approval & clarification cards float over the transcript, docked above the composer */}
						{pendingDialogs.length > 0 && (
							<section
								className="absolute bottom-full inset-x-4 z-20 flex flex-col gap-2 pb-2 max-h-[45vh] overflow-y-auto overscroll-contain pointer-events-none [&>*]:pointer-events-auto"
								aria-label="待处理人工确认与澄清"
							>
								{pendingDialogs.map((dlg) => (
									<DialogApprovalCard
										key={dlg.id}
										dlg={dlg}
										canRespond={canExecute}
										dialogInput={dialogInputs[dlg.id] ?? ""}
										onChangeInput={(val) => setDialogInputs((prev) => ({ ...prev, [dlg.id]: val }))}
										onClearInput={() =>
											setDialogInputs((prev) => {
												const next = { ...prev };
												delete next[dlg.id];
												return next;
											})
										}
									/>
								))}
							</section>
						)}

						{(project || stripAgents.length > 0) && (
							<UnifiedAgentsStrip
								isProject={Boolean(project)}
								agents={stripAgents}
								open={agentsStripOpen}
								onToggle={() => setAgentsStripOpen((v) => !v)}
								onSelectAgentTab={selectAgentTab}
							/>
						)}

						{/* Composer with `/` native Pi command autocomplete, attachments, and workspace anchor */}
						<UnifiedComposerDock
							composerRef={composerRef}
							fileInputRef={fileInputRef}
							canExecute={canExecute}
							lightweightViewOnly={lightweightViewOnly}
							activeAgentTab={activeAgentTab}
							promptText={promptText}
							pendingImages={pendingImages}
							pendingFiles={pendingFiles}
							pendingSpaceDocs={pendingSpaceDocs}
							onRemoveSpaceDoc={(id) => setPendingSpaceDocs((prev) => prev.filter((d) => d.id !== id))}
							slashState={slashState}
							slashIdx={slashIdx}
							slashLoading={slashLoading}
							filteredCommands={filteredCommands}
							boundWorkspaces={boundWorkspaces}
							workspaceChoices={workspaceChoices}
							selectedWorkspaceId={isLandingNewChat ? defaultWorkspaceId : null}
							onChangeWorkspaceId={isLandingNewChat ? onChangeWorkspaceId : undefined}
							isRunning={isRunning}
							sending={sending}
							modelSelection={modelSelection}
							platformDefaultModel={platformDefaultModel}
							onChangeModelSelection={handleChangeModelSelection}
							onChangePromptText={setPromptText}
							onSyncSlashFromCursor={syncSlashFromCursor}
							onSetSlashIdx={setSlashIdx}
							onCloseSlash={closeSlash}
							onInsertSlashCommand={insertSlashCommand}
							onAddAttachments={handleAddComposerAttachments}
							onAddPastedText={handleAddPastedText}
							onRemoveImage={handleRemoveComposerImage}
							onRemoveFile={handleRemoveComposerFile}
							onPreviewImage={setLightboxImage}
							onPreviewFile={openFilePreview}
							onSend={() => handleSend()}
							onAbort={handleAbort}
						/>
					</div>
				</div>

				{/* Right pane: TaskRun Activity + Spaces + Specs + File Tabs (Project mode) or Spaces pane (Personal repo chat) */}
				{((project && rightPaneOpen) || (!project && personalSpacesOpen)) && (
					<UnifiedProjectRightPane
						project={project}
						personalChat={personalChat}
						activeWorkspaceId={
							chats.find((c) => c.chatRole === "main" && c.workspaceId)?.workspaceId ??
							chats.find((c) => c.workspaceId)?.workspaceId ??
							personalChat?.workspaceId ??
							defaultWorkspaceId ??
							null
						}
						rightPaneTab={rightPaneTab}
						onChangeTab={setRightPaneTab}
						boardMembers={boardMembers}
						runs={runs}
						backgroundCommands={backgroundCommands}
						spaceDocs={spaceDocs}
						requestedFileDoc={requestedFileDoc}
						spaceRefreshToken={spaceRefreshToken}
						specRefreshToken={specRefreshToken}
						readOnly={!canExecute}
						onSelectAgentTab={selectAgentTab}
						onOpenSpace={onOpenSpace}
						onAddSpaceDocToChat={
							canExecuteBase
								? (doc) => {
										setPendingSpaceDocs((prev) => addSpaceDocRef(prev, doc));
										if (lightweightViewOnly) setActiveAgentTab("main");
										requestAnimationFrame(() => composerRef.current?.focus());
									}
								: undefined
						}
						onStopCommand={project ? handleStopBackgroundCommand : undefined}
						onResumeInterruptedRun={project ? handleResumeInterruptedRun : undefined}
						onTriggerSpecSetup={
							canExecute
								? () => {
										void handleSend("/skill:pa-setting-up-a-project");
									}
								: undefined
						}
					/>
				)}
			</div>

			<AttachmentPreviewModals
				lightboxImage={lightboxImage}
				onCloseLightbox={() => setLightboxImage(null)}
				previewFile={previewFile}
				onCloseFilePreview={closeFilePreview}
				onExpandPastedFile={(fileId) => {
					handleExpandPastedFile(fileId);
					closeFilePreview();
				}}
				onNotice={(msg) => onNotice?.(msg)}
			/>

			<ProjectInviteModal
				open={invite.open}
				busy={invite.busy}
				userId={invite.userId}
				role={invite.role}
				error={invite.error}
				onChangeUserId={invite.setUserId}
				onChangeRole={invite.setRole}
				onClose={() => invite.setOpen(false)}
				onSubmit={() => void invite.submit()}
			/>
		</div>
	);
}
