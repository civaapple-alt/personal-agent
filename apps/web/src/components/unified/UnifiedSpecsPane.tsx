import type { SpecDocumentDto, SpecGraphNodeDto, SpecGraphResponseDto } from "@pa/contracts";
import { type ReactElement, useCallback, useEffect, useMemo, useState } from "react";
import {
	fetchProjectSpecDocument,
	fetchProjectSpecs,
	fetchWorkspaceSpecDocument,
	fetchWorkspaceSpecs,
} from "../../api/unified.ts";
import { MarkdownView } from "../../MarkdownView.tsx";
import { Badge, Button, Input } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";

interface UnifiedSpecsPaneProps {
	/** When null, load Specs by `workspaceId` only (non-Project repo chat). */
	projectId: string | null;
	workspaceId: string | null;
	refreshToken: number;
	onTriggerSetup?: () => void;
}

interface SpecTreeItem {
	node: SpecGraphNodeDto;
	children: SpecTreeItem[];
}

function specTypeBadge(type: string): string {
	switch (type) {
		case "goal-and-requirements":
			return "MAIN SPEC";
		case "architecture-design":
			return "ARCH";
		case "module-design":
			return "MODULE";
		case "submodule-design":
			return "SUBMODULE";
		case "task-spec":
			return "TASK";
		default:
			return type.toUpperCase();
	}
}

function buildSpecTree(nodes: readonly SpecGraphNodeDto[]): SpecTreeItem[] {
	const byId = new Map<string, SpecTreeItem>();
	for (const node of nodes) {
		byId.set(node.id, { node, children: [] });
	}
	const roots: SpecTreeItem[] = [];
	for (const node of nodes) {
		const item = byId.get(node.id)!;
		if (node.parent && node.parent !== node.id && byId.has(node.parent)) {
			byId.get(node.parent)!.children.push(item);
		} else {
			roots.push(item);
		}
	}
	return roots;
}

function renderTreeRows(
	items: readonly SpecTreeItem[],
	depth: number,
	onSelect: (specId: string) => void,
	visited: Set<string>,
): ReactElement[] {
	const rows: ReactElement[] = [];
	for (const item of items) {
		if (visited.has(item.node.id)) continue;
		visited.add(item.node.id);
		const padClass = depth === 0 ? "pl-2.5" : depth === 1 ? "pl-5" : "pl-7";
		rows.push(
			<button
				key={item.node.id}
				type="button"
				className={cn(
					"w-full text-left rounded-md border border-line bg-stage pr-2.5 py-2 flex flex-col gap-1 hover:border-accent-border cursor-pointer",
					padClass,
				)}
				onClick={() => onSelect(item.node.id)}
			>
				<div className="flex items-center justify-between gap-1.5">
					<strong className="text-xs text-ink truncate">{item.node.title}</strong>
					<Badge size="xs" tone={item.node.type === "goal-and-requirements" ? "accent" : "neutral"}>
						{specTypeBadge(item.node.type)}
					</Badge>
				</div>
				<div className="flex items-center justify-between gap-1.5 text-micro text-ink-muted">
					<span className="truncate">{item.node.path}</span>
					<Badge size="xs" tone="neutral">
						{item.node.status}
					</Badge>
				</div>
			</button>,
		);
		if (item.children.length > 0) {
			rows.push(...renderTreeRows(item.children, depth + 1, onSelect, visited));
		}
	}
	return rows;
}

/** Right-pane pure read-only Specs Graph viewer for UnifiedProjectView (P-1008 S3). */
export function UnifiedSpecsPane({ projectId, workspaceId, refreshToken, onTriggerSetup }: UnifiedSpecsPaneProps) {
	const [data, setData] = useState<SpecGraphResponseDto | null>(null);
	const [selectedSpecId, setSelectedSpecId] = useState<string | null>(null);
	const [selectedDoc, setSelectedDoc] = useState<SpecDocumentDto | null>(null);
	const [query, setQuery] = useState("");
	const [loading, setLoading] = useState(false);
	const [docLoading, setDocLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const loadGraph = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = projectId
				? await fetchProjectSpecs(projectId, workspaceId)
				: workspaceId
					? await fetchWorkspaceSpecs(workspaceId)
					: null;
			if (!res) {
				setData(null);
				setError("未绑定代码工作区，无法加载 Specs");
			} else {
				setData(res);
			}
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [projectId, workspaceId]);

	useEffect(() => {
		void loadGraph();
	}, [loadGraph, refreshToken]);

	useEffect(() => {
		if (!selectedSpecId) {
			setSelectedDoc(null);
			return;
		}
		let cancelled = false;
		setDocLoading(true);
		const loader = projectId
			? fetchProjectSpecDocument(projectId, selectedSpecId, workspaceId)
			: workspaceId
				? fetchWorkspaceSpecDocument(workspaceId, selectedSpecId)
				: Promise.reject(new Error("未绑定代码工作区"));
		void loader
			.then((res) => {
				if (!cancelled) setSelectedDoc(res.spec);
			})
			.catch((err: unknown) => {
				if (!cancelled) setError(err instanceof Error ? err.message : String(err));
			})
			.finally(() => {
				if (!cancelled) setDocLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [projectId, selectedSpecId, workspaceId, refreshToken]);

	const filteredNodes = useMemo(() => {
		const nodes = data?.nodes ?? [];
		const q = query.trim().toLowerCase();
		if (!q) return nodes;
		return nodes.filter(
			(n) =>
				n.id.toLowerCase().includes(q) ||
				n.title.toLowerCase().includes(q) ||
				n.path.toLowerCase().includes(q) ||
				n.tags.some((t) => t.toLowerCase().includes(q)),
		);
	}, [data?.nodes, query]);

	const treeRoots = useMemo(() => buildSpecTree(filteredNodes), [filteredNodes]);

	if (selectedSpecId) {
		return (
			<div className="flex-1 min-h-0 flex flex-col overflow-hidden">
				<div className="px-3 py-2 border-b border-line bg-surface flex items-center justify-between gap-2 shrink-0">
					<button
						type="button"
						className="border-0 bg-transparent p-0 text-xs text-accent hover:underline cursor-pointer"
						onClick={() => setSelectedSpecId(null)}
					>
						← 返回规格图谱（{data?.nodes.length ?? 0}）
					</button>
					<Button size="xs" variant="secondary" disabled={docLoading} onClick={() => void loadGraph()}>
						刷新
					</Button>
				</div>
				<div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-3">
					{docLoading && !selectedDoc ? (
						<p className="m-0 text-xs text-ink-muted">正在加载规格文档…</p>
					) : selectedDoc ? (
						<>
							<div className="flex flex-col gap-1.5 border-b border-line pb-2.5">
								<div className="flex items-center justify-between gap-1.5">
									<strong className="text-sm text-ink break-words">{selectedDoc.title}</strong>
									<Badge size="xs" tone="accent">
										{specTypeBadge(selectedDoc.type)}
									</Badge>
								</div>
								<div className="flex items-center gap-1.5 flex-wrap text-micro text-ink-muted">
									<span>{selectedDoc.path}</span>
									<Badge size="xs" tone="neutral">
										{selectedDoc.status}
									</Badge>
									{selectedDoc.parent && <span>parent: {selectedDoc.parent}</span>}
								</div>
							</div>
							<MarkdownView content={selectedDoc.body || "（无正文）"} />
						</>
					) : (
						<p className="m-0 text-xs text-danger-text">{error || "未找到该 Spec 节点"}</p>
					)}
				</div>
			</div>
		);
	}

	return (
		<div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-3.5 gap-3">
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5">
					<h2 className="m-0 text-xs font-semibold text-ink">规格图谱（只读）</h2>
					<Badge size="xs" tone="neutral">
						{data?.nodes.length ?? 0}
					</Badge>
				</div>
				<Button size="xs" variant="secondary" disabled={loading} onClick={() => void loadGraph()}>
					{loading ? "加载中…" : "刷新"}
				</Button>
			</div>

			{error && <p className="m-0 text-xs text-danger-text">{error}</p>}

			{data && data.validationIssues.length > 0 && (
				<div className="rounded-md border border-line bg-subtle px-2.5 py-2 text-micro text-danger-text">
					检测到 {data.validationIssues.length} 处 Spec 图一致性问题，可让 Agent 运行 <code>spec_validate</code>{" "}
					修复。
				</div>
			)}

			{!data ? (
				<p className="m-0 text-micro text-ink-muted">{loading ? "正在扫描工作区规格图谱…" : "暂无数据"}</p>
			) : !data.workspaceId ? (
				<div className="rounded-md border border-line bg-stage p-3 flex flex-col gap-1.5">
					<strong className="text-xs text-ink">未绑定代码工作区</strong>
					<p className="m-0 text-micro text-ink-muted">
						Specs 面向已绑定 Git 代码仓库的分形 <code>SPEC.md</code>{" "}
						图谱；非代码方案与跨项目交付请使用「资料空间（Spaces）」。
					</p>
				</div>
			) : !data.hasDurableSpecs ? (
				<div className="rounded-md border border-line bg-stage p-3 flex flex-col gap-2">
					<strong className="text-xs text-ink">当前工作区尚无持久 Spec</strong>
					<p className="m-0 text-micro text-ink-muted">
						工作区「{data.workspaceName ?? data.workspaceId}」尚未建立 <code>goal-and-requirements.md</code>{" "}
						或模块 <code>SPEC.md</code>。可一键启动建图工作流，由 Agent 引导起盘或原地收编已有文档。
					</p>
					{onTriggerSetup && (
						<Button size="xs" variant="primary" onClick={onTriggerSetup}>
							初始化项目规格（/skill:pa-setting-up-a-project）
						</Button>
					)}
				</div>
			) : (
				<>
					<Input
						aria-label="搜索规格节点"
						placeholder="按标题、ID、路径或标签搜索…"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
					{filteredNodes.length === 0 ? (
						<p className="m-0 text-micro text-ink-muted">无匹配的规格节点</p>
					) : (
						<section className="flex flex-col gap-1.5" aria-label="Specs 层级树">
							{renderTreeRows(treeRoots, 0, setSelectedSpecId, new Set())}
						</section>
					)}
				</>
			)}
		</div>
	);
}
