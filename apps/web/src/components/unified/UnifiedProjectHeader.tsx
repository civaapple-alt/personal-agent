import type { ProjectDto } from "@pa/contracts";
import type { UnifiedBoardMemberDto, UnifiedTaskRunDto } from "../../api/unified.ts";
import { Badge, Button } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { agentTabIsRunning } from "./agent-strip-items.ts";
import { classifyToolBoundary } from "./unified-links.ts";

interface UnifiedProjectHeaderProps {
	project: ProjectDto | null;
	projectMemberCount: number;
	isLandingNewChat: boolean;
	personalChatTitle: string | null;
	paneOpen: boolean;
	onTogglePane: () => void;
	isProjectOwner: boolean;
	onInvite: () => void;
	loading: boolean;
	onReload: () => void;
}

export function UnifiedProjectHeader({
	project,
	projectMemberCount,
	isLandingNewChat,
	personalChatTitle,
	paneOpen,
	onTogglePane,
	isProjectOwner,
	onInvite,
	loading,
	onReload,
}: UnifiedProjectHeaderProps) {
	const paneToggleLabel = paneOpen ? "收起右侧栏" : "展开右侧栏";
	return (
		<header className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-3 shrink-0">
			<div className="min-w-0 flex items-center gap-2">
				<h1 className="m-0 text-base font-semibold text-ink truncate">
					{project ? project.name : isLandingNewChat ? "新对话" : personalChatTitle || "轻量仓库对话"}
				</h1>
				<Badge tone={project ? "accent" : "neutral"} size="xs">
					{project ? "Project" : isLandingNewChat ? "Main Agent" : "Repository Chat"}
				</Badge>
				{project && <span className="text-xs text-ink-muted">{projectMemberCount} 位协作者</span>}
			</div>
			<div className="flex items-center gap-2 shrink-0">
				{!isLandingNewChat && (
					<Button
						size="xs"
						variant="secondary"
						aria-label={paneToggleLabel}
						title={paneToggleLabel}
						onClick={onTogglePane}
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
					<Button size="xs" variant="primary" onClick={onInvite}>
						+ Invite
					</Button>
				)}
				{!isLandingNewChat && (
					<Button size="xs" variant="secondary" disabled={loading} onClick={onReload}>
						{loading ? "刷新中…" : "刷新"}
					</Button>
				)}
			</div>
		</header>
	);
}

interface UnifiedAgentTabsProps {
	isProject: boolean;
	agentTabs: string[];
	activeAgentTab: string;
	memberByName: Map<string, UnifiedBoardMemberDto>;
	runs: UnifiedTaskRunDto[];
	onSelectAgentTab: (name: string) => void;
	onCloseAgentTab: (name: string) => void;
}

/** Project (collaborative) or personal/repo lightweight specialist (view-only) agent tabs. */
export function UnifiedAgentTabs({
	isProject,
	agentTabs,
	activeAgentTab,
	memberByName,
	runs,
	onSelectAgentTab,
	onCloseAgentTab,
}: UnifiedAgentTabsProps) {
	return (
		<div
			role="tablist"
			aria-label={isProject ? "Project Agent 视图" : "轻量子代理视图"}
			className="px-4 py-1.5 border-b border-line bg-surface flex items-center gap-1.5 overflow-x-auto shrink-0"
		>
			{agentTabs.map((name) => {
				const active = activeAgentTab === name;
				const label = name === "main" ? "Main" : `@${name}`;
				const running = agentTabIsRunning(name, runs);
				const member = name !== "main" ? memberByName.get(name) : undefined;
				const boundary = member ? classifyToolBoundary(member.tools) : null;
				const runHint = !member && name !== "main" ? runs.find((r) => r.instanceName === name) : undefined;
				const runningSuffix = running ? "，运行中" : "";
				return (
					<span
						key={name}
						className={cn(
							"rounded-md border shrink-0 inline-flex items-center transition-colors",
							active
								? "bg-stage border-accent-border text-ink font-semibold shadow-sm"
								: "border-transparent bg-transparent text-ink-secondary hover:bg-hover hover:text-ink",
						)}
					>
						<button
							type="button"
							role="tab"
							aria-selected={active}
							aria-label={`${label}${runningSuffix}`}
							title={
								boundary
									? `${member?.profileName ?? name} · ${boundary.label} (${boundary.summary})${runningSuffix}`
									: runHint
										? `${label} · 轻量只读${runningSuffix}`
										: `${label}${runningSuffix}`
							}
							className="border-0 bg-transparent text-inherit px-2.5 py-1 text-xs cursor-pointer inline-flex items-center gap-1.5"
							onClick={() => onSelectAgentTab(name)}
						>
							{running && (
								<span aria-hidden="true" className="size-1.5 rounded-full shrink-0 bg-accent animate-pulse" />
							)}
							<span>{label}</span>
							{boundary && (
								<Badge size="xs" tone={boundary.writable ? "accent" : "info"}>
									{boundary.label}
								</Badge>
							)}
							{!isProject && name !== "main" && (
								<Badge size="xs" tone="neutral">
									只读
								</Badge>
							)}
						</button>
						{name !== "main" && (
							<button
								type="button"
								aria-label={`关闭 ${label} 标签`}
								title="关闭标签"
								className="border-0 bg-transparent text-ink-muted hover:text-ink cursor-pointer pr-2 pl-0.5 py-1 text-xs leading-none"
								onClick={() => onCloseAgentTab(name)}
							>
								×
							</button>
						)}
					</span>
				);
			})}
		</div>
	);
}
