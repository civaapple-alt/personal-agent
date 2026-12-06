import type { UnifiedBoardMemberDto } from "../../api/unified.ts";
import { Badge } from "../../primitives/index.ts";
import { classifyToolBoundary } from "./unified-links.ts";

interface UnifiedAgentsStripProps {
	boardMembers: UnifiedBoardMemberDto[];
	open: boolean;
	onToggle: () => void;
	onSelectAgentTab: (name: string) => void;
}

/** Collapsible Project Agents status strip docked above the composer. */
export function UnifiedAgentsStrip({ boardMembers, open, onToggle, onSelectAgentTab }: UnifiedAgentsStripProps) {
	return (
		<section
			aria-label="活跃 Agents 状态条"
			className="mx-4 mb-2 rounded-lg border border-line bg-surface px-3 py-1.5 flex flex-col gap-1.5 shrink-0"
		>
			<button
				type="button"
				className="w-full border-0 bg-transparent p-0 flex items-center justify-between text-xs text-ink-secondary hover:text-ink cursor-pointer"
				aria-expanded={open}
				onClick={onToggle}
			>
				<span className="inline-flex items-center gap-1.5 font-medium">
					<span aria-hidden="true">{open ? "▾" : "▸"}</span>
					<span>Agents</span>
					<Badge size="xs" tone="neutral">
						{boardMembers.length}
					</Badge>
				</span>
				<span className="text-micro text-ink-muted">点击切换子 Tab 直连或纠偏</span>
			</button>
			{open && (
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
									onClick={() => onSelectAgentTab(member.instanceName)}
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
	);
}
