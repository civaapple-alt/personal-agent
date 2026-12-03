import { type ChatDto, isScratchWorkspace, type ProjectDto } from "@pa/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
	createProject,
	fetchChats,
	fetchProjectBoard,
	fetchProjects,
	type UnifiedBoardMemberDto,
	updateChat,
	updateProject,
} from "../api/unified.ts";
import type { WorkspaceDto } from "../api.ts";
import type { HashRoute } from "../hashRouter.ts";
import { Badge } from "../primitives/index.ts";
import { useSessionStore, useWorkbenchStore } from "../stores/index.ts";
import { cn } from "../utils/cn.ts";
import { type ProjectEditorDraft, ProjectEditorModal } from "./unified/ProjectEditorModal.tsx";
import { classifyToolBoundary } from "./unified/unified-links.ts";

interface SidebarContainersSectionProps {
	workspaces: WorkspaceDto[];
	activeTab: string;
	activeProjectId: string | null;
	activeUnifiedChatId: string | null;
	searchQuery: string;
	onNavigate: (route: HashRoute) => void;
}

const EMPTY_DRAFT: ProjectEditorDraft = { name: "", groupName: "", workspaceIds: [] };

/** Projects (multi-agent) + Repositories (personal repo chats). Repo `+` opens a workspace-bound draft New Chat; create on first send. */
export function SidebarContainersSection({
	workspaces,
	activeTab,
	activeProjectId,
	activeUnifiedChatId,
	searchQuery,
	onNavigate,
}: SidebarContainersSectionProps) {
	const requestAgentTab = useWorkbenchStore((s) => s.requestAgentTab);
	const setSelectedWorkspaceId = useSessionStore((s) => s.setSelectedWorkspaceId);
	const [projects, setProjects] = useState<ProjectDto[]>([]);
	const [personalChats, setPersonalChats] = useState<ChatDto[]>([]);
	const [projectsCollapsed, setProjectsCollapsed] = useState(false);
	const [reposCollapsed, setReposCollapsed] = useState(false);
	const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
	const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
	const [agentsByProject, setAgentsByProject] = useState<Record<string, UnifiedBoardMemberDto[]>>({});
	const [loadingProjectAgents, setLoadingProjectAgents] = useState<Record<string, boolean>>({});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [editorMode, setEditorMode] = useState<"create" | "edit" | null>(null);
	const [editingProject, setEditingProject] = useState<ProjectDto | null>(null);
	const [draft, setDraft] = useState<ProjectEditorDraft>(EMPTY_DRAFT);

	const toggleProjectAgents = useCallback(
		async (projectId: string) => {
			const willExpand = !expandedProjects[projectId];
			setExpandedProjects((prev) => ({ ...prev, [projectId]: willExpand }));
			if (!willExpand) return;
			setLoadingProjectAgents((prev) => ({ ...prev, [projectId]: true }));
			try {
				const board = await fetchProjectBoard(projectId);
				setAgentsByProject((prev) => ({ ...prev, [projectId]: board.boardMembers }));
			} catch {
				// Best-effort subagent preview; keep project row navigable.
			} finally {
				setLoadingProjectAgents((prev) => ({ ...prev, [projectId]: false }));
			}
		},
		[expandedProjects],
	);

	const reload = useCallback(async () => {
		try {
			const [projRes, chatRes] = await Promise.all([fetchProjects(), fetchChats()]);
			setProjects(projRes.projects);
			setPersonalChats(chatRes.chats);
		} catch {
			// Best-effort load; sidebar remains usable if unauthenticated or offline.
		}
	}, []);

	useEffect(() => {
		void reload();
	}, [reload]);

	// Refresh after landing New Chat creates a chat (or when switching active personal chat).
	useEffect(() => {
		if (!activeUnifiedChatId) return;
		void reload();
	}, [activeUnifiedChatId, reload]);

	const query = searchQuery.trim().toLowerCase();

	const repoWorkspaces = useMemo(() => {
		const list = [...workspaces];
		list.sort((a, b) => {
			const aScratch = isScratchWorkspace(a) ? 0 : 1;
			const bScratch = isScratchWorkspace(b) ? 0 : 1;
			if (aScratch !== bScratch) return aScratch - bScratch;
			return a.name.localeCompare(b.name);
		});
		return list;
	}, [workspaces]);
	const openProjects = useMemo(() => projects.filter((p) => p.status === "open"), [projects]);
	const filteredProjects = useMemo(
		() =>
			query
				? openProjects.filter(
						(p) =>
							p.name.toLowerCase().includes(query) ||
							p.summary.toLowerCase().includes(query) ||
							(p.groupName ?? "").toLowerCase().includes(query),
					)
				: openProjects,
		[openProjects, query],
	);

	const groupedProjects = useMemo(() => {
		const ungrouped: ProjectDto[] = [];
		const byGroup = new Map<string, ProjectDto[]>();
		for (const project of filteredProjects) {
			const group = project.groupName?.trim() ?? "";
			if (!group) {
				ungrouped.push(project);
			} else {
				const list = byGroup.get(group) ?? [];
				list.push(project);
				byGroup.set(group, list);
			}
		}
		return {
			ungrouped,
			groups: Array.from(byGroup.entries()).sort(([a], [b]) => a.localeCompare(b)),
		};
	}, [filteredProjects]);

	const chatsByWorkspace = useMemo(() => {
		const map = new Map<string, ChatDto[]>();
		for (const chat of personalChats) {
			if (chat.status !== "open") continue;
			if (query && !chat.title.toLowerCase().includes(query)) continue;
			const key = chat.workspaceId ?? "__unbound__";
			const list = map.get(key) ?? [];
			list.push(chat);
			map.set(key, list);
		}
		return map;
	}, [personalChats, query]);

	const openCreateEditor = () => {
		setProjectsCollapsed(false);
		setEditingProject(null);
		setDraft(EMPTY_DRAFT);
		setError(null);
		setEditorMode("create");
	};

	const openEditEditor = (project: ProjectDto) => {
		setEditingProject(project);
		setDraft({
			name: project.name,
			groupName: project.groupName ?? "",
			workspaceIds: [...project.workspaceIds],
		});
		setError(null);
		setEditorMode("edit");
	};

	const closeEditor = () => {
		if (busy) return;
		setEditorMode(null);
		setEditingProject(null);
		setDraft(EMPTY_DRAFT);
		setError(null);
	};

	const handleSubmitEditor = async () => {
		const name = draft.name.trim();
		if (!name || busy || !editorMode) return;
		setBusy(true);
		setError(null);
		try {
			const groupName = draft.groupName.trim() || null;
			if (editorMode === "create") {
				const created = await createProject({
					name,
					groupName,
					workspaceIds: draft.workspaceIds,
				});
				setProjects((prev) => [created.project, ...prev]);
				setEditorMode(null);
				setEditingProject(null);
				setDraft(EMPTY_DRAFT);
				onNavigate({ tab: "projects", projectId: created.project.id });
			} else if (editingProject) {
				const updated = await updateProject(editingProject.id, {
					name,
					groupName,
					workspaceIds: draft.workspaceIds,
				});
				setProjects((prev) => prev.map((p) => (p.id === updated.project.id ? updated.project : p)));
				setEditorMode(null);
				setEditingProject(null);
				setDraft(EMPTY_DRAFT);
				onNavigate({ tab: "projects", projectId: updated.project.id });
			}
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	/** Draft-only: bind workspace and open landing composer; persist on first send. */
	const handleStartRepoChat = (workspace: WorkspaceDto) => {
		setSelectedWorkspaceId(workspace.id);
		onNavigate({ tab: "projects" });
	};

	const handleArchiveProject = async (project: ProjectDto) => {
		if (busy) return;
		if (!globalThis.confirm(`归档 Project「${project.name}」？可在 设置 → 已归档 中恢复。`)) return;
		setBusy(true);
		setError(null);
		try {
			const updated = await updateProject(project.id, { status: "archived" });
			setProjects((prev) => prev.map((p) => (p.id === updated.project.id ? updated.project : p)));
			if (activeProjectId === project.id) {
				onNavigate({ tab: "projects" });
			}
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleArchivePersonalChat = async (chat: ChatDto) => {
		if (busy) return;
		if (!globalThis.confirm(`归档对话「${chat.title || "未命名对话"}」？可在 设置 → 已归档 中恢复。`)) return;
		setBusy(true);
		setError(null);
		try {
			const updated = await updateChat(chat.id, { status: "archived" });
			setPersonalChats((prev) => prev.map((c) => (c.id === updated.chat.id ? updated.chat : c)));
			if (activeUnifiedChatId === chat.id) {
				onNavigate({ tab: "projects" });
			}
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const renderProjectRow = (project: ProjectDto, indented: boolean) => {
		const isActive = activeTab === "projects" && activeProjectId === project.id;
		const expanded = Boolean(expandedProjects[project.id]);
		const subagents = agentsByProject[project.id] ?? [];
		const loadingAgents = Boolean(loadingProjectAgents[project.id]);
		return (
			<div key={project.id} className="flex flex-col gap-0.5">
				<div
					className={cn(
						"w-full border rounded-md pr-1 py-1 text-left text-xs flex items-center gap-0.5 transition-colors",
						indented ? "pl-3" : "pl-1.5",
						isActive
							? "bg-stage border-line text-ink font-semibold shadow-sm"
							: "border-transparent bg-transparent text-ink-secondary hover:bg-hover/70 hover:text-ink",
					)}
				>
					<button
						type="button"
						aria-label={`展开 ${project.name} 子 Agent`}
						aria-expanded={expanded}
						className="border-0 bg-transparent px-1 py-0.5 text-micro text-ink-muted hover:text-ink cursor-pointer shrink-0"
						onClick={() => void toggleProjectAgents(project.id)}
					>
						{expanded ? "▾" : "▸"}
					</button>
					<button
						type="button"
						className="flex-1 min-w-0 border-0 bg-transparent p-0 text-left text-inherit flex items-center justify-between gap-1.5 cursor-pointer"
						onClick={() => onNavigate({ tab: "projects", projectId: project.id })}
					>
						<span className="truncate">{project.name}</span>
						<Badge tone={isActive ? "accent" : "neutral"} size="xs">
							Project
						</Badge>
					</button>
					<button
						type="button"
						className="border-0 bg-transparent px-1.5 py-0.5 rounded-sm text-micro text-ink-muted hover:text-accent hover:bg-accent-soft cursor-pointer shrink-0"
						aria-label={`编辑 ${project.name}`}
						title="编辑 Project"
						onClick={() => openEditEditor(project)}
					>
						✎
					</button>
					<button
						type="button"
						className="border-0 bg-transparent px-1.5 py-0.5 rounded-sm text-micro text-ink-muted hover:text-danger-text hover:bg-subtle cursor-pointer shrink-0"
						aria-label={`归档 ${project.name}`}
						title="归档 Project"
						disabled={busy}
						onClick={() => void handleArchiveProject(project)}
					>
						归档
					</button>
				</div>
				{expanded && (
					<div className={cn("flex flex-col gap-0.5 pb-0.5", indented ? "pl-7" : "pl-5")}>
						{loadingAgents && subagents.length === 0 ? (
							<span className="px-1.5 py-0.5 text-micro text-ink-muted">加载子 Agent…</span>
						) : subagents.length === 0 ? (
							<span className="px-1.5 py-0.5 text-micro text-ink-muted">暂无子 Agent</span>
						) : (
							subagents.map((member) => {
								const boundary = classifyToolBoundary(member.tools);
								return (
									<button
										key={member.instanceName}
										type="button"
										title={`${member.profileName} · ${boundary.label}`}
										className="w-full border-0 bg-transparent rounded-sm px-1.5 py-0.5 text-left text-micro text-ink-secondary hover:bg-hover/70 hover:text-ink flex items-center justify-between gap-1 cursor-pointer"
										onClick={() => {
											requestAgentTab(project.id, member.instanceName);
											onNavigate({ tab: "projects", projectId: project.id });
										}}
									>
										<span className="truncate font-mono">@{member.instanceName}</span>
										<span className="text-ink-muted shrink-0">{boundary.label}</span>
									</button>
								);
							})
						)}
					</div>
				)}
			</div>
		);
	};

	return (
		<div className="px-2.5 py-2 border-b border-line flex flex-col gap-2 shrink-0">
			{/* Projects section */}
			<section aria-label="Projects 容器" className="flex flex-col gap-1">
				<div className="flex items-center justify-between gap-1 px-1">
					<button
						type="button"
						className="border-0 bg-transparent p-0 text-micro font-semibold text-ink-secondary hover:text-ink cursor-pointer inline-flex items-center gap-1"
						aria-expanded={!projectsCollapsed}
						onClick={() => setProjectsCollapsed((v) => !v)}
					>
						<span aria-hidden="true">{projectsCollapsed ? "▸" : "▾"}</span>
						<span>Projects</span>
						<Badge tone="neutral" size="xs">
							{filteredProjects.length}
						</Badge>
					</button>
					<button
						type="button"
						className="border-0 bg-transparent px-1.5 py-0.5 rounded-sm text-micro font-medium text-accent hover:bg-accent-soft cursor-pointer"
						onClick={openCreateEditor}
					>
						+ Create Project
					</button>
				</div>

				{error && !editorMode && (
					<p role="alert" className="m-0 px-1 text-micro text-danger-text">
						{error}
					</p>
				)}

				{!projectsCollapsed && (
					<div className="flex flex-col gap-0.5">
						{filteredProjects.length === 0 ? (
							<span className="px-2 py-1 text-micro text-ink-muted">暂无 Project，点击上方创建</span>
						) : (
							<>
								{groupedProjects.ungrouped.map((project) => renderProjectRow(project, false))}
								{groupedProjects.groups.map(([groupName, groupItems]) => {
									const groupCollapsed = Boolean(collapsedGroups[groupName]);
									return (
										<div key={groupName} className="flex flex-col gap-0.5 mt-1">
											<button
												type="button"
												className="border-0 bg-transparent px-1.5 py-0.5 text-left text-micro font-semibold text-ink-muted hover:text-ink cursor-pointer inline-flex items-center justify-between gap-1"
												aria-expanded={!groupCollapsed}
												onClick={() =>
													setCollapsedGroups((prev) => ({ ...prev, [groupName]: !prev[groupName] }))
												}
											>
												<span className="truncate">
													{groupCollapsed ? "▸" : "▾"} {groupName}
												</span>
												<span className="shrink-0">{groupItems.length}</span>
											</button>
											{!groupCollapsed && groupItems.map((project) => renderProjectRow(project, true))}
										</div>
									);
								})}
							</>
						)}
					</div>
				)}
			</section>

			{/* Repositories section (personal single-repo chats) */}
			<section aria-label="Repositories 容器" className="flex flex-col gap-1.5">
				<div className="flex items-center justify-between gap-1 px-1">
					<button
						type="button"
						className="border-0 bg-transparent p-0 text-micro font-semibold uppercase tracking-wide text-ink-muted hover:text-ink cursor-pointer inline-flex items-center gap-1"
						aria-expanded={!reposCollapsed}
						onClick={() => setReposCollapsed((v) => !v)}
					>
						<span aria-hidden="true">{reposCollapsed ? "▸" : "▾"}</span>
						<span>Repositories</span>
						<Badge tone="neutral" size="xs">
							{repoWorkspaces.length}
						</Badge>
					</button>
				</div>

				{!reposCollapsed && (
					<div className="flex flex-col gap-1.5 pl-1 border-l border-line ml-1.5">
						{repoWorkspaces.length === 0 ? (
							<span className="px-2 py-1 text-micro text-ink-muted">暂无已登记仓库</span>
						) : (
							repoWorkspaces.map((ws) => {
								const repoChats = chatsByWorkspace.get(ws.id) ?? [];
								return (
									<div key={ws.id} className="flex flex-col gap-0.5 pl-2">
										<div className="flex items-center justify-between gap-1 px-1 py-0.5">
											<span
												className="text-micro font-semibold text-ink-secondary truncate"
												title={ws.repoPath}
											>
												{isScratchWorkspace(ws) ? `${ws.name} · 临时` : ws.name}
											</span>
											<button
												type="button"
												className="border-0 bg-transparent px-1 py-0 text-micro text-ink-muted hover:text-accent cursor-pointer shrink-0"
												aria-label={`在 ${ws.name} 新建轻量对话`}
												title={`在 ${ws.name} 新建轻量对话`}
												onClick={() => handleStartRepoChat(ws)}
											>
												+
											</button>
										</div>
										{repoChats.length === 0 ? (
											<span className="pl-2 text-micro text-ink-muted">暂无对话</span>
										) : (
											repoChats.map((chat) => {
												const isActive = activeTab === "projects" && activeUnifiedChatId === chat.id;
												return (
													<div
														key={chat.id}
														className={cn(
															"w-full rounded-sm pl-2 pr-1 py-0.5 flex items-center gap-0.5 transition-colors",
															isActive
																? "bg-stage text-ink font-medium"
																: "text-ink-muted hover:bg-hover/60",
														)}
													>
														<button
															type="button"
															className="flex-1 min-w-0 border-0 bg-transparent p-0 text-left text-micro truncate cursor-pointer text-inherit hover:text-ink"
															onClick={() => onNavigate({ tab: "projects", unifiedChatId: chat.id })}
														>
															{chat.title || "轻量对话"}
														</button>
														<button
															type="button"
															className="border-0 bg-transparent px-1 py-0 text-micro text-ink-muted hover:text-danger-text cursor-pointer shrink-0"
															aria-label={`归档 ${chat.title || "轻量对话"}`}
															title="归档对话"
															disabled={busy}
															onClick={() => void handleArchivePersonalChat(chat)}
														>
															归档
														</button>
													</div>
												);
											})
										)}
									</div>
								);
							})
						)}
					</div>
				)}
			</section>

			<ProjectEditorModal
				mode={editorMode === "edit" ? "edit" : "create"}
				open={editorMode !== null}
				busy={busy}
				draft={draft}
				workspaces={workspaces}
				error={editorMode ? error : null}
				project={editingProject}
				onChangeDraft={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
				onClose={closeEditor}
				onSubmit={() => void handleSubmitEditor()}
			/>
		</div>
	);
}
