import {
	type ChatDto,
	canProjectMemberExecute,
	type ProjectDto,
	type ProjectMemberDto,
	type ProjectMemberRole,
} from "@pa/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	abortUnifiedChat,
	createChat,
	fetchChatRuns,
	fetchProjectBoard,
	fetchProjectDetail,
	fetchProjectRuns,
	inviteProjectMember,
	type PiNativeCommandDto,
	sendUnifiedChatMessage,
	type UnifiedBoardMemberDto,
	type UnifiedBoardPostDto,
	type UnifiedTaskRunDto,
} from "../api/unified.ts";
import type { PendingDialogDto } from "../api.ts";
import { AttachmentPreviewModals, useAttachmentPreview } from "../components/chat/AttachmentPreviewModals.tsx";
import { DialogApprovalCard } from "../components/chat/DialogApprovalCard.tsx";
import { UnifiedProjectRightPane, type UnifiedRightPaneTab } from "../components/unified/UnifiedProjectRightPane.tsx";
import { useComposerDraft } from "../hooks/useComposerDraft.ts";
import { subscribeUnifiedSseEvents } from "../hooks/useMatterEventSync.ts";
import { usePiSlashCommands } from "../hooks/usePiSlashCommands.ts";
import { shouldFoldPastedText } from "../imageAttachments.ts";
import { Badge, Banner, Button, FieldGroup, Input, ModalDialog, Select } from "../primitives/index.ts";
import { cn } from "../utils/cn.ts";

interface UnifiedProjectViewProps {
	projectId: string | null;
	unifiedChatId: string | null;
	defaultWorkspaceId?: string | null;
	onSelectChat?: (chatId: string) => void;
	onSelectProject?: (projectId: string) => void;
	onOpenSpace: (spaceId?: string) => void;
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
}

/**
 * 0.10.0 unified container stage (P-1004-F2 / P-1005 S2–S3):
 * - Default landing (`#/` / `+ New Chat`): quick-start single-track unified composer that creates a lightweight chat on send.
 * - Project mode: top `Main` + named sub-agent multi-Tab observation, top-right `+ Invite` modal,
 *   collapsible `Agents` active strip, `/` Pi native command autocomplete, and pure-observation activity + Git Spaces pane.
 * - Personal single-repo Chat mode: lightweight single-Main conversation without Board/Invite chrome.
 */
export function UnifiedProjectView({
	projectId,
	unifiedChatId,
	defaultWorkspaceId = null,
	onSelectChat,
	onOpenSpace,
	onNotice,
	onError,
}: UnifiedProjectViewProps) {
	const [project, setProject] = useState<ProjectDto | null>(null);
	const [projectMembers, setProjectMembers] = useState<ProjectMemberDto[]>([]);
	const [myProjectRole, setMyProjectRole] = useState<ProjectMemberRole | null>(null);
	const [chats, setChats] = useState<ChatDto[]>([]);
	const [personalChat, setPersonalChat] = useState<ChatDto | null>(null);
	const [boardMembers, setBoardMembers] = useState<UnifiedBoardMemberDto[]>([]);
	const [boardPosts, setBoardPosts] = useState<UnifiedBoardPostDto[]>([]);
	const [runs, setRuns] = useState<UnifiedTaskRunDto[]>([]);
	const [reviewEvidence, setReviewEvidence] = useState<
		Array<{
			id: string;
			taskRunId: string;
			reviewerInstanceName: string;
			independenceStatus: "confirmed" | "unconfirmed";
			freshnessStatus: "fresh" | "stale";
			nonSandboxNotice: string;
			createdAt: string;
		}>
	>([]);
	const [activeAgentTab, setActiveAgentTab] = useState<string>("main");
	const [agentsStripOpen, setAgentsStripOpen] = useState(false);
	const [rightPaneTab, setRightPaneTab] = useState<UnifiedRightPaneTab>("activity");
	const [personalSpacesOpen, setPersonalSpacesOpen] = useState(false);
	const [spaceRefreshToken, setSpaceRefreshToken] = useState(0);
	const [specRefreshToken, setSpecRefreshToken] = useState(0);
	const [pendingDialogs, setPendingDialogs] = useState<PendingDialogDto[]>([]);
	const [dialogInputs, setDialogInputs] = useState<Record<string, string>>({});
	const [sending, setSending] = useState(false);
	const [isRunning, setIsRunning] = useState(false);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const { lightboxImage, setLightboxImage, previewFile, openFilePreview, closeFilePreview } = useAttachmentPreview();

	// + Invite modal state
	const [inviteOpen, setInviteOpen] = useState(false);
	const [inviteUserId, setInviteUserId] = useState("");
	const [inviteRole, setInviteRole] = useState<ProjectMemberRole>("member");
	const [inviteBusy, setInviteBusy] = useState(false);
	const [inviteError, setInviteError] = useState<string | null>(null);

	const composerRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const draftKey = `unified:${projectId ?? unifiedChatId ?? "none"}`;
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
	} = usePiSlashCommands();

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
			setBoardPosts([]);
			setReviewEvidence([]);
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
				const [detail, board, runsRes] = await Promise.all([
					fetchProjectDetail(projectId),
					fetchProjectBoard(projectId),
					fetchProjectRuns(projectId),
				]);
				setProject(detail.project);
				setProjectMembers(detail.members);
				setMyProjectRole(detail.myRole ?? null);
				setChats(detail.chats);
				setPersonalChat(null);
				setBoardMembers(board.boardMembers);
				setBoardPosts(board.posts);
				setReviewEvidence(board.reviewEvidence);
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
				setBoardPosts([]);
				setReviewEvidence([]);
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
		void reload();
	}, [reload]);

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
				setRuns((prev) => {
					if (prev.some((r) => r.id === ev.runId)) {
						return prev.map((r) => (r.id === ev.runId ? { ...r, status: "running" } : r));
					}
					const now = new Date().toISOString();
					return [
						...prev,
						{
							id: ev.runId,
							chatId: ev.chatId,
							projectId: ev.projectId,
							parentRunId: null,
							instanceName: ev.instanceName,
							profileId: null,
							tools: [],
							status: "running",
							initiatorUserId: "",
							triggerPostNo: null,
							requestedModel: null,
							actualModel: null,
							piSessionFile: null,
							errorMessage: null,
							startedAt: now,
							endedAt: null,
							createdAt: now,
							updatedAt: now,
							outputText: "",
						},
					];
				});
			},
			onUnifiedChatDelta: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setIsRunning(true);
				setRuns((prev) => {
					const idx = prev.findIndex((r) => r.id === ev.runId);
					if (idx < 0) {
						const now = new Date().toISOString();
						return [
							...prev,
							{
								id: ev.runId,
								chatId: ev.chatId,
								projectId: ev.projectId,
								parentRunId: null,
								instanceName: ev.instanceName,
								profileId: null,
								tools: [],
								status: "running",
								initiatorUserId: "",
								triggerPostNo: null,
								requestedModel: null,
								actualModel: null,
								piSessionFile: null,
								errorMessage: null,
								startedAt: now,
								endedAt: null,
								createdAt: now,
								updatedAt: now,
								outputText: ev.delta,
							},
						];
					}
					const next = [...prev];
					const target = next[idx]!;
					next[idx] = { ...target, status: "running", outputText: `${target.outputText}${ev.delta}` };
					return next;
				});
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

	const filteredRuns = useMemo(
		() => runs.filter((run) => run.instanceName === activeAgentTab),
		[runs, activeAgentTab],
	);

	const reviewByRunId = useMemo(() => new Map(reviewEvidence.map((ev) => [ev.taskRunId, ev])), [reviewEvidence]);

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

	const canExecute = !project || (myProjectRole ? canProjectMemberExecute(myProjectRole) : true);
	const isProjectOwner = Boolean(project) && myProjectRole === "owner";

	const handleSend = async (overridePrompt?: string) => {
		if (!canExecute) return;
		const isOverride = typeof overridePrompt === "string";
		const trimmed = (isOverride ? overridePrompt : promptText).trim();
		const hasAttachments = !isOverride && (pendingImages.length > 0 || pendingFiles.length > 0);
		if ((!trimmed && !hasAttachments) || sending) return;
		setSending(true);
		try {
			let targetChatId = mainChatId;
			if (!targetChatId) {
				const created = await createChat({
					workspaceId: defaultWorkspaceId,
					title: trimmed ? trimmed.slice(0, 48) : "新对话",
				});
				targetChatId = created.chat.id;
				onSelectChat?.(targetChatId);
			}
			await sendUnifiedChatMessage(targetChatId, {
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
			if (!isOverride) clearSentComposer();
			closeSlash();
			setIsRunning(true);
		} catch (err: unknown) {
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

	const isLandingNewChat = !projectId && !unifiedChatId;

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
					{!isLandingNewChat &&
						(project ? (
							<Button
								size="xs"
								variant={rightPaneTab === "spaces" ? "primary" : "secondary"}
								onClick={() => setRightPaneTab((t) => (t === "spaces" ? "activity" : "spaces"))}
							>
								Spaces 资料空间
							</Button>
						) : (
							<Button
								size="xs"
								variant={personalSpacesOpen ? "primary" : "secondary"}
								onClick={() => setPersonalSpacesOpen((v) => !v)}
							>
								Spaces 资料空间
							</Button>
						))}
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

			{/* Top Main + named subagent multi-Tab bar (Project mode) */}
			{project && (
				<div
					role="tablist"
					aria-label="Project Agent 视图"
					className="px-4 py-1.5 border-b border-line bg-surface flex items-center gap-1.5 overflow-x-auto shrink-0"
				>
					{agentTabs.map((name) => {
						const active = activeAgentTab === name;
						const label = name === "main" ? "Main" : `@${name}`;
						return (
							<button
								key={name}
								type="button"
								role="tab"
								aria-selected={active}
								className={cn(
									"border rounded-md px-2.5 py-1 text-xs cursor-pointer transition-colors shrink-0",
									active
										? "bg-stage border-accent-border text-ink font-semibold shadow-sm"
										: "border-transparent bg-transparent text-ink-secondary hover:bg-hover hover:text-ink",
								)}
								onClick={() => setActiveAgentTab(name)}
							>
								{label}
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
					<div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3">
						{activeAgentTab !== "main" && (
							<Banner tone="info">
								当前正在纯观察子 Agent <strong>@{activeAgentTab}</strong> 的执行记录；对用户沟通统一归口于{" "}
								<button
									type="button"
									className="border-0 bg-transparent p-0 underline text-accent cursor-pointer"
									onClick={() => setActiveAgentTab("main")}
								>
									Main
								</button>
								。
							</Banner>
						)}

						{filteredRuns.length === 0 ? (
							<div className="py-10 text-center text-xs text-ink-muted">
								{activeAgentTab === "main"
									? "暂无运行记录。在下方输入指令（或输入 / 调用 Pi 原生 Skill 与命令）。"
									: `@${activeAgentTab} 暂无 TaskRun 记录。`}
							</div>
						) : (
							filteredRuns.map((run) => {
								const review = reviewByRunId.get(run.id);
								return (
									<article
										key={run.id}
										className="rounded-lg border border-line bg-surface p-3.5 flex flex-col gap-2"
									>
										<div className="flex items-center justify-between gap-2 flex-wrap">
											<div className="flex items-center gap-1.5">
												<strong className="text-xs text-ink">
													{run.instanceName === "main" ? "Main Agent" : `@${run.instanceName}`}
												</strong>
												<Badge
													size="xs"
													tone={
														run.status === "completed"
															? "success"
															: run.status === "failed"
																? "danger"
																: run.status === "running"
																	? "accent"
																	: "neutral"
													}
												>
													{run.status}
												</Badge>
												{run.actualModel && (
													<Badge size="xs" tone="neutral">
														{run.actualModel.provider}/{run.actualModel.model}
														{run.actualModel.thinkingLevel ? ` (${run.actualModel.thinkingLevel})` : ""}
													</Badge>
												)}
											</div>
											<div className="flex items-center gap-1.5">
												{project?.sharedSpaceId && (
													<button
														type="button"
														className="border border-line rounded-sm bg-stage px-1.5 py-0.5 text-micro text-accent hover:bg-accent-soft cursor-pointer"
														onClick={() => onOpenSpace(project.sharedSpaceId ?? undefined)}
													>
														Spaces
													</button>
												)}
												{run.instanceName !== "main" && (
													<button
														type="button"
														className="border border-line rounded-sm bg-stage px-1.5 py-0.5 text-micro text-ink-secondary hover:text-ink cursor-pointer"
														onClick={() => setActiveAgentTab(run.instanceName)}
													>
														@{run.instanceName}
													</button>
												)}
											</div>
										</div>
										{review && (
											<div className="text-micro text-ink-secondary bg-subtle rounded-sm px-2 py-1 flex items-center gap-2 flex-wrap">
												<span>独立审验：{review.independenceStatus}</span>
												<span>新鲜度：{review.freshnessStatus}</span>
												<span className="text-ink-muted">{review.nonSandboxNotice}</span>
											</div>
										)}
										{run.errorMessage && <p className="m-0 text-xs text-danger-text">{run.errorMessage}</p>}
										<pre className="m-0 whitespace-pre-wrap break-words font-sans text-sm text-ink leading-relaxed">
											{run.outputText || (run.status === "running" ? "正在执行中…" : "（无正文输出）")}
										</pre>
									</article>
								);
							})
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
								<span className="text-micro text-ink-muted">纯观察 · 点击跳转 Tab</span>
							</button>
							{agentsStripOpen && (
								<div className="flex items-center gap-1.5 flex-wrap pt-0.5">
									{boardMembers.length === 0 ? (
										<span className="text-micro text-ink-muted">
											尚未拉起子 Agent（由 Main Agent 按需调用 board_add）
										</span>
									) : (
										boardMembers.map((member) => (
											<button
												key={member.instanceName}
												type="button"
												className="border border-line rounded-pill bg-stage px-2.5 py-0.5 text-micro text-ink hover:border-accent-border cursor-pointer inline-flex items-center gap-1"
												onClick={() => setActiveAgentTab(member.instanceName)}
											>
												<strong>@{member.instanceName}</strong>
												<span className="text-ink-muted">{member.profileName}</span>
											</button>
										))
									)}
								</div>
							)}
						</section>
					)}

					{/* DialogBroker approval & clarification cards */}
					{pendingDialogs.length > 0 && (
						<section className="px-4 pb-2 flex flex-col gap-2 shrink-0" aria-label="待处理人工确认与澄清">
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

					{/* Composer with `/` native Pi command autocomplete & image/file attachments */}
					<div className="px-4 pb-3 pt-1 shrink-0">
						<section
							aria-label="统一对话输入区"
							className="relative rounded-xl border border-line bg-stage p-3 flex flex-col gap-2 shadow-sm"
							onDragOver={(e) => {
								if (canExecute && e.dataTransfer.types.includes("Files")) e.preventDefault();
							}}
							onDrop={(e) => {
								if (canExecute && e.dataTransfer.files?.length) {
									e.preventDefault();
									void handleAddComposerAttachments(e.dataTransfer.files);
								}
							}}
						>
							{!canExecute && (
								<output className="block m-0 text-xs text-ink-muted">
									当前为只读观察者（viewer），仅可浏览对话、资料空间与 Specs，无法发送指令或审批操作。
								</output>
							)}
							<input
								ref={fileInputRef}
								type="file"
								multiple
								aria-label="上传图片或文本附件"
								className="hidden"
								accept="image/*,.txt,.md,.json,.ts,.tsx,.js,.jsx,.mjs,.cjs,.css,.html,.xml,.yaml,.yml,.toml,.py,.go,.rs,.java,.sql,.sh,.csv,.log"
								onChange={(e) => {
									if (e.target.files?.length) {
										void handleAddComposerAttachments(e.target.files);
									}
									e.target.value = "";
								}}
							/>
							{(pendingImages.length > 0 || pendingFiles.length > 0) && (
								<section className="flex items-center gap-1.5 flex-wrap" aria-label="待发送附件">
									{pendingImages.map((img) => (
										<div
											key={img.id}
											className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface pl-1 pr-1.5 py-0.5 text-micro text-ink"
										>
											<button
												type="button"
												className="border-0 bg-transparent p-0 inline-flex items-center gap-1 cursor-pointer text-ink"
												onClick={() => setLightboxImage({ src: img.previewUrl, alt: img.name })}
											>
												<img
													src={img.previewUrl}
													alt={img.name}
													className="w-5 h-5 rounded-sm object-cover shrink-0"
												/>
												<span className="max-w-[120px] truncate">{img.name}</span>
											</button>
											<button
												type="button"
												aria-label={`移除图片 ${img.name}`}
												className="border-0 bg-transparent p-0 text-ink-muted hover:text-danger-text cursor-pointer"
												onClick={() => handleRemoveComposerImage(img.id)}
											>
												×
											</button>
										</div>
									))}
									{pendingFiles.map((file) => (
										<div
											key={file.id}
											className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-0.5 text-micro text-ink"
										>
											<button
												type="button"
												className="border-0 bg-transparent p-0 inline-flex items-center gap-1 cursor-pointer text-ink"
												onClick={() =>
													openFilePreview({
														id: file.id,
														kind: file.kind,
														name: file.name,
														content: file.content,
														sizeBytes: file.sizeBytes,
														lineCount: file.lineCount,
														charCount: file.charCount,
													})
												}
											>
												<span className="max-w-[140px] truncate font-mono">{file.name}</span>
												<span className="text-ink-muted">({file.lineCount} 行)</span>
											</button>
											<button
												type="button"
												aria-label={`移除文件 ${file.name}`}
												className="border-0 bg-transparent p-0 text-ink-muted hover:text-danger-text cursor-pointer"
												onClick={() => handleRemoveComposerFile(file.id)}
											>
												×
											</button>
										</div>
									))}
								</section>
							)}
							{slashState && (
								<div
									role="listbox"
									aria-label="Pi 原生命令"
									className="absolute left-0 right-0 bottom-[calc(100%+6px)] z-30 max-h-[220px] overflow-y-auto p-1.5 border border-line rounded-lg bg-stage shadow-lg flex flex-col gap-0.5"
								>
									{slashLoading && filteredCommands.length === 0 ? (
										<div className="px-2.5 py-1.5 text-xs text-ink-muted">正在加载 Pi 命令…</div>
									) : filteredCommands.length === 0 ? (
										<div className="px-2.5 py-1.5 text-xs text-ink-muted">无匹配的 Pi 命令</div>
									) : (
										filteredCommands.map((cmd, idx) => (
											<button
												key={`${cmd.source}:${cmd.name}`}
												type="button"
												role="option"
												aria-selected={idx === slashIdx}
												className={cn(
													"flex items-center justify-between gap-2 w-full border-0 rounded-sm px-2.5 py-1.5 text-xs text-left cursor-pointer",
													idx === slashIdx
														? "bg-info-bg text-info-text"
														: "bg-transparent text-ink hover:bg-hover",
												)}
												onMouseDown={(e) => e.preventDefault()}
												onClick={() => insertSlashCommand(cmd)}
											>
												<span className="truncate flex items-center gap-2">
													<strong className="font-mono">/{cmd.name}</strong>
													{cmd.description && (
														<span className="text-micro text-ink-muted truncate">{cmd.description}</span>
													)}
												</span>
												<span className="text-micro text-ink-muted shrink-0">{cmd.source}</span>
											</button>
										))
									)}
								</div>
							)}
							<textarea
								ref={composerRef}
								rows={2}
								disabled={!canExecute}
								aria-label="统一对话输入框"
								placeholder={
									!canExecute
										? "只读观察者（viewer）无法发送消息…"
										: activeAgentTab === "main"
											? "向 Main Agent 下达任务，或输入 / 调用 Pi 原生 Skill 与命令…"
											: "消息将发送给 Main Agent（子 Agent 视图仅支持观察）…"
								}
								className="w-full resize-none border-0 outline-none bg-transparent text-sm text-ink placeholder:text-ink-muted"
								value={promptText}
								onChange={(e) => {
									setPromptText(e.target.value);
									syncSlashFromCursor(e.target.value, e.currentTarget.selectionStart);
								}}
								onPaste={(e) => {
									const files = Array.from(e.clipboardData.files ?? []);
									if (files.length > 0) {
										e.preventDefault();
										void handleAddComposerAttachments(files);
										return;
									}
									const text = e.clipboardData.getData("text/plain");
									if (text && shouldFoldPastedText(text)) {
										e.preventDefault();
										handleAddPastedText(text);
									}
								}}
								onKeyDown={(e) => {
									if (e.nativeEvent.isComposing) return;
									if (slashState && e.key === "Escape") {
										e.preventDefault();
										closeSlash();
										return;
									}
									if (slashState && filteredCommands.length > 0) {
										if (e.key === "ArrowDown") {
											e.preventDefault();
											setSlashIdx((i) => (i + 1) % filteredCommands.length);
											return;
										}
										if (e.key === "ArrowUp") {
											e.preventDefault();
											setSlashIdx((i) => (i - 1 + filteredCommands.length) % filteredCommands.length);
											return;
										}
										if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
											e.preventDefault();
											const picked = filteredCommands[slashIdx] ?? filteredCommands[0];
											if (picked) insertSlashCommand(picked);
											return;
										}
									}
									if (e.key === "Enter" && !e.shiftKey) {
										e.preventDefault();
										void handleSend();
									}
								}}
							/>
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<Button
										size="xs"
										variant="secondary"
										disabled={!canExecute}
										title="上传图片或文本/代码文件"
										onClick={() => fileInputRef.current?.click()}
									>
										+ 附件
									</Button>
									<span className="text-micro text-ink-muted">支持图片/文件/长粘贴折叠 · 输入 / 呼出命令</span>
								</div>
								<div className="flex items-center gap-1.5">
									{isRunning && (
										<Button
											size="xs"
											variant="secondary"
											disabled={!canExecute}
											onClick={() => void handleAbort()}
										>
											中止
										</Button>
									)}
									<Button
										size="xs"
										variant="primary"
										disabled={
											!canExecute ||
											sending ||
											(!promptText.trim() && pendingImages.length === 0 && pendingFiles.length === 0)
										}
										onClick={() => void handleSend()}
									>
										{sending ? "发送中…" : "发送"}
									</Button>
								</div>
							</div>
						</section>
					</div>
				</div>

				{/* Right pane: Pure-observation Board Activity + Git Spaces (Project mode) or Spaces pane (Personal repo chat) */}
				{(project || personalSpacesOpen) && (
					<UnifiedProjectRightPane
						project={project}
						personalChat={personalChat}
						activeWorkspaceId={
							chats.find((c) => c.chatRole === "main" && c.workspaceId)?.workspaceId ??
							chats.find((c) => c.workspaceId)?.workspaceId ??
							null
						}
						rightPaneTab={rightPaneTab}
						onChangeTab={setRightPaneTab}
						boardMembers={boardMembers}
						boardPosts={boardPosts}
						spaceRefreshToken={spaceRefreshToken}
						specRefreshToken={specRefreshToken}
						readOnly={!canExecute}
						onSelectAgentTab={setActiveAgentTab}
						onOpenSpace={onOpenSpace}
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

			{/* + Invite collaborator modal */}
			<ModalDialog
				open={inviteOpen}
				title="邀请协作者加入 Project"
				subtitle="协作者将共享该 Project 的主对话、公告板记录与关联资料空间。"
				size="sm"
				closeDisabled={inviteBusy}
				onClose={() => !inviteBusy && setInviteOpen(false)}
				footer={
					<>
						<Button variant="secondary" size="sm" disabled={inviteBusy} onClick={() => setInviteOpen(false)}>
							取消
						</Button>
						<Button
							variant="primary"
							size="sm"
							disabled={inviteBusy || !inviteUserId.trim()}
							onClick={() => void handleInvite()}
						>
							{inviteBusy ? "邀请中…" : "确认邀请"}
						</Button>
					</>
				}
			>
				<div className="flex flex-col gap-3">
					<FieldGroup label="用户 ID" htmlFor="project-invite-user-id">
						<Input
							id="project-invite-user-id"
							placeholder="输入目标 userId，例如 user-bob"
							value={inviteUserId}
							disabled={inviteBusy}
							onChange={(e) => setInviteUserId(e.target.value)}
						/>
					</FieldGroup>
					<FieldGroup label="协作角色" htmlFor="project-invite-role">
						<Select
							id="project-invite-role"
							value={inviteRole}
							disabled={inviteBusy}
							onChange={(e) => setInviteRole(e.target.value as ProjectMemberRole)}
						>
							<option value="member">Member（可发消息与执行）</option>
							<option value="viewer">Viewer（仅观察）</option>
							<option value="owner">Owner（负责人）</option>
						</Select>
					</FieldGroup>
					{inviteError && <Banner tone="danger">{inviteError}</Banner>}
				</div>
			</ModalDialog>
		</div>
	);
}
