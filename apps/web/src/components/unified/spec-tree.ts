import type { SpecGraphNodeDto } from "@pa/contracts";

export interface SpecTreeItem {
	node: SpecGraphNodeDto;
	children: SpecTreeItem[];
	/** `task-spec` children, shown as one collapsed「任务 N」group. */
	tasks: SpecGraphNodeDto[];
}

export const TASK_SPEC_TYPE = "task-spec";

const TYPE_LABELS: Record<string, string> = {
	"goal-and-requirements": "目标",
	"architecture-design": "架构",
	"module-design": "模块",
	"submodule-design": "子模块",
	[TASK_SPEC_TYPE]: "任务",
};

export function specTypeLabel(type: string): string {
	return TYPE_LABELS[type] ?? type;
}

/** Goal and architecture start expanded so modules are visible; deeper levels start collapsed. */
export function isExpandedByDefault(node: SpecGraphNodeDto): boolean {
	return node.type === "goal-and-requirements" || node.type === "architecture-design";
}

/** Parent links become children; task specs attach to their parent's `tasks`, orphans to `rootTasks`. */
export function buildSpecTree(nodes: readonly SpecGraphNodeDto[]): {
	roots: SpecTreeItem[];
	rootTasks: SpecGraphNodeDto[];
} {
	const byId = new Map<string, SpecTreeItem>();
	for (const node of nodes) {
		if (node.type !== TASK_SPEC_TYPE) byId.set(node.id, { node, children: [], tasks: [] });
	}
	const roots: SpecTreeItem[] = [];
	const rootTasks: SpecGraphNodeDto[] = [];
	const attachedTo = new Map<string, string>();
	for (const node of nodes) {
		const parent = node.parent && node.parent !== node.id ? byId.get(node.parent) : undefined;
		if (node.type === TASK_SPEC_TYPE) {
			if (parent) parent.tasks.push(node);
			else rootTasks.push(node);
			continue;
		}
		const item = byId.get(node.id)!;
		if (parent && !createsCycle(node.id, parent.node.id, attachedTo)) {
			parent.children.push(item);
			attachedTo.set(node.id, parent.node.id);
		} else {
			roots.push(item);
		}
	}
	return { roots, rootTasks };
}

function createsCycle(childId: string, parentId: string, attachedTo: ReadonlyMap<string, string>): boolean {
	const seen = new Set<string>();
	for (let cur: string | undefined = parentId; cur && !seen.has(cur); cur = attachedTo.get(cur)) {
		if (cur === childId) return true;
		seen.add(cur);
	}
	return false;
}

export function specMatches(node: SpecGraphNodeDto, query: string): boolean {
	const q = query.trim().toLowerCase();
	if (!q) return true;
	return (
		node.id.toLowerCase().includes(q) ||
		node.title.toLowerCase().includes(q) ||
		node.path.toLowerCase().includes(q) ||
		node.tags.some((t) => t.toLowerCase().includes(q))
	);
}

/** Ids to show for a search: every match plus its ancestors (null when not searching). */
export function visibleSpecIds(nodes: readonly SpecGraphNodeDto[], query: string): Set<string> | null {
	if (!query.trim()) return null;
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const visible = new Set<string>();
	for (const node of nodes) {
		if (!specMatches(node, query)) continue;
		let cur: SpecGraphNodeDto | undefined = node;
		while (cur && !visible.has(cur.id)) {
			visible.add(cur.id);
			cur = cur.parent ? byId.get(cur.parent) : undefined;
		}
	}
	return visible;
}
