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
import { CompactAge } from "../primitives/index.ts";
import { useSessionStore, useWorkbenchStore } from "../stores/index.ts";
import { cn } from "../utils/cn.ts";
import { type ProjectEditorDraft, ProjectEditorModal } from "./unified/ProjectEditorModal.tsx";
import { classifyToolBoundary } from "./unified/unified-links.ts";

function ArchiveIcon() {
	return (
		<svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true">
			<path
				d="M2.5 4.5h11M3.5 4.5v7.2c0 .7.5 1.3 1.2 1.3h6.6c.7 0 1.2-.6 1.2-1.3V4.5M6 7.5h4"
				stroke="currentColor"
				strokeWidth="1.3"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<path d="M2.5 4.5 3.3 2.8h9.4l.8 1.7" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
		</svg>
	);
}

/** Row actions stay hidden until the row is hovered or focused; touch devices keep them visible. */
const ROW_ACTION =
	"transition-opacity pointer-fine:opacity-0 pointer-fine:pointer-events-none pointer-fine:group-hover:opacity-100 pointer-fine:group-hover:pointer-events-auto pointer-fine:group-focus-within:opacity-100 pointer-fine:group-focus-within:pointer-events-auto";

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
	const requestWorkspaceCreate = useWorkbenchStore((s) => s.requestWorkspaceCreate);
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
						"group w-full rounded-md pr-0.5 py-1 text-left text-xs flex items-center gap-0.5 transition-colors",
						indented ? "pl-2.5" : "pl-0.5",
						isActive
							? "bg-subtle text-ink font-medium"
							: "bg-transparent text-ink-secondary hover:bg-hover/70 hover:text-ink",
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
						className="flex-1 min-w-0 border-0 bg-transparent p-0 text-left text-inherit flex items-center gap-1.5 cursor-pointer"
						onClick={() => onNavigate({ tab: "projects", projectId: project.id })}
					>
						<span className="truncate">{project.name}</span>
					</button>
					<button
						type="button"
						className={cn(
							"border-0 bg-transparent p-1 rounded-sm text-micro text-ink-muted hover:text-accent hover:bg-accent-soft cursor-pointer shrink-0",
							ROW_ACTION,
						)}
						aria-label={`编辑 ${project.name}`}
						title="Edit Project"
						onClick={() => openEditEditor(project)}
					>
						✎
					</button>
					<button
						type="button"
						className={cn(
							"border-0 bg-transparent p-1 rounded-sm text-ink-muted hover:text-danger-text hover:bg-subtle cursor-pointer shrink-0 inline-flex items-center justify-center",
							ROW_ACTION,
						)}
						aria-label={`归档 ${project.name}`}
						title="归档"
						disabled={busy}
						onClick={() => void handleArchiveProject(project)}
					>
						<ArchiveIcon />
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
		<div className="px-2 py-1.5 flex flex-col gap-3 shrink-0">
			{/* Projects section */}
			<section aria-label="Projects 容器" className="flex flex-col gap-0.5">
				<div className="group flex items-center justify-between gap-1 px-1 min-h-6">
					<button
						type="button"
						className="border-0 bg-transparent p-0 text-micro font-medium text-ink-muted hover:text-ink cursor-pointer inline-flex items-center gap-1"
						aria-expanded={!projectsCollapsed}
						onClick={() => setProjectsCollapsed((v) => !v)}
					>
						<span aria-hidden="true">{projectsCollapsed ? "▸" : "▾"}</span>
						<span>Projects</span>
						<span className="text-ink-muted tabular-nums">{filteredProjects.length}</span>
					</button>
					<button
						type="button"
						className={cn(
							"border-0 bg-transparent w-6 h-6 rounded-sm text-sm font-medium text-ink-muted hover:text-accent hover:bg-accent-soft cursor-pointer inline-flex items-center justify-center",
							ROW_ACTION,
						)}
						aria-label="Create Project"
						title="Create Project"
						onClick={openCreateEditor}
					>
						+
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
							<span className="px-2 py-1 text-micro text-ink-muted">No projects yet</span>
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
			<section aria-label="Repositories 容器" className="flex flex-col gap-0.5">
				<div className="group flex items-center justify-between gap-1 px-1 min-h-6">
					<button
						type="button"
						className="border-0 bg-transparent p-0 text-micro font-medium text-ink-muted hover:text-ink cursor-pointer inline-flex items-center gap-1"
						aria-expanded={!reposCollapsed}
						onClick={() => setReposCollapsed((v) => !v)}
					>
						<span aria-hidden="true">{reposCollapsed ? "▸" : "▾"}</span>
						<span>Repositories</span>
						<span className="text-ink-muted tabular-nums">{repoWorkspaces.length}</span>
					</button>
					<button
						type="button"
						className={cn(
							"border-0 bg-transparent w-6 h-6 rounded-sm text-sm font-medium text-ink-muted hover:text-accent hover:bg-accent-soft cursor-pointer inline-flex items-center justify-center",
							ROW_ACTION,
						)}
						aria-label="新建工作区"
						title="新建工作区"
						onClick={() => {
							requestWorkspaceCreate();
							onNavigate({ tab: "materials" });
						}}
					>
						+
					</button>
				</div>

				{!reposCollapsed && (
					<div className="flex flex-col gap-1">
						{repoWorkspaces.length === 0 ? (
							<span className="px-2 py-1 text-micro text-ink-muted">No repositories yet</span>
						) : (
							repoWorkspaces.map((ws) => {
								const repoChats = chatsByWorkspace.get(ws.id) ?? [];
								return (
									<div key={ws.id} className="flex flex-col gap-0.5">
										<div className="group flex items-center justify-between gap-1 px-1 py-0.5 min-h-6">
											<span
												className="text-micro font-medium text-ink-secondary truncate"
												title={ws.repoPath}
											>
												{ws.name}
											</span>
											<button
												type="button"
												className={cn(
													"border-0 bg-transparent w-6 h-6 rounded-sm text-sm text-ink-muted hover:text-accent hover:bg-accent-soft cursor-pointer shrink-0 inline-flex items-center justify-center",
													ROW_ACTION,
												)}
												aria-label={`New chat in ${ws.name}`}
												title={`New chat in ${ws.name}`}
												onClick={() => handleStartRepoChat(ws)}
											>
												+
											</button>
										</div>
										{repoChats.length === 0 ? (
											<span className="pl-3 text-micro text-ink-muted">No chats</span>
										) : (
											repoChats.map((chat) => {
												const isActive = activeTab === "projects" && activeUnifiedChatId === chat.id;
												return (
													<div
														key={chat.id}
														className={cn(
															"group relative w-full rounded-md pl-3 pr-0.5 py-1 flex items-center gap-0.5 transition-colors",
															isActive
																? "bg-subtle text-ink font-medium"
																: "text-ink-muted hover:bg-hover/60",
														)}
													>
														<button
															type="button"
															className="flex-1 min-w-0 border-0 bg-transparent p-0 text-left text-micro truncate cursor-pointer text-inherit hover:text-ink"
															onClick={() => onNavigate({ tab: "projects", unifiedChatId: chat.id })}
														>
															{chat.title || "Chat"}
														</button>
														<CompactAge
															iso={chat.lastActivityAt ?? chat.updatedAt}
															className="shrink-0 px-0.5 text-micro text-ink-muted tabular-nums transition-opacity pointer-fine:group-hover:opacity-0 pointer-fine:group-focus-within:opacity-0"
														/>
														<button
															type="button"
															className={cn(
																"pointer-fine:absolute pointer-fine:right-0.5 pointer-fine:top-1/2 pointer-fine:-translate-y-1/2",
																"border-0 bg-transparent size-4 rounded-sm text-ink-muted hover:text-danger-text cursor-pointer shrink-0 inline-flex items-center justify-center",
																ROW_ACTION,
															)}
															aria-label={`归档 ${chat.title || "Chat"}`}
															title="归档"
															disabled={busy}
															onClick={() => void handleArchivePersonalChat(chat)}
														>
															<ArchiveIcon />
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
