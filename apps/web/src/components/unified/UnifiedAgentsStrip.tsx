import { Badge } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import type { AgentStripItem } from "./agent-strip-items.ts";

interface UnifiedAgentsStripProps {
	isProject: boolean;
	agents: AgentStripItem[];
	open: boolean;
	onToggle: () => void;
	onSelectAgentTab: (name: string) => void;
}

/** Collapsible Agents strip docked above the composer; clicking an agent opens its tab. */
export function UnifiedAgentsStrip({ isProject, agents, open, onToggle, onSelectAgentTab }: UnifiedAgentsStripProps) {
	const runningCount = agents.filter((agent) => agent.running).length;
	const toggle = (
		<button
			type="button"
			className="border-0 bg-transparent p-0 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
			aria-expanded={open}
			onClick={onToggle}
		>
			<span aria-hidden="true">{open ? "▾" : "▸"}</span>
			<span>Agents</span>
			<Badge size="xs" tone="neutral">
				{agents.length}
			</Badge>
			{runningCount > 0 && (
				<Badge size="xs" tone="info">
					运行中 {runningCount}
				</Badge>
			)}
		</button>
	);
	if (!open) {
		return (
			<section aria-label="活跃 Agents 状态条" className="mx-4 mb-2 flex shrink-0">
				<div className="rounded-pill border border-line bg-surface px-2.5 py-1">{toggle}</div>
			</section>
		);
	}
	return (
		<section
			aria-label="活跃 Agents 状态条"
			className="mx-4 mb-2 rounded-lg border border-line bg-surface px-3 py-1.5 flex flex-col gap-1.5 shrink-0"
		>
			<div className="flex items-center justify-between gap-2">
				{toggle}
				<span className="text-micro text-ink-muted">
					{isProject ? "点击打开子 Tab 直连或纠偏" : "点击打开子代理标签（只读）"}
				</span>
			</div>
			<div className="flex items-center gap-1 flex-wrap pt-0.5 max-h-[3.5rem] overflow-y-auto overscroll-contain">
				{agents.length === 0 ? (
					<span className="text-micro text-ink-muted">
						尚未拉起子 Agent（由 Main Agent 按需调用 invoke_subagent）
					</span>
				) : (
					agents.map((agent) => (
						<button
							key={agent.instanceName}
							type="button"
							title={`${agent.title}${agent.running ? " · 运行中" : ""}`}
							aria-label={`@${agent.instanceName}${agent.running ? "（运行中）" : ""}`}
							className="border border-line rounded-pill bg-stage px-2 py-0.5 text-micro text-ink hover:border-accent-border cursor-pointer inline-flex items-center gap-1.5"
							onClick={() => onSelectAgentTab(agent.instanceName)}
						>
							<span
								aria-hidden="true"
								className={cn(
									"size-1.5 rounded-full shrink-0",
									agent.running ? "bg-accent animate-pulse" : "bg-ink-muted opacity-50",
								)}
							/>
							<span className="font-medium">@{agent.instanceName}</span>
						</button>
					))
				)}
			</div>
		</section>
	);
}
