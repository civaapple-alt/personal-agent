/**
 * Content grep with metadata filters and bounded graph slicing (subtree, ancestors, neighbors).
 * Zero external dependencies.
 */

import { isFinishedTaskSpec, type SpecGraph, type SpecNode } from "./graph.ts";

export interface SpecMetadataFilter {
	type?: string;
	status?: string;
	tag?: string;
	parent?: string;
}

export interface GrepSpecsOptions extends SpecMetadataFilter {
	pattern: string;
	caseSensitive?: boolean;
	offset?: number;
	limit?: number;
	maxBytes?: number;
}

export interface SpecGrepMatch {
	specId: string;
	path: string;
	title: string;
	line: number;
	text: string;
}

export interface GrepSpecsResult {
	matches: SpecGrepMatch[];
	totalMatched: number;
	offset: number;
	hasMore: boolean;
	nextOffset: number | null;
}

export type GraphSliceMode = "subtree" | "ancestors" | "neighbors";

export interface SliceGraphOptions {
	id?: string;
	mode?: GraphSliceMode;
	depth?: number;
	includeDoneTasks?: boolean;
}

export interface SpecGraphSliceEdge {
	from: string;
	to: string;
	kind: "parent" | "depends-on" | "references" | "implements";
}

export interface SpecGraphSliceResult {
	rootId: string | null;
	mode: GraphSliceMode;
	depth: number;
	nodes: Array<{
		id: string;
		type: string;
		status: string;
		title: string;
		path: string;
		parent?: string;
		depth: number;
	}>;
	edges: SpecGraphSliceEdge[];
}

/** Check whether a spec node matches optional metadata filters (finished task-specs hidden unless `type: "task-spec"`). */
export function matchesFilters(node: SpecNode, filter: SpecMetadataFilter): boolean {
	if (isFinishedTaskSpec(node) && filter.type !== "task-spec") {
		return false;
	}
	if (filter.type && node.type !== filter.type) return false;
	if (filter.status && node.status !== filter.status) return false;
	if (filter.parent && node.parent !== filter.parent) return false;
	if (filter.tag && !node.tags.includes(filter.tag)) return false;
	return true;
}

/** Regex/content grep over spec files with metadata filtering and bounded pagination. */
export function grepSpecs(graph: SpecGraph, options: GrepSpecsOptions): GrepSpecsResult {
	const flags = options.caseSensitive ? "" : "i";
	const regex = new RegExp(options.pattern, flags);
	const offset = Math.max(0, Math.trunc(options.offset ?? 0));
	const limit = Math.max(1, Math.min(200, Math.trunc(options.limit ?? 50)));
	const maxBytes = options.maxBytes ? Math.max(256, Math.trunc(options.maxBytes)) : Number.POSITIVE_INFINITY;

	const matches: SpecGrepMatch[] = [];
	let totalMatched = 0;
	let usedBytes = 0;
	let hasMore = false;

	for (const node of graph.nodes) {
		if (!matchesFilters(node, options)) continue;
		const lines = node.content.split(/\r?\n/);
		for (let i = 0; i < lines.length; i += 1) {
			const text = lines[i]!;
			if (!regex.test(text)) continue;

			if (totalMatched < offset) {
				totalMatched += 1;
				continue;
			}

			const candidate: SpecGrepMatch = {
				specId: node.id,
				path: node.path,
				title: node.title,
				line: i + 1,
				text: text.length > 300 ? `${text.slice(0, 300)}...` : text,
			};
			const entryBytes = Buffer.byteLength(`${candidate.path}:${candidate.line}:${candidate.text}\n`, "utf8");

			if (matches.length >= limit || (matches.length > 0 && usedBytes + entryBytes > maxBytes)) {
				hasMore = true;
				totalMatched += 1;
				continue;
			}

			matches.push(candidate);
			usedBytes += entryBytes;
			totalMatched += 1;
		}
	}

	const nextOffset = hasMore ? offset + matches.length : null;
	return {
		matches,
		totalMatched,
		offset,
		hasMore,
		nextOffset,
	};
}

/** Return a bounded slice of the spec graph (`subtree`, `ancestors`, or `neighbors`). */
export function sliceGraph(graph: SpecGraph, options: SliceGraphOptions = {}): SpecGraphSliceResult {
	const mode: GraphSliceMode = options.mode ?? "subtree";
	const depth = Math.max(1, Math.min(10, Math.trunc(options.depth ?? 2)));
	const includeDoneTasks = options.includeDoneTasks ?? false;

	const canWalk = (node: SpecNode, isRoot: boolean): boolean => {
		if (isRoot || includeDoneTasks) return true;
		return !isFinishedTaskSpec(node);
	};

	const visitedDepth = new Map<string, number>();
	const orderedIds: string[] = [];
	const visit = (id: string, d: number, isRoot: boolean): boolean => {
		if (visitedDepth.has(id)) return false;
		const node = graph.byId.get(id);
		if (!node || !canWalk(node, isRoot)) return false;
		visitedDepth.set(id, d);
		orderedIds.push(id);
		return true;
	};

	const rootId = options.id?.trim() || null;

	if (!rootId) {
		// Whole-graph overview rooted at top-level nodes (no parent or dangling parent).
		const queue: Array<{ id: string; d: number }> = [];
		for (const node of graph.nodes) {
			if (!node.parent || !graph.byId.has(node.parent)) {
				if (visit(node.id, 0, false)) queue.push({ id: node.id, d: 0 });
			}
		}
		while (queue.length > 0) {
			const current = queue.shift()!;
			if (current.d >= depth) continue;
			for (const childId of graph.childrenById.get(current.id) ?? []) {
				if (visit(childId, current.d + 1, false)) {
					queue.push({ id: childId, d: current.d + 1 });
				}
			}
		}
	} else {
		const root = graph.byId.get(rootId);
		if (!root) {
			throw new Error(`Spec not found: ${rootId}`);
		}
		visit(root.id, 0, true);

		if (mode === "ancestors") {
			let cursor = root.parent;
			let step = 1;
			while (cursor && step <= depth) {
				if (!visit(cursor, step, false)) break;
				cursor = graph.byId.get(cursor)?.parent;
				step += 1;
			}
		} else if (mode === "subtree") {
			const queue: Array<{ id: string; d: number }> = [{ id: root.id, d: 0 }];
			while (queue.length > 0) {
				const current = queue.shift()!;
				if (current.d >= depth) continue;
				for (const childId of graph.childrenById.get(current.id) ?? []) {
					if (visit(childId, current.d + 1, false)) {
						queue.push({ id: childId, d: current.d + 1 });
					}
				}
			}
		} else {
			// neighbors: parent, children, depends-on/references/implements and their reverse edges
			const queue: Array<{ id: string; d: number }> = [{ id: root.id, d: 0 }];
			while (queue.length > 0) {
				const current = queue.shift()!;
				if (current.d >= depth) continue;
				const node = graph.byId.get(current.id);
				if (!node) continue;
				const adjacent = [
					...(node.parent ? [node.parent] : []),
					...(graph.childrenById.get(node.id) ?? []),
					...node["depends-on"],
					...node.references,
					...node.implements,
					...(graph.dependentsById.get(node.id) ?? []),
					...(graph.referencedById.get(node.id) ?? []),
					...(graph.implementedById.get(node.id) ?? []),
				];
				for (const nextId of adjacent) {
					if (visit(nextId, current.d + 1, false)) {
						queue.push({ id: nextId, d: current.d + 1 });
					}
				}
			}
		}
	}

	const includedSet = new Set(orderedIds);
	const edges: SpecGraphSliceEdge[] = [];
	for (const id of orderedIds) {
		const node = graph.byId.get(id)!;
		if (node.parent && includedSet.has(node.parent)) {
			edges.push({ from: node.id, to: node.parent, kind: "parent" });
		}
		for (const target of node["depends-on"]) {
			if (includedSet.has(target)) edges.push({ from: node.id, to: target, kind: "depends-on" });
		}
		for (const target of node.references) {
			if (includedSet.has(target)) edges.push({ from: node.id, to: target, kind: "references" });
		}
		for (const target of node.implements) {
			if (includedSet.has(target)) edges.push({ from: node.id, to: target, kind: "implements" });
		}
	}

	return {
		rootId,
		mode,
		depth,
		nodes: orderedIds.map((id) => {
			const node = graph.byId.get(id)!;
			return {
				id: node.id,
				type: node.type,
				status: node.status,
				title: node.title,
				path: node.path,
				...(node.parent ? { parent: node.parent } : {}),
				depth: visitedDepth.get(id) ?? 0,
			};
		}),
		edges,
	};
}
