import type { SpecGraphNodeDto } from "@pa/contracts";
import type { ReactNode } from "react";
import { Badge } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { isExpandedByDefault, type SpecTreeItem, specTypeLabel, TASK_SPEC_TYPE } from "./spec-tree.ts";

const INDENT_PX = 12;

function iconPaths(type: string) {
	switch (type) {
		case "goal-and-requirements":
			return (
				<>
					<path d="M2 3.5c2-.8 4-.8 6 .5v9c-2-1.3-4-1.3-6-.5z" />
					<path d="M14 3.5c-2-.8-4-.8-6 .5v9c2-1.3 4-1.3 6-.5z" />
				</>
			);
		case "architecture-design":
			return (
				<>
					<rect x="6" y="1.8" width="4" height="3.2" rx="0.6" />
					<rect x="1.8" y="11" width="4" height="3.2" rx="0.6" />
					<rect x="10.2" y="11" width="4" height="3.2" rx="0.6" />
					<path d="M8 5v3M3.8 11V8h8.4v3" />
				</>
			);
		case "module-design":
			return (
				<>
					<path d="M8 1.8 14 5v6L8 14.2 2 11V5z" />
					<path d="M2 5l6 3.2L14 5M8 8.2v6" />
				</>
			);
		case "submodule-design":
			return (
				<>
					<path d="M8 2 14 5 8 8 2 5z" />
					<path d="M2 8l6 3 6-3M2 11l6 3 6-3" />
				</>
			);
		case TASK_SPEC_TYPE:
			return (
				<>
					<rect x="2.5" y="2" width="11" height="12" rx="1.5" />
					<path d="M5 6l1.2 1.2L8.5 5M5 10.5l1.2 1.2 2.3-2.2M10 6.2h1.5M10 10.7h1.5" />
				</>
			);
		default:
			return (
				<>
					<path d="M4 1.8h5.5L12.5 5v9.2H4z" />
					<path d="M9.5 1.8V5h3" />
				</>
			);
	}
}

export function SpecTypeIcon({ type, className }: { type: string; className?: string }) {
	return (
		<svg
			width="14"
			height="14"
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.4"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			className={cn("shrink-0", type === "goal-and-requirements" ? "text-accent" : "text-ink-secondary", className)}
		>
			{iconPaths(type)}
		</svg>
	);
}

function Chevron({ open }: { open: boolean }) {
	return (
		<svg
			width="10"
			height="10"
			viewBox="0 0 10 10"
			aria-hidden="true"
			className={cn("shrink-0 transition-transform", open && "rotate-90")}
		>
			<path d="M3.5 2 7 5 3.5 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
		</svg>
	);
}

interface SpecTreeProps {
	roots: readonly SpecTreeItem[];
	rootTasks: readonly SpecGraphNodeDto[];
	/** Search result ids (matches + ancestors); everything is expanded while searching. */
	visibleIds: ReadonlySet<string> | null;
	/** Owned by the caller so it survives opening a spec and returning to the tree. */
	expanded: Readonly<Record<string, boolean>>;
	onToggle: (key: string, open: boolean) => void;
	onSelect: (specId: string) => void;
}

/** One-line collapsible Specs tree: chevron, type icon, title; status only when not active. */
export function SpecTree({ roots, rootTasks, visibleIds, expanded, onToggle, onSelect }: SpecTreeProps) {
	const searching = visibleIds !== null;
	const isOpen = (key: string, fallback: boolean) => searching || (expanded[key] ?? fallback);
	const toggle = (key: string, current: boolean) => onToggle(key, !current);

	const nodeRow = (node: SpecGraphNodeDto, depth: number, open: boolean | null) => (
		<div
			key={node.id}
			className="flex items-center rounded-md hover:bg-hover"
			style={{ paddingLeft: depth * INDENT_PX }}
		>
			{open === null ? (
				<span className="w-5 shrink-0" />
			) : (
				<button
					type="button"
					aria-expanded={open}
					aria-label={`${open ? "收起" : "展开"} ${node.title}`}
					className="w-5 h-6 shrink-0 border-0 bg-transparent p-0 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
					onClick={() => toggle(node.id, open)}
				>
					<Chevron open={open} />
				</button>
			)}
			<button
				type="button"
				title={[node.path, node.status, ...node.tags.map((t) => `#${t}`)].join(" · ")}
				className="flex-1 min-w-0 border-0 bg-transparent py-1 pr-2 flex items-center gap-1.5 text-left text-xs text-ink cursor-pointer"
				onClick={() => onSelect(node.id)}
			>
				<SpecTypeIcon type={node.type} />
				<span className="flex-1 min-w-0 truncate">{node.title}</span>
				{node.status !== "active" && (
					<Badge size="xs" tone="neutral">
						{node.status}
					</Badge>
				)}
			</button>
		</div>
	);

	const taskGroup = (ownerKey: string, tasks: readonly SpecGraphNodeDto[], depth: number) => {
		const shown = visibleIds ? tasks.filter((t) => visibleIds.has(t.id)) : tasks;
		if (shown.length === 0) return null;
		const key = `${ownerKey}#tasks`;
		const open = isOpen(key, false);
		return (
			<div key={key} className="flex flex-col">
				<button
					type="button"
					aria-expanded={open}
					className="flex items-center gap-1.5 rounded-md border-0 bg-transparent py-1 pr-2 text-left text-xs text-ink-muted hover:bg-hover hover:text-ink cursor-pointer"
					style={{ paddingLeft: depth * INDENT_PX }}
					onClick={() => toggle(key, open)}
				>
					<span className="w-5 shrink-0 flex items-center justify-center">
						<Chevron open={open} />
					</span>
					<SpecTypeIcon type={TASK_SPEC_TYPE} />
					<span>
						{specTypeLabel(TASK_SPEC_TYPE)} {shown.length}
					</span>
				</button>
				{open && shown.map((task) => nodeRow(task, depth + 1, null))}
			</div>
		);
	};

	const renderItem = (item: SpecTreeItem, depth: number, seen: Set<string>): ReactNode => {
		if (seen.has(item.node.id) || (visibleIds && !visibleIds.has(item.node.id))) return null;
		seen.add(item.node.id);
		const hasChildren = item.children.length > 0 || item.tasks.length > 0;
		const open = hasChildren ? isOpen(item.node.id, isExpandedByDefault(item.node)) : null;
		return (
			<div key={item.node.id} className="flex flex-col">
				{nodeRow(item.node, depth, open)}
				{open && (
					<>
						{item.children.map((child) => renderItem(child, depth + 1, seen))}
						{taskGroup(item.node.id, item.tasks, depth + 1)}
					</>
				)}
			</div>
		);
	};

	const seen = new Set<string>();
	return (
		<section className="flex flex-col" aria-label="Specs 层级树">
			{roots.map((item) => renderItem(item, 0, seen))}
			{taskGroup("root", rootTasks, 0)}
		</section>
	);
}
