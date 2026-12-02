import type { ChatDto, ProjectDto } from "@pa/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createChat, createProject, fetchChats, fetchProjects } from "../api/unified.ts";
import type { WorkspaceDto } from "../api.ts";
import type { HashRoute } from "../hashRouter.ts";
import { Badge, Button, Input } from "../primitives/index.ts";
import { cn } from "../utils/cn.ts";

interface SidebarContainersSectionProps {
	workspaces: WorkspaceDto[];
	activeTab: string;
	activeProjectId: string | null;
	activeUnifiedChatId: string | null;
	searchQuery: string;
	onNavigate: (route: HashRoute) => void;
}

/** 0.10.0 dual-container sidebar sections: Projects (multi-agent collaborative) + Repositories (personal single-repo chats). */
export function SidebarContainersSection({
	workspaces,
	activeTab,
	activeProjectId,
	activeUnifiedChatId,
	searchQuery,
	onNavigate,
}: SidebarContainersSectionProps) {
	const [projects, setProjects] = useState<ProjectDto[]>([]);
	const [personalChats, setPersonalChats] = useState<ChatDto[]>([]);
	const [projectsCollapsed, setProjectsCollapsed] = useState(false);
	const [reposCollapsed, setReposCollapsed] = useState(false);
	const [creatingProject, setCreatingProject] = useState(false);
	const [newProjectName, setNewProjectName] = useState("");
	const [newProjectGroup, setNewProjectGroup] = useState("");
	const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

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

	const query = searchQuery.trim().toLowerCase();
	const filteredProjects = useMemo(
		() =>
			query
				? projects.filter(
						(p) =>
							p.name.toLowerCase().includes(query) ||
							p.summary.toLowerCase().includes(query) ||
							(p.groupName ?? "").toLowerCase().includes(query),
					)
				: projects,
		[projects, query],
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
			if (query && !chat.title.toLowerCase().includes(query)) continue;
			const key = chat.workspaceId ?? "__unbound__";
			const list = map.get(key) ?? [];
			list.push(chat);
			map.set(key, list);
		}
		return map;
	}, [personalChats, query]);

	const handleCreateProject = async () => {
		const name = newProjectName.trim();
		if (!name || busy) return;
		setBusy(true);
		setError(null);
		try {
			const groupName = newProjectGroup.trim() || null;
			const created = await createProject({ name, groupName });
			setProjects((prev) => [created.project, ...prev]);
			setNewProjectName("");
			setNewProjectGroup("");
			setCreatingProject(false);
			onNavigate({ tab: "projects", projectId: created.project.id });
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleCreateRepoChat = async (workspace: WorkspaceDto) => {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			const res = await createChat({
				workspaceId: workspace.id,
				title: `${workspace.name} 对话`,
			});
			setPersonalChats((prev) => [res.chat, ...prev]);
			onNavigate({ tab: "projects", unifiedChatId: res.chat.id });
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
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
						onClick={() => {
							setProjectsCollapsed(false);
							setCreatingProject((v) => !v);
						}}
					>
						+ Create Project
					</button>
				</div>

				{creatingProject && (
					<div className="flex flex-col gap-1 px-1 pt-0.5">
						<div className="flex items-center gap-1">
							<Input
								size="sm"
								aria-label="新 Project 名称"
								placeholder="输入 Project 名称…"
								value={newProjectName}
								disabled={busy}
								onChange={(e) => setNewProjectName(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") void handleCreateProject();
									if (e.key === "Escape") setCreatingProject(false);
								}}
							/>
							<Button
								size="xs"
								variant="primary"
								disabled={busy || !newProjectName.trim()}
								onClick={() => void handleCreateProject()}
							>
								创建
							</Button>
						</div>
						<Input
							size="sm"
							aria-label="新 Project 分组（可选）"
							placeholder="分组名（可选）"
							value={newProjectGroup}
							disabled={busy}
							onChange={(e) => setNewProjectGroup(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") void handleCreateProject();
								if (e.key === "Escape") setCreatingProject(false);
							}}
						/>
					</div>
				)}

				{error && (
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
								{groupedProjects.ungrouped.map((project) => {
									const isActive = activeTab === "projects" && activeProjectId === project.id;
									return (
										<button
											key={project.id}
											type="button"
											className={cn(
												"w-full border rounded-md px-2 py-1.5 text-left text-xs flex items-center justify-between gap-1.5 cursor-pointer transition-colors",
												isActive
													? "bg-stage border-line text-ink font-semibold shadow-sm"
													: "border-transparent bg-transparent text-ink-secondary hover:bg-hover/70 hover:text-ink",
											)}
											onClick={() => onNavigate({ tab: "projects", projectId: project.id })}
										>
											<span className="truncate">{project.name}</span>
											<Badge tone={isActive ? "accent" : "neutral"} size="xs">
												Project
											</Badge>
										</button>
									);
								})}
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
											{!groupCollapsed &&
												groupItems.map((project) => {
													const isActive = activeTab === "projects" && activeProjectId === project.id;
													return (
														<button
															key={project.id}
															type="button"
															className={cn(
																"w-full border rounded-md pl-4 pr-2 py-1.5 text-left text-xs flex items-center justify-between gap-1.5 cursor-pointer transition-colors",
																isActive
																	? "bg-stage border-line text-ink font-semibold shadow-sm"
																	: "border-transparent bg-transparent text-ink-secondary hover:bg-hover/70 hover:text-ink",
															)}
															onClick={() => onNavigate({ tab: "projects", projectId: project.id })}
														>
															<span className="truncate">{project.name}</span>
															<Badge tone={isActive ? "accent" : "neutral"} size="xs">
																Project
															</Badge>
														</button>
													);
												})}
										</div>
									);
								})}
							</>
						)}
					</div>
				)}
			</section>

			{/* Repositories section (personal single-repo chats) */}
			<section aria-label="Repositories 容器" className="flex flex-col gap-1">
				<div className="flex items-center justify-between gap-1 px-1">
					<button
						type="button"
						className="border-0 bg-transparent p-0 text-micro font-semibold text-ink-secondary hover:text-ink cursor-pointer inline-flex items-center gap-1"
						aria-expanded={!reposCollapsed}
						onClick={() => setReposCollapsed((v) => !v)}
					>
						<span aria-hidden="true">{reposCollapsed ? "▸" : "▾"}</span>
						<span>Repositories</span>
						<Badge tone="neutral" size="xs">
							{workspaces.length}
						</Badge>
					</button>
				</div>

				{!reposCollapsed && (
					<div className="flex flex-col gap-1">
						{workspaces.length === 0 ? (
							<span className="px-2 py-1 text-micro text-ink-muted">暂无已登记仓库</span>
						) : (
							workspaces.slice(0, 6).map((ws) => {
								const repoChats = chatsByWorkspace.get(ws.id) ?? [];
								return (
									<div key={ws.id} className="flex flex-col gap-0.5">
										<div className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded-sm hover:bg-hover/50">
											<span className="text-micro font-medium text-ink truncate" title={ws.repoPath}>
												{ws.name}
											</span>
											<button
												type="button"
												className="border-0 bg-transparent px-1 py-0 text-micro text-ink-muted hover:text-accent cursor-pointer shrink-0"
												aria-label={`在 ${ws.name} 新建轻量对话`}
												title={`在 ${ws.name} 新建轻量对话`}
												disabled={busy}
												onClick={() => void handleCreateRepoChat(ws)}
											>
												+
											</button>
										</div>
										{repoChats.map((chat) => {
											const isActive = activeTab === "projects" && activeUnifiedChatId === chat.id;
											return (
												<button
													key={chat.id}
													type="button"
													className={cn(
														"w-full border rounded-md pl-4 pr-2 py-1 text-left text-xs truncate cursor-pointer transition-colors",
														isActive
															? "bg-stage border-line text-ink font-semibold shadow-sm"
															: "border-transparent bg-transparent text-ink-secondary hover:bg-hover/70 hover:text-ink",
													)}
													onClick={() => onNavigate({ tab: "projects", unifiedChatId: chat.id })}
												>
													{chat.title || "轻量对话"}
												</button>
											);
										})}
									</div>
								);
							})
						)}
					</div>
				)}
			</section>
		</div>
	);
}
