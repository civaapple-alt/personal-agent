import { useMemo } from "react";
import type { BoardMemberDto, BoardPostSummaryDto } from "../../api.ts";
import { type BoardMentionGraphNode, buildBoardMentionGraph } from "../../hooks/useMatterBoard.ts";
import { EmptyState, Select } from "../../primitives/index.ts";
import type { BoardRoundFilterId, BoardRoundOption } from "../../utils/boardRounds.ts";
import { cn } from "../../utils/cn.ts";

interface BoardMentionGraphProps {
	members: readonly BoardMemberDto[];
	posts: readonly BoardPostSummaryDto[];
	roundFilter: BoardRoundFilterId;
	roundOptions: readonly BoardRoundOption[];
	onRoundFilterChange: (round: BoardRoundFilterId) => void;
	hideInactive: boolean;
	/** Lead-mode matters have no Board coordinator, so the virtual placeholder node is left out. */
	omitVirtualCoordinator: boolean;
	/** The matter's real lead: in Lead mode it becomes the graph root instead of a virtual Coordinator. */
	lead: { agentId: string; displayName: string; status?: BoardMentionGraphNode["status"] } | null;
	participants: readonly { agentId: string; displayName: string; active: boolean }[];
	onToggleHideInactive: () => void;
	onSelectAgent: (agentId: string) => void;
}

const EDGE_COLOR_VAR: Record<"normal" | "rework" | "pass" | "escalate" | "inconclusive" | "mixed", string> = {
	normal: "var(--border-strong)",
	rework: "var(--warn-border)",
	pass: "var(--accent)",
	escalate: "var(--danger-text)",
	inconclusive: "var(--text-secondary)",
	mixed: "var(--text-secondary)",
};

const EDGE_TONE_LABEL = {
	normal: "普通",
	rework: "打回",
	pass: "通过",
	escalate: "升级",
	inconclusive: "无结论",
} as const;

/** Renders a lightweight interactive SVG `@mention` interaction graph for the active matter board. */
export function BoardMentionGraph({
	members,
	posts,
	roundFilter,
	roundOptions,
	onRoundFilterChange,
	hideInactive,
	omitVirtualCoordinator,
	lead,
	participants,
	onToggleHideInactive,
	onSelectAgent,
}: BoardMentionGraphProps) {
	const graph = useMemo(
		() => buildBoardMentionGraph(members, posts, { hideInactive, omitVirtualCoordinator, lead, participants }),
		[members, posts, hideInactive, omitVirtualCoordinator, lead, participants],
	);

	const nodeMap = useMemo(() => new Map(graph.nodes.map((node) => [node.agentId, node])), [graph.nodes]);

	return (
		<div className="flex flex-col gap-2.5">
			<Select
				size="sm"
				aria-label="按对话轮次筛选关系图"
				value={roundFilter}
				onChange={(event) => onRoundFilterChange(event.target.value as BoardRoundFilterId)}
			>
				{roundOptions.map((option) => (
					<option key={option.id} value={option.id}>
						{option.label}
					</option>
				))}
			</Select>
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="text-micro text-ink-muted">
					箭头数字为当前轮次范围内的板帖提及数。选择节点可查看相关板帖；图较宽时可左右滚动。
				</span>
				<button
					type="button"
					className={cn(
						"border rounded-pill px-2.5 py-0.5 text-micro cursor-pointer transition-colors",
						hideInactive
							? "border-accent bg-accent-soft text-accent font-semibold"
							: "border-line bg-stage text-ink-secondary font-medium hover:border-line-strong hover:text-ink",
					)}
					aria-pressed={hideInactive}
					onClick={onToggleHideInactive}
				>
					隐藏非活跃及历史成员
				</button>
			</div>

			{graph.nodes.length === 0 || (roundFilter !== "all" && posts.length === 0) ? (
				<EmptyState compact title={roundFilter === "all" ? "暂无看板关系数据。" : "当前轮次暂无关系数据。"} />
			) : (
				<section
					aria-label="团队 @mention 协作关系图"
					className="border border-line rounded-md bg-subtle p-2 overflow-x-auto"
				>
					<svg
						className="block max-w-none"
						width={graph.width}
						height={graph.height}
						viewBox={`0 0 ${graph.width} ${graph.height}`}
					>
						<title>团队 @mention 协作关系图</title>
						<defs>
							<marker
								id="board-arrow-normal"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--border-strong)" />
							</marker>
							<marker
								id="board-arrow-rework"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--warn-border)" />
							</marker>
							<marker
								id="board-arrow-pass"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" />
							</marker>
							<marker
								id="board-arrow-escalate"
								viewBox="0 0 10 10"
								refX="8"
								refY="5"
								markerWidth="6"
								markerHeight="6"
								orient="auto-start-reverse"
							>
								<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--danger-text)" />
							</marker>
						</defs>

						{graph.edges.map((edge) => {
							const src = nodeMap.get(edge.from);
							const dst = nodeMap.get(edge.to);
							if (!src || !dst) return null;
							const dx = dst.x - src.x;
							const dy = dst.y - src.y;
							const dist = Math.hypot(dx, dy) || 1;
							const ux = dx / dist;
							const uy = dy / dist;
							const reverseExists = graph.edges.some(
								(other) => other.from === edge.to && other.to === edge.from,
							);
							const offset = reverseExists ? 12 : 0;
							const nx = -uy * offset;
							const ny = ux * offset;
							const edgeDistance = Math.min(56 / Math.abs(ux), 20 / Math.abs(uy)) + 3;
							const x1 = src.x + ux * edgeDistance + nx;
							const y1 = src.y + uy * edgeDistance + ny;
							const x2 = dst.x - ux * edgeDistance + nx;
							const y2 = dst.y - uy * edgeDistance + ny;
							const cx = (x1 + x2) / 2 + nx * 1.4;
							const cy = (y1 + y2) / 2 + ny * 1.4;
							const strokeWidth = Math.min(4, 1.4 + edge.count * 0.5);
							return (
								<g key={`${edge.from}->${edge.to}`}>
									<title>{`${edge.from} → ${edge.to}：${edge.count} 条（${Object.entries(edge.toneCounts)
										.map(
											([tone, count]) => `${EDGE_TONE_LABEL[tone as keyof typeof EDGE_TONE_LABEL]} ${count}`,
										)
										.join("、")}）`}</title>
									<path
										d={`M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`}
										stroke={EDGE_COLOR_VAR[edge.tone]}
										strokeWidth={strokeWidth}
										strokeDasharray={
											edge.tone === "mixed" ? "6 3" : edge.tone === "inconclusive" ? "2 3" : undefined
										}
										fill="none"
										markerEnd={`url(#board-arrow-${edge.tone === "mixed" || edge.tone === "inconclusive" ? "normal" : edge.tone})`}
									/>
									<text
										x={cx}
										y={cy - 4}
										textAnchor="middle"
										fontSize={10}
										fontWeight={600}
										fill="var(--text-secondary)"
									>
										{edge.count}
									</text>
								</g>
							);
						})}

						{graph.nodes.map((node) => {
							const isRetired = node.status === "retired" || node.status === "stopped";
							const isHistorical = node.status === "historical";
							const boxStroke =
								node.status === "working"
									? "var(--accent)"
									: node.status === "blocked_human"
										? "var(--warn-border)"
										: "var(--border-strong)";
							const boxStrokeWidth = node.status === "working" || node.status === "blocked_human" ? 2 : 1.5;
							return (
								// biome-ignore lint/a11y/useSemanticElements: SVG graph nodes require an interactive g element.
								<g
									key={node.agentId}
									transform={`translate(${node.x}, ${node.y})`}
									className={cn(
										"board-graph-node cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
										isRetired && "opacity-50",
									)}
									role="button"
									tabIndex={0}
									aria-label={`查看 @${node.agentId} 的板帖${node.status === "historical" ? "（历史参与者）" : ""}`}
									onClick={() => onSelectAgent(node.agentId)}
									onKeyDown={(event) => {
										if (event.key === "Enter" || event.key === " ") {
											event.preventDefault();
											onSelectAgent(node.agentId);
										}
									}}
								>
									<title>{`${node.displayName} · @${node.agentId}${node.status === "historical" ? " · 历史参与者" : ""}`}</title>
									<rect
										x={-56}
										y={-20}
										width={112}
										height={40}
										rx={12}
										fill="var(--bg-card)"
										stroke={boxStroke}
										strokeWidth={boxStrokeWidth}
										strokeDasharray={isRetired || isHistorical ? "4 3" : undefined}
									/>
									<foreignObject x={-52} y={-17} width={104} height={34} pointerEvents="none">
										<div className="flex flex-col items-center text-center">
											<span className="block w-full truncate text-micro font-semibold text-ink">
												{node.displayName}
											</span>
											<span className="block w-full truncate text-micro font-mono text-ink-muted">
												{isHistorical ? "历史 · " : ""}@{node.agentId} · {node.postCount}帖
											</span>
										</div>
									</foreignObject>
								</g>
							);
						})}
					</svg>
				</section>
			)}

			{graph.nodes.length > 0 && (
				<div className="board-graph-node-filters flex items-center flex-wrap gap-1.5">
					<span className="text-micro text-ink-muted">直达板帖：</span>
					{graph.nodes.map((node) => (
						<button
							key={node.agentId}
							type="button"
							className="max-w-full truncate border border-line bg-stage text-ink-secondary rounded-pill px-2.5 py-0.5 text-micro font-medium cursor-pointer transition-colors hover:border-line-strong hover:text-ink"
							title={`@${node.agentId}`}
							onClick={() => onSelectAgent(node.agentId)}
						>
							@{node.agentId}
						</button>
					))}
				</div>
			)}

			<div className="flex flex-wrap gap-2.5 text-micro text-ink-secondary">
				<span className="inline-flex items-center gap-1.5">
					<span className="inline-block w-3 h-0.5 bg-line-strong" aria-hidden="true" />
					普通 @mention
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span className="inline-block w-3 h-0.5 bg-warn-border" aria-hidden="true" />
					验收打回
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span className="inline-block w-3 h-0.5 bg-accent" aria-hidden="true" />
					验收通过
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span className="inline-block w-3 h-0.5 bg-danger-text" aria-hidden="true" />
					升级 / @monitor
				</span>
				<span>点线：无结论 · 虚线：多种结果（悬停连线查看数量）</span>
			</div>
		</div>
	);
}
