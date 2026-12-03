import type { ReactNode } from "react";
import { cn } from "../utils/cn.ts";
import {
	formatPiSourceLabel,
	type SkillsNavSelection,
	type SkillsSourceCatalog,
	selectionsEqual,
} from "./skillsTrustUtils.ts";

const NAV_ITEM_BASE =
	"flex items-center justify-between gap-2 w-full px-2.5 py-1.5 rounded-sm text-xs text-left cursor-pointer transition-colors border-l-2 focus-visible:outline-2 focus-visible:outline-accent";
const NAV_ITEM_ACTIVE = "bg-subtle text-ink font-semibold border-accent";
const NAV_ITEM_IDLE = "bg-transparent text-ink-secondary border-transparent hover:bg-subtle hover:text-ink";

interface SkillsTrustNavProps {
	selection: SkillsNavSelection;
	onSelect: (selection: SkillsNavSelection) => void;
	catalog: SkillsSourceCatalog;
}

function NavSection({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-0.5">
			<div className="text-micro font-semibold text-ink-muted px-2 pt-0.5 pb-1">{title}</div>
			{children}
		</div>
	);
}

/** Left sidebar: five skill-origin layers; leaf rows only (no aggregate「全部」). */
export function SkillsTrustNav({ selection, onSelect, catalog }: SkillsTrustNavProps) {
	const isSelected = (candidate: SkillsNavSelection) => selectionsEqual(selection, candidate);

	return (
		<nav
			aria-label="技能来源导航"
			className="lg:sticky lg:top-3 flex flex-col gap-3 pb-3 lg:pb-0 lg:pr-3 border-b lg:border-b-0 lg:border-r border-line lg:max-h-[calc(100vh-180px)] overflow-y-auto"
		>
			<NavSection title="PA 平台托管">
				{catalog.platformWorkspaces.length === 0 ? (
					<div className="px-2.5 py-1 text-micro text-ink-muted">暂无工作区</div>
				) : (
					catalog.platformWorkspaces.map((ws) => (
						<button
							key={`platform-ws-${ws.scopeId}`}
							type="button"
							className={cn(
								NAV_ITEM_BASE,
								isSelected({ kind: "platform_scope", scope: "workspace", scopeId: ws.scopeId })
									? NAV_ITEM_ACTIVE
									: NAV_ITEM_IDLE,
							)}
							onClick={() => onSelect({ kind: "platform_scope", scope: "workspace", scopeId: ws.scopeId })}
							title={`.data/skills/workspaces/${ws.scopeId}`}
						>
							<span className="min-w-0 truncate">工作区 · {ws.label}</span>
							<span className="shrink-0 text-micro text-ink-muted tabular-nums">{ws.count}</span>
						</button>
					))
				)}
				{catalog.platformOrgs.map((org) => (
					<button
						key={`platform-org-${org.scopeId}`}
						type="button"
						className={cn(
							NAV_ITEM_BASE,
							isSelected({ kind: "platform_scope", scope: "org", scopeId: org.scopeId })
								? NAV_ITEM_ACTIVE
								: NAV_ITEM_IDLE,
						)}
						onClick={() => onSelect({ kind: "platform_scope", scope: "org", scopeId: org.scopeId })}
						title={org.label}
					>
						<span className="min-w-0 truncate">组织 · {org.label}</span>
						<span className="shrink-0 text-micro text-ink-muted tabular-nums">{org.count}</span>
					</button>
				))}
				<button
					type="button"
					className={cn(
						NAV_ITEM_BASE,
						isSelected({ kind: "platform_scope", scope: "personal" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
					)}
					onClick={() => onSelect({ kind: "platform_scope", scope: "personal" })}
				>
					<span className="min-w-0 truncate">个人</span>
					<span className="shrink-0 text-micro text-ink-muted tabular-nums">{catalog.platformPersonalCount}</span>
				</button>
				<button
					type="button"
					className={cn(
						NAV_ITEM_BASE,
						isSelected({ kind: "platform_scope", scope: "global" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
					)}
					onClick={() => onSelect({ kind: "platform_scope", scope: "global" })}
				>
					<span className="min-w-0 truncate">平台全局</span>
					<span className="shrink-0 text-micro text-ink-muted tabular-nums">{catalog.platformGlobalCount}</span>
				</button>
			</NavSection>

			<div className="h-px bg-line mx-1" />

			<NavSection title="工作区仓库">
				{catalog.workspaceRepos.length === 0 ? (
					<div className="px-2.5 py-1 text-micro text-ink-muted">暂无仓库内技能</div>
				) : (
					catalog.workspaceRepos.map((repo) => (
						<button
							key={repo.repoKey}
							type="button"
							className={cn(
								NAV_ITEM_BASE,
								isSelected({ kind: "workspace_repo", repoKey: repo.repoKey }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
							)}
							onClick={() => onSelect({ kind: "workspace_repo", repoKey: repo.repoKey })}
							title={repo.repoKey}
						>
							<span className="min-w-0 truncate">
								{repo.workspaceLabel &&
								repo.workspaceLabel !== repo.repoLabel &&
								repo.workspaceLabel !== "本机发现"
									? `${repo.workspaceLabel} · ${repo.repoLabel}`
									: repo.repoLabel}
							</span>
							<span className="shrink-0 text-micro text-ink-muted tabular-nums">{repo.count}</span>
						</button>
					))
				)}
			</NavSection>

			<div className="h-px bg-line mx-1" />

			<NavSection title="PA 随包（只读）">
				{catalog.builtinSources.length === 0 ? (
					<div className="px-2.5 py-1 text-micro text-ink-muted">暂无随包技能</div>
				) : (
					catalog.builtinSources.map(([src, count]) => (
						<button
							key={src}
							type="button"
							className={cn(
								NAV_ITEM_BASE,
								isSelected({ kind: "pa_builtin", source: src }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
							)}
							onClick={() => onSelect({ kind: "pa_builtin", source: src })}
							title={src}
						>
							<span className="min-w-0 truncate">{formatPiSourceLabel(src)}</span>
							<span className="shrink-0 text-micro text-ink-muted tabular-nums">{count}</span>
						</button>
					))
				)}
			</NavSection>

			<div className="h-px bg-line mx-1" />

			<NavSection title="本机 Pi 包（只读）">
				{catalog.piPackages.length === 0 ? (
					<div className="px-2.5 py-1 text-micro text-ink-muted">暂无 pi install 包技能</div>
				) : (
					catalog.piPackages.map((pkg) => (
						<button
							key={pkg.id}
							type="button"
							className={cn(
								NAV_ITEM_BASE,
								isSelected({ kind: "pi_package", packageId: pkg.id }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
							)}
							onClick={() => onSelect({ kind: "pi_package", packageId: pkg.id })}
							title={pkg.id}
						>
							<span className="min-w-0 truncate">{pkg.shortLabel}</span>
							<span className="shrink-0 text-micro text-ink-muted tabular-nums">{pkg.count}</span>
						</button>
					))
				)}
			</NavSection>

			{(catalog.hostAgentsCount > 0 || catalog.hostPiAgentCount > 0) && (
				<>
					<div className="h-px bg-line mx-1" />
					<NavSection title="宿主机用户（只读）">
						{catalog.hostAgentsCount > 0 && (
							<button
								type="button"
								className={cn(
									NAV_ITEM_BASE,
									isSelected({ kind: "host_user", root: "agents" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
								)}
								onClick={() => onSelect({ kind: "host_user", root: "agents" })}
								title="~/.agents/skills"
							>
								<span className="min-w-0 truncate">~/.agents/skills</span>
								<span className="shrink-0 text-micro text-ink-muted tabular-nums">
									{catalog.hostAgentsCount}
								</span>
							</button>
						)}
						{catalog.hostPiAgentCount > 0 && (
							<button
								type="button"
								className={cn(
									NAV_ITEM_BASE,
									isSelected({ kind: "host_user", root: "pi_agent" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
								)}
								onClick={() => onSelect({ kind: "host_user", root: "pi_agent" })}
								title="~/.pi/agent/skills"
							>
								<span className="min-w-0 truncate">~/.pi/agent/skills</span>
								<span className="shrink-0 text-micro text-ink-muted tabular-nums">
									{catalog.hostPiAgentCount}
								</span>
							</button>
						)}
					</NavSection>
				</>
			)}
		</nav>
	);
}
