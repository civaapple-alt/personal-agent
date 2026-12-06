import {
	type BackgroundCommandDto,
	type ChatDto,
	canProjectMemberExecute,
	isScratchWorkspace,
	type ModelSelection,
	type ProjectDto,
	type ProjectMemberDto,
	type ProjectMemberRole,
	type WorkspaceDto,
} from "@pa/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listSpaceDocuments, resolveChatSpaceId, type SpaceDocumentMetaDto } from "../api/space.ts";
import {
	abortUnifiedChat,
	createChat,
	fetchChatRuns,
	fetchProjectBackgroundCommands,
	fetchProjectBoard,
	fetchProjectDetail,
	fetchProjectRuns,
	inviteProjectMember,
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
import { ProjectInviteModal } from "../components/unified/ProjectInviteModal.tsx";
import { mergeTranscript, type PendingPrompt, visiblePendingPrompts } from "../components/unified/pending-prompts.ts";
import { addSpaceDocRef, composePromptWithSpaceDocs, type SpaceDocRef } from "../components/unified/space-doc-refs.ts";
import { UnifiedComposerDock } from "../components/unified/UnifiedComposerDock.tsx";
import { UnifiedProjectRightPane, type UnifiedRightPaneTab } from "../components/unified/UnifiedProjectRightPane.tsx";
import { UnifiedTaskRunCard, UserPromptBubble } from "../components/unified/UnifiedTaskRunCard.tsx";
import { classifyToolBoundary } from "../components/unified/unified-links.ts";
import { appendRunToolCard, liveRunPlaceholder, markRunStarted } from "../components/unified/unified-task-run-card.ts";
import { useComposerDraft } from "../hooks/useComposerDraft.ts";
import { subscribeUnifiedSseEvents } from "../hooks/useMatterEventSync.ts";
import { usePiSlashCommands } from "../hooks/usePiSlashCommands.ts";
import { Badge, Banner, Button } from "../primitives/index.ts";
import { useSessionStore, useWorkbenchStore } from "../stores/index.ts";
import { cn } from "../utils/cn.ts";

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

	// + Invite modal state
	const [inviteOpen, setInviteOpen] = useState(false);
	const [inviteUserId, setInviteUserId] = useState("");
	const [inviteRole, setInviteRole] = useState<ProjectMemberRole>("member");
	const [inviteBusy, setInviteBusy] = useState(false);
	const [inviteError, setInviteError] = useState<string | null>(null);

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
				setSpaceDocs([]);
				setPendingDialogs(res.pendingDialogs ?? []);
				setRuns(res.runs);
				setIsRunning(res.running);
			}
		} catch (err: unknown) {
			setLoadError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [projectId, unifiedChatId]);

	useEffect(() => {
		setActiveAgentTab("main");
		setRightPaneTab("activity");
		setRequestedFileDoc(null);
		followTranscriptRef.current = true;
		void reload();
	}, [reload]);

	useLayoutEffect(() => {
		const el = transcriptRef.current;
		if (el && followTranscriptRef.current) el.scrollTop = el.scrollHeight;
	}, [runs, pendingPrompts, activeAgentTab]);

	// Consume sidebar subagent click requests targeting this project.
	useEffect(() => {
		if (!projectId || !requestedAgentTab) return;
		if (requestedAgentTab.projectId !== projectId) return;
		setActiveAgentTab(requestedAgentTab.instanceName);
		clearRequestedAgentTab();
	}, [projectId, requestedAgentTab, clearRequestedAgentTab]);

	// Keep project shared space document index fresh for inline Space chips & TaskRun artifact links.
	const sharedSpaceId = project?.sharedSpaceId ?? null;
	const chatWorkspaceId = personalChat?.workspaceId ?? null;
	useEffect(() => {
		if (!sharedSpaceId && !chatWorkspaceId) {
			setSpaceDocs([]);
			return;
		}
		let cancelled = false;
		void resolveChatSpaceId(sharedSpaceId, chatWorkspaceId)
			.then(async (spaceId) => (spaceId ? (await listSpaceDocuments(spaceId)).documents : []))
			.then((documents) => {
				if (!cancelled) setSpaceDocs(documents);
			})
			.catch(() => {
				// Best-effort index refresh; Spaces pane reports load errors directly.
			});
		return () => {
			cancelled = true;
		};
	}, [sharedSpaceId, chatWorkspaceId, spaceRefreshToken]);

	// Subscribe directly to `/api/events` unified SSE stream (no 1.2s polling; refreshes snapshot on reconnect).
	useEffect(() => {
		const matchesContainer = (evtProjectId: string | null | undefined, evtChatId: string | null | undefined) => {
			if (projectId && evtProjectId === projectId) return true;
			if (mainChatId && evtChatId === mainChatId) return true;
			return false;
		};
		return subscribeUnifiedSseEvents({
			onReconnected: () => {
				void reload();
				setSpaceRefreshToken((n) => n + 1);
				setSpecRefreshToken((n) => n + 1);
			},
			onUnifiedChatStarted: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setIsRunning(true);
				setRuns((prev) => markRunStarted(prev, ev));
			},
			onUnifiedChatDelta: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setIsRunning(true);
				setRuns((prev) => {
					const idx = prev.findIndex((r) => r.id === ev.runId);
					if (idx < 0) return [...prev, liveRunPlaceholder({ ...ev, outputText: ev.delta })];
					const next = [...prev];
					const target = next[idx]!;
					next[idx] = { ...target, status: "running", outputText: `${target.outputText}${ev.delta}` };
					return next;
				});
			},
			onUnifiedChatToolCard: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setRuns((prev) => appendRunToolCard(prev, ev.runId, ev.card));
			},
			onUnifiedBoardUpdated: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				void reload();
			},
			onUnifiedChatSettled: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setIsRunning(false);
				if (ev.errorMessage) {
					onError?.(ev.errorMessage);
				}
				setSpecRefreshToken((n) => n + 1);
				void reload();
			},
			onDialogRequested: (ev) => {
				const dlg = ev.dialog as PendingDialogDto | undefined;
				if (!mainChatId || !dlg || dlg.matterId !== mainChatId) return;
				setPendingDialogs((prev) => (prev.some((d) => d.id === dlg.id) ? prev : [...prev, dlg]));
			},
			onDialogResolved: (ev) => {
				if (!mainChatId || ev.matterId !== mainChatId) return;
				setPendingDialogs((prev) => prev.filter((d) => d.id !== ev.dialogId));
			},
			onSpaceUpdated: () => {
				setSpaceRefreshToken((n) => n + 1);
			},
		});
	}, [projectId, mainChatId, reload, onError]);

	const agentTabs = useMemo(() => {
		const names = new Set<string>(["main"]);
		for (const member of boardMembers) names.add(member.instanceName);
		for (const run of runs) names.add(run.instanceName);
		return [...names];
	}, [boardMembers, runs]);

	const knownAgentNames = useMemo(() => new Set(agentTabs), [agentTabs]);
	const memberByName = useMemo(
		() => new Map(boardMembers.map((member) => [member.instanceName, member])),
		[boardMembers],
	);
	const activeSubagentMember = activeAgentTab !== "main" ? (memberByName.get(activeAgentTab) ?? null) : null;

	const boundWorkspaces = useMemo(() => {
		const allWs = bootstrap?.workspaces ?? [];
		const wsById = new Map(allWs.map((ws) => [ws.id, ws]));
		const seen = new Set<string>();
		const list: typeof allWs = [];
		const pushWs = (wsId: string | null | undefined) => {
			if (!wsId || seen.has(wsId)) return;
			const found = wsById.get(wsId);
			if (found) {
				seen.add(wsId);
				list.push(found);
			}
		};
		if (project) {
			const activeChat =
				activeAgentTab !== "main"
					? chats.find((c) => c.chatRole === "subagent" && c.instanceName === activeAgentTab)
					: chats.find((c) => c.chatRole === "main");
			pushWs(activeChat?.workspaceId);
			for (const ch of chats) pushWs(ch.workspaceId);
			for (const wsId of project.workspaceIds) pushWs(wsId);
		} else {
			pushWs(personalChat?.workspaceId ?? defaultWorkspaceId);
		}
		return list;
	}, [bootstrap?.workspaces, project, activeAgentTab, chats, personalChat?.workspaceId, defaultWorkspaceId]);

	/** Landing New Chat draft: no Project and no persisted personal chat yet. */
	const isLandingNewChat = !projectId && !unifiedChatId && !personalChat;

	const workspaceChoices = useMemo(() => {
		if (!isLandingNewChat) return undefined;
		const all = [...(bootstrap?.workspaces ?? [])];
		all.sort((a, b) => {
			const aScratch = isScratchWorkspace(a) ? 0 : 1;
			const bScratch = isScratchWorkspace(b) ? 0 : 1;
			if (aScratch !== bScratch) return aScratch - bScratch;
			return a.name.localeCompare(b.name);
		});
		return all as WorkspaceDto[];
	}, [bootstrap?.workspaces, isLandingNewChat]);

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
		() => mergeTranscript(filteredRuns, visiblePendingPrompts(pendingPrompts, activeTargetChatId, filteredRuns)),
		[filteredRuns, pendingPrompts, activeTargetChatId],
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

	const handleInvite = async () => {
		if (!projectId || !inviteUserId.trim() || inviteBusy) return;
		setInviteBusy(true);
		setInviteError(null);
		try {
			const res = await inviteProjectMember(projectId, inviteUserId.trim(), inviteRole);
			setProjectMembers((prev) => {
				const filtered = prev.filter((m) => m.userId !== res.member.userId);
				return [...filtered, res.member];
			});
			setInviteUserId("");
			setInviteOpen(false);
			onNotice?.(`已邀请 ${res.member.userId}（${res.member.role}）加入 Project`);
		} catch (err: unknown) {
			setInviteError(err instanceof Error ? err.message : String(err));
		} finally {
			setInviteBusy(false);
		}
	};

	const paneOpen = project ? rightPaneOpen : personalSpacesOpen;
	const openRightPane = () => (project ? setRightPaneOpen(true) : setPersonalSpacesOpen(true));
	const paneToggleLabel = paneOpen ? "收起右侧栏" : "展开右侧栏";

	return (
		<div className="flex-1 min-h-0 flex flex-col bg-stage overflow-hidden">
			{/* Top header */}
			<header className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-3 shrink-0">
				<div className="min-w-0 flex items-center gap-2">
					<h1 className="m-0 text-base font-semibold text-ink truncate">
						{project ? project.name : isLandingNewChat ? "新对话" : personalChat?.title || "轻量仓库对话"}
					</h1>
					<Badge tone={project ? "accent" : "neutral"} size="xs">
						{project ? "Project" : isLandingNewChat ? "Main Agent" : "Repository Chat"}
					</Badge>
					{project && <span className="text-xs text-ink-muted">{projectMembers.length} 位协作者</span>}
				</div>
				<div className="flex items-center gap-2 shrink-0">
					{!isLandingNewChat && (
						<Button
							size="xs"
							variant="secondary"
							aria-label={paneToggleLabel}
							title={paneToggleLabel}
							onClick={() => {
								if (project) setRightPaneOpen((open) => !open);
								else setPersonalSpacesOpen((open) => !open);
							}}
						>
							<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
								<path
									d={
										paneOpen
											? "M9.5 4.5L6 8l3.5 3.5M6.5 4.5L3 8l3.5 3.5"
											: "M6.5 4.5L10 8l-3.5 3.5M9.5 4.5L13 8l-3.5 3.5"
									}
									stroke="currentColor"
									strokeWidth="1.6"
									strokeLinecap="round"
									strokeLinejoin="round"
								/>
							</svg>
							<span>{paneToggleLabel}</span>
						</Button>
					)}
					{isProjectOwner && (
						<Button size="xs" variant="primary" onClick={() => setInviteOpen(true)}>
							+ Invite
						</Button>
					)}
					{!isLandingNewChat && (
						<Button size="xs" variant="secondary" disabled={loading} onClick={() => void reload()}>
							{loading ? "刷新中…" : "刷新"}
						</Button>
					)}
				</div>
			</header>

			{/* Agent tabs: Project (collaborative) or personal/repo lightweight specialists (view-only) */}
			{(project || agentTabs.length > 1) && (
				<div
					role="tablist"
					aria-label={project ? "Project Agent 视图" : "轻量子代理视图"}
					className="px-4 py-1.5 border-b border-line bg-surface flex items-center gap-1.5 overflow-x-auto shrink-0"
				>
					{agentTabs.map((name) => {
						const active = activeAgentTab === name;
						const label = name === "main" ? "Main" : `@${name}`;
						const member = name !== "main" ? memberByName.get(name) : undefined;
						const boundary = member ? classifyToolBoundary(member.tools) : null;
						const runHint = !member && name !== "main" ? runs.find((r) => r.instanceName === name) : undefined;
						return (
							<button
								key={name}
								type="button"
								role="tab"
								aria-selected={active}
								title={
									boundary
										? `${member?.profileName ?? name} · ${boundary.label} (${boundary.summary})`
										: runHint
											? `${label} · 轻量只读`
											: label
								}
								className={cn(
									"border rounded-md px-2.5 py-1 text-xs cursor-pointer transition-colors shrink-0 inline-flex items-center gap-1.5",
									active
										? "bg-stage border-accent-border text-ink font-semibold shadow-sm"
										: "border-transparent bg-transparent text-ink-secondary hover:bg-hover hover:text-ink",
								)}
								onClick={() => setActiveAgentTab(name)}
							>
								<span>{label}</span>
								{boundary && (
									<Badge size="xs" tone={boundary.writable ? "accent" : "info"}>
										{boundary.label}
									</Badge>
								)}
								{!project && name !== "main" && (
									<Badge size="xs" tone="neutral">
										只读
									</Badge>
								)}
							</button>
						);
					})}
				</div>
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
					<div
						ref={transcriptRef}
						onScroll={(e) => {
							const el = e.currentTarget;
							followTranscriptRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
						}}
						className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3"
					>
						{activeAgentTab !== "main" && (
							<Banner tone="info">
								<div className="flex items-center justify-between gap-2 flex-wrap">
									{project ? (
										<span>
											当前与子 Agent <strong>@{activeAgentTab}</strong>{" "}
											直连：运行中发送将自动纠偏（steer）并合并回流{" "}
											<button
												type="button"
												className="border-0 bg-transparent p-0 underline text-accent cursor-pointer"
												onClick={() => setActiveAgentTab("main")}
											>
												Main
											</button>
											；空闲时为直接追问（不回传 Main）。
										</span>
									) : (
										<span>
											轻量子代理 <strong>@{activeAgentTab}</strong> 只读查看（不支持后续消息）。回{" "}
											<button
												type="button"
												className="border-0 bg-transparent p-0 underline text-accent cursor-pointer"
												onClick={() => setActiveAgentTab("main")}
											>
												Main
											</button>{" "}
											继续派工或收口。
										</span>
									)}
									{activeSubagentMember && (
										<span className="text-micro font-mono text-ink-secondary">
											{activeSubagentMember.profileName} ·{" "}
											{classifyToolBoundary(activeSubagentMember.tools).label}（
											{classifyToolBoundary(activeSubagentMember.tools).summary}）
										</span>
									)}
								</div>
							</Banner>
						)}

						{transcriptItems.length === 0 ? (
							<div className="py-10 text-center text-xs text-ink-muted">
								{activeAgentTab === "main"
									? "暂无运行记录。在下方输入指令（或输入 / 调用 Pi 原生 Skill 与命令）。"
									: `@${activeAgentTab} 暂无 TaskRun 记录。`}
							</div>
						) : (
							transcriptItems.map((item) =>
								item.kind === "prompt" ? (
									<div key={item.prompt.id} className="w-full max-w-3xl mx-auto">
										<UserPromptBubble
											text={item.prompt.text}
											note={item.prompt.steered ? "已投递纠偏" : undefined}
										/>
									</div>
								) : (
									<UnifiedTaskRunCard
										key={item.run.id}
										run={item.run}
										knownAgentNames={knownAgentNames}
										spaceDocs={spaceDocs}
										canExecute={canExecute}
										onSelectAgentTab={setActiveAgentTab}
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
								),
							)
						)}
					</div>

					{/* Collapsible Agents active strip above composer (Project mode) */}
					{project && (
						<section
							aria-label="活跃 Agents 状态条"
							className="mx-4 mb-2 rounded-lg border border-line bg-surface px-3 py-1.5 flex flex-col gap-1.5 shrink-0"
						>
							<button
								type="button"
								className="w-full border-0 bg-transparent p-0 flex items-center justify-between text-xs text-ink-secondary hover:text-ink cursor-pointer"
								aria-expanded={agentsStripOpen}
								onClick={() => setAgentsStripOpen((v) => !v)}
							>
								<span className="inline-flex items-center gap-1.5 font-medium">
									<span aria-hidden="true">{agentsStripOpen ? "▾" : "▸"}</span>
									<span>Agents</span>
									<Badge size="xs" tone="neutral">
										{boardMembers.length}
									</Badge>
								</span>
								<span className="text-micro text-ink-muted">点击切换子 Tab 直连或纠偏</span>
							</button>
							{agentsStripOpen && (
								<div className="flex items-center gap-1.5 flex-wrap pt-0.5">
									{boardMembers.length === 0 ? (
										<span className="text-micro text-ink-muted">
											尚未拉起子 Agent（由 Main Agent 按需调用 invoke_subagent）
										</span>
									) : (
										boardMembers.map((member) => {
											const boundary = classifyToolBoundary(member.tools);
											return (
												<button
													key={member.instanceName}
													type="button"
													title={`${member.profileName} · ${boundary.label} (${boundary.summary})`}
													className="border border-line rounded-pill bg-stage px-2.5 py-0.5 text-micro text-ink hover:border-accent-border cursor-pointer inline-flex items-center gap-1"
													onClick={() => setActiveAgentTab(member.instanceName)}
												>
													<strong>@{member.instanceName}</strong>
													<span className="text-ink-muted">{member.profileName}</span>
													<Badge size="xs" tone={boundary.writable ? "accent" : "info"}>
														{boundary.label}
													</Badge>
												</button>
											);
										})
									)}
								</div>
							)}
						</section>
					)}

					<div className="relative shrink-0">
						{/* DialogBroker approval & clarification cards float over the transcript, docked above the composer */}
						{pendingDialogs.length > 0 && (
							<section
								className="absolute bottom-full inset-x-4 z-20 flex flex-col gap-2 max-h-[45vh] overflow-y-auto overscroll-contain"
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
						onSelectAgentTab={setActiveAgentTab}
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
				open={inviteOpen}
				busy={inviteBusy}
				userId={inviteUserId}
				role={inviteRole}
				error={inviteError}
				onChangeUserId={setInviteUserId}
				onChangeRole={setInviteRole}
				onClose={() => setInviteOpen(false)}
				onSubmit={() => void handleInvite()}
			/>
		</div>
	);
}
