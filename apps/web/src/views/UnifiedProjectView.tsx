import type { ChatDto, ProjectDto, ProjectMemberDto, ProjectMemberRole } from "@pa/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	abortUnifiedChat,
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
import { usePiSlashCommands } from "../hooks/usePiSlashCommands.ts";
import { Badge, Banner, Button, FieldGroup, Input, ModalDialog, Select } from "../primitives/index.ts";
import { cn } from "../utils/cn.ts";

interface UnifiedProjectViewProps {
	projectId: string | null;
	unifiedChatId: string | null;
	onOpenSpace: (spaceId?: string) => void;
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
}

/**
 * 0.10.0 unified container stage (P-1004-F2):
 * - Project mode: top `Main` + named sub-agent multi-Tab observation, top-right `+ Invite` modal,
 *   collapsible `Agents` active strip, `/` Pi native command autocomplete, and pure-observation activity pane.
 * - Personal single-repo Chat mode: lightweight single-Main conversation without Board/Invite chrome.
 */
export function UnifiedProjectView({
	projectId,
	unifiedChatId,
	onOpenSpace,
	onNotice,
	onError,
}: UnifiedProjectViewProps) {
	const [project, setProject] = useState<ProjectDto | null>(null);
	const [projectMembers, setProjectMembers] = useState<ProjectMemberDto[]>([]);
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
	const [promptText, setPromptText] = useState("");
	const [sending, setSending] = useState(false);
	const [isRunning, setIsRunning] = useState(false);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);

	// + Invite modal state
	const [inviteOpen, setInviteOpen] = useState(false);
	const [inviteUserId, setInviteUserId] = useState("");
	const [inviteRole, setInviteRole] = useState<ProjectMemberRole>("member");
	const [inviteBusy, setInviteBusy] = useState(false);
	const [inviteError, setInviteError] = useState<string | null>(null);

	const composerRef = useRef<HTMLTextAreaElement | null>(null);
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
		if (!projectId && !unifiedChatId) return;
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
				setChats(detail.chats);
				setPersonalChat(null);
				setBoardMembers(board.boardMembers);
				setBoardPosts(board.posts);
				setReviewEvidence(board.reviewEvidence);
				setRuns(runsRes.runs);
				setIsRunning(runsRes.runs.some((r) => r.status === "running" || r.status === "queued"));
			} else if (unifiedChatId) {
				const res = await fetchChatRuns(unifiedChatId);
				setProject(null);
				setProjectMembers([]);
				setChats([]);
				setPersonalChat(res.chat);
				setBoardMembers([]);
				setBoardPosts([]);
				setReviewEvidence([]);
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
		void reload();
	}, [reload]);

	// Poll gently while a run is active so deltas/board updates reflect without requiring manual refresh.
	useEffect(() => {
		if (!isRunning) return;
		const timer = window.setInterval(() => {
			void reload();
		}, 1200);
		return () => window.clearInterval(timer);
	}, [isRunning, reload]);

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

	const handleSend = async () => {
		const trimmed = promptText.trim();
		if (!trimmed || !mainChatId || sending) return;
		setSending(true);
		try {
			await sendUnifiedChatMessage(mainChatId, { prompt: trimmed });
			setPromptText("");
			closeSlash();
			setIsRunning(true);
			await reload();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			onError?.(msg);
		} finally {
			setSending(false);
		}
	};

	const handleAbort = async () => {
		if (!mainChatId) return;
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

	if (!projectId && !unifiedChatId) {
		return (
			<div className="flex-1 flex items-center justify-center p-8 text-sm text-ink-muted">
				请从左侧 Projects 或 Repositories 选择一个容器开始对话。
			</div>
		);
	}

	return (
		<div className="flex-1 min-h-0 flex flex-col bg-stage overflow-hidden">
			{/* Top header */}
			<header className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-3 shrink-0">
				<div className="min-w-0 flex items-center gap-2">
					<h1 className="m-0 text-base font-semibold text-ink truncate">
						{project ? project.name : personalChat?.title || "轻量仓库对话"}
					</h1>
					<Badge tone={project ? "accent" : "neutral"} size="xs">
						{project ? "Project" : "Repository Chat"}
					</Badge>
					{project && <span className="text-xs text-ink-muted">{projectMembers.length} 位协作者</span>}
				</div>
				<div className="flex items-center gap-2 shrink-0">
					{project?.sharedSpaceId && (
						<Button size="xs" variant="secondary" onClick={() => onOpenSpace(project.sharedSpaceId ?? undefined)}>
							Spaces 资料空间
						</Button>
					)}
					{project && (
						<Button size="xs" variant="primary" onClick={() => setInviteOpen(true)}>
							+ Invite
						</Button>
					)}
					<Button size="xs" variant="secondary" disabled={loading} onClick={() => void reload()}>
						{loading ? "刷新中…" : "刷新"}
					</Button>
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

					{/* Composer with `/` native Pi command autocomplete */}
					<div className="px-4 pb-3 pt-1 shrink-0">
						<div className="relative rounded-xl border border-line bg-stage p-3 flex flex-col gap-2 shadow-sm">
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
								aria-label="统一对话输入框"
								placeholder={
									activeAgentTab === "main"
										? "向 Main Agent 下达任务，或输入 / 调用 Pi 原生 Skill 与命令…"
										: "消息将发送给 Main Agent（子 Agent 视图仅支持观察）…"
								}
								className="w-full resize-none border-0 outline-none bg-transparent text-sm text-ink placeholder:text-ink-muted"
								value={promptText}
								onChange={(e) => {
									setPromptText(e.target.value);
									syncSlashFromCursor(e.target.value, e.currentTarget.selectionStart);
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
								<span className="text-micro text-ink-muted">输入 / 呼出 Pi 原生命令菜单</span>
								<div className="flex items-center gap-1.5">
									{isRunning && (
										<Button size="xs" variant="secondary" onClick={() => void handleAbort()}>
											中止
										</Button>
									)}
									<Button
										size="xs"
										variant="primary"
										disabled={sending || !promptText.trim() || !mainChatId}
										onClick={() => void handleSend()}
									>
										{sending ? "发送中…" : "发送"}
									</Button>
								</div>
							</div>
						</div>
					</div>
				</div>

				{/* Right pane: Pure-observation Board Activity (Project mode only) */}
				{project && (
					<aside
						aria-label="Project 纯观察活动面板"
						className="hidden lg:flex w-[320px] shrink-0 border-l border-line bg-surface flex-col min-h-0 overflow-y-auto p-3.5 gap-4"
					>
						<section className="flex flex-col gap-1.5">
							<div className="flex items-center justify-between">
								<h2 className="m-0 text-xs font-semibold text-ink">活跃成员（纯观察）</h2>
								<Badge size="xs" tone="neutral">
									{boardMembers.length}
								</Badge>
							</div>
							{boardMembers.length === 0 ? (
								<p className="m-0 text-micro text-ink-muted">暂无子 Agent 实例</p>
							) : (
								boardMembers.map((member) => (
									<button
										key={member.instanceName}
										type="button"
										className="w-full text-left rounded-md border border-line bg-stage px-2.5 py-2 flex flex-col gap-1 hover:border-accent-border cursor-pointer"
										onClick={() => setActiveAgentTab(member.instanceName)}
									>
										<div className="flex items-center justify-between gap-1">
											<strong className="text-xs text-ink">@{member.instanceName}</strong>
											<Badge size="xs" tone="neutral">
												{member.profileName}
											</Badge>
										</div>
										<span className="text-micro text-ink-muted truncate">
											tools: {member.tools.join(", ")}
										</span>
									</button>
								))
							)}
						</section>

						<section className="flex flex-col gap-1.5">
							<div className="flex items-center justify-between">
								<h2 className="m-0 text-xs font-semibold text-ink">公告板动态</h2>
								<Badge size="xs" tone="neutral">
									{boardPosts.length}
								</Badge>
							</div>
							{boardPosts.length === 0 ? (
								<p className="m-0 text-micro text-ink-muted">尚无公告板帖子</p>
							) : (
								boardPosts.map((post) => (
									<div
										key={post.id}
										className="rounded-md border border-line bg-stage px-2.5 py-2 flex flex-col gap-1"
									>
										<div className="flex items-center justify-between gap-1 text-micro">
											<button
												type="button"
												className="border-0 bg-transparent p-0 font-semibold text-accent cursor-pointer"
												onClick={() => setActiveAgentTab(post.authorName)}
											>
												#{post.postNo} @{post.authorName}
											</button>
											<span className="text-ink-muted">
												→ {post.mentions.map((m) => `@${m}`).join(", ")}
											</span>
										</div>
										<p className="m-0 text-xs text-ink whitespace-pre-wrap break-words">{post.message}</p>
									</div>
								))
							)}
						</section>
					</aside>
				)}
			</div>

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
