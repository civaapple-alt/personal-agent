import { cn } from "../utils/cn.ts";
import { formatPiSourceLabel, type GroupedManagedSkills, type SkillsNavSelection } from "./skillsTrustUtils.ts";

const NAV_ITEM_BASE =
	"flex items-center justify-between gap-2 w-full px-2.5 py-1.5 rounded-sm text-xs text-left cursor-pointer transition-colors border-l-2 focus-visible:outline-2 focus-visible:outline-accent";
const NAV_ITEM_ACTIVE = "bg-subtle text-ink font-semibold border-accent";
const NAV_ITEM_IDLE = "bg-transparent text-ink-secondary border-transparent hover:bg-subtle hover:text-ink";

interface SkillsTrustNavProps {
	selection: SkillsNavSelection;
	onSelect: (selection: SkillsNavSelection) => void;
	managedCount: number;
	groupedManaged: GroupedManagedSkills;
	builtinCount: number;
	builtinSources: Array<[string, number]>;
	piNativeCount: number;
	piSources: Array<[string, number]>;
}

/** Left sidebar navigation for the Skills & Trust panel: PA-managed scopes plus read-only Pi sources. */
export function SkillsTrustNav({
	selection,
	onSelect,
	managedCount,
	groupedManaged,
	builtinCount,
	builtinSources,
	piNativeCount,
	piSources,
}: SkillsTrustNavProps) {
	const isSelected = (candidate: SkillsNavSelection): boolean => {
		if (selection.kind !== candidate.kind) return false;
		if (selection.kind === "managed_scope" && candidate.kind === "managed_scope") {
			return selection.scope === candidate.scope && selection.scopeId === candidate.scopeId;
		}
		if (selection.kind === "builtin_source" && candidate.kind === "builtin_source") {
			return selection.source === candidate.source;
		}
		if (selection.kind === "pi_source" && candidate.kind === "pi_source") {
			return selection.source === candidate.source;
		}
		return true;
	};

	return (
		<nav
			aria-label="技能范围与来源导航"
			className="lg:sticky lg:top-3 flex flex-col gap-3 pb-3 lg:pb-0 lg:pr-3 border-b lg:border-b-0 lg:border-r border-line lg:max-h-[calc(100vh-180px)] overflow-y-auto"
		>
			<div className="flex flex-col gap-0.5">
				<div className="text-micro font-semibold text-ink-muted px-2 pt-0.5 pb-1">PA 托管 · 信任四步</div>
				<button
					type="button"
					className={cn(NAV_ITEM_BASE, isSelected({ kind: "managed_all" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}
					onClick={() => onSelect({ kind: "managed_all" })}
				>
					<span className="min-w-0 truncate">全部托管技能</span>
					<span className="shrink-0 text-micro text-ink-muted tabular-nums">{managedCount}</span>
				</button>
			</div>

			<div className="flex flex-col gap-0.5">
				<div className="text-micro font-semibold text-ink-muted px-2 pt-0.5 pb-1">工作区技能</div>
				{groupedManaged.workspaces.length === 0 ? (
					<div className="px-2.5 py-1 text-micro text-ink-muted">暂无可见工作区</div>
				) : (
					groupedManaged.workspaces.map((ws) => (
						<button
							key={ws.scopeId}
							type="button"
							className={cn(
								NAV_ITEM_BASE,
								isSelected({ kind: "managed_scope", scope: "workspace", scopeId: ws.scopeId })
									? NAV_ITEM_ACTIVE
									: NAV_ITEM_IDLE,
							)}
							onClick={() => onSelect({ kind: "managed_scope", scope: "workspace", scopeId: ws.scopeId })}
							title={ws.label}
						>
							<span className="min-w-0 truncate">{ws.label}</span>
							<span className="shrink-0 text-micro text-ink-muted tabular-nums">{ws.count}</span>
						</button>
					))
				)}
			</div>

			<div className="flex flex-col gap-0.5">
				<div className="text-micro font-semibold text-ink-muted px-2 pt-0.5 pb-1">组织技能</div>
				{groupedManaged.orgs.length === 0 ? (
					<div className="px-2.5 py-1 text-micro text-ink-muted">暂无可见组织</div>
				) : (
					groupedManaged.orgs.map((org) => (
						<button
							key={org.scopeId}
							type="button"
							className={cn(
								NAV_ITEM_BASE,
								isSelected({ kind: "managed_scope", scope: "org", scopeId: org.scopeId })
									? NAV_ITEM_ACTIVE
									: NAV_ITEM_IDLE,
							)}
							onClick={() => onSelect({ kind: "managed_scope", scope: "org", scopeId: org.scopeId })}
							title={org.label}
						>
							<span className="min-w-0 truncate">{org.label}</span>
							<span className="shrink-0 text-micro text-ink-muted tabular-nums">{org.count}</span>
						</button>
					))
				)}
			</div>

			<div className="flex flex-col gap-0.5">
				<div className="text-micro font-semibold text-ink-muted px-2 pt-0.5 pb-1">个人 / 全局</div>
				<button
					type="button"
					className={cn(
						NAV_ITEM_BASE,
						isSelected({ kind: "managed_scope", scope: "personal" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
					)}
					onClick={() => onSelect({ kind: "managed_scope", scope: "personal" })}
				>
					<span className="min-w-0 truncate">个人技能</span>
					<span className="shrink-0 text-micro text-ink-muted tabular-nums">{groupedManaged.personalCount}</span>
				</button>
				<button
					type="button"
					className={cn(
						NAV_ITEM_BASE,
						isSelected({ kind: "managed_scope", scope: "global" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
					)}
					onClick={() => onSelect({ kind: "managed_scope", scope: "global" })}
				>
					<span className="min-w-0 truncate">平台全局</span>
					<span className="shrink-0 text-micro text-ink-muted tabular-nums">{groupedManaged.globalCount}</span>
				</button>
			</div>

			<div className="h-px bg-line mx-1" />

			<div className="flex flex-col gap-0.5">
				<div className="text-micro font-semibold text-ink-muted px-2 pt-0.5 pb-1">PA 内置技能（只读）</div>
				<button
					type="button"
					className={cn(NAV_ITEM_BASE, isSelected({ kind: "builtin_all" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}
					onClick={() => onSelect({ kind: "builtin_all" })}
				>
					<span className="min-w-0 truncate">全部内置技能</span>
					<span className="shrink-0 text-micro text-ink-muted tabular-nums">{builtinCount}</span>
				</button>
				{builtinSources.map(([src, count]) => (
					<button
						key={src}
						type="button"
						className={cn(
							NAV_ITEM_BASE,
							isSelected({ kind: "builtin_source", source: src }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
						)}
						onClick={() => onSelect({ kind: "builtin_source", source: src })}
						title={src}
					>
						<span className="min-w-0 truncate">{formatPiSourceLabel(src)}</span>
						<span className="shrink-0 text-micro text-ink-muted tabular-nums">{count}</span>
					</button>
				))}
			</div>

			<div className="h-px bg-line mx-1" />

			<div className="flex flex-col gap-0.5">
				<div className="text-micro font-semibold text-ink-muted px-2 pt-0.5 pb-1">Pi 原生发现（只读）</div>
				<button
					type="button"
					className={cn(NAV_ITEM_BASE, isSelected({ kind: "pi_all" }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}
					onClick={() => onSelect({ kind: "pi_all" })}
				>
					<span className="min-w-0 truncate">全部 Pi 原生</span>
					<span className="shrink-0 text-micro text-ink-muted tabular-nums">{piNativeCount}</span>
				</button>
				{piSources.map(([src, count]) => (
					<button
						key={src}
						type="button"
						className={cn(
							NAV_ITEM_BASE,
							isSelected({ kind: "pi_source", source: src }) ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
						)}
						onClick={() => onSelect({ kind: "pi_source", source: src })}
						title={src}
					>
						<span className="min-w-0 truncate">{formatPiSourceLabel(src)}</span>
						<span className="shrink-0 text-micro text-ink-muted tabular-nums">{count}</span>
					</button>
				))}
			</div>
		</nav>
	);
}
