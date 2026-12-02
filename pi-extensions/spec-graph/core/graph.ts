/**
 * Pure derived spec graph model (parent tree + depends-on/references/implements DAG + reverse edges).
 * Zero external dependencies.
 */

import type { ParsedSpecDocument, SpecFrontmatter } from "./parse.ts";

export interface SpecFileInput {
	/** Repository-relative POSIX path. */
	path: string;
	/** Full file contents (UTF-8). */
	content: string;
	parsed: ParsedSpecDocument;
}

export interface SpecNode {
	id: string;
	type: string;
	status: string;
	title: string;
	path: string;
	parent?: string;
	"depends-on": string[];
	references: string[];
	implements: string[];
	covers: string[];
	tags: string[];
	frontmatter: SpecFrontmatter;
	body: string;
	bodyStartLine: number;
	content: string;
}

export interface DuplicateIdRecord {
	id: string;
	/** Winning file path (first in total NFC order). */
	winnerPath: string;
	/** Duplicate file paths that lost to winner. */
	duplicatePaths: string[];
}

export interface SpecGraph {
	/** Ordered list of winning spec nodes (preserves input total order). */
	nodes: SpecNode[];
	/** Map from `id` to winning node. */
	byId: Map<string, SpecNode>;
	/** Map from repo-relative POSIX `path` to winning node. */
	byPath: Map<string, SpecNode>;
	/** Direct children of each parent `id` (ordered). */
	childrenById: Map<string, string[]>;
	/** Reverse edges for `depends-on` (targetId -> sourceIds). */
	dependentsById: Map<string, string[]>;
	/** Reverse edges for `references` (targetId -> sourceIds). */
	referencedById: Map<string, string[]>;
	/** Reverse edges for `implements` (targetId -> sourceIds). */
	implementedById: Map<string, string[]>;
	/** Duplicate IDs encountered during graph construction. */
	duplicates: DuplicateIdRecord[];
}

function pushMapList(map: Map<string, string[]>, key: string, value: string): void {
	const existing = map.get(key);
	if (existing) {
		existing.push(value);
	} else {
		map.set(key, [value]);
	}
}

/** Build a pure derived spec graph from ordered parsed spec files. */
export function buildGraph(files: readonly SpecFileInput[]): SpecGraph {
	const nodes: SpecNode[] = [];
	const byId = new Map<string, SpecNode>();
	const byPath = new Map<string, SpecNode>();
	const childrenById = new Map<string, string[]>();
	const dependentsById = new Map<string, string[]>();
	const referencedById = new Map<string, string[]>();
	const implementedById = new Map<string, string[]>();
	const duplicateMap = new Map<string, DuplicateIdRecord>();

	for (const file of files) {
		const fm = file.parsed.frontmatter;
		const existing = byId.get(fm.id);
		if (existing) {
			const dup = duplicateMap.get(fm.id);
			if (dup) {
				dup.duplicatePaths.push(file.path);
			} else {
				duplicateMap.set(fm.id, {
					id: fm.id,
					winnerPath: existing.path,
					duplicatePaths: [file.path],
				});
			}
			continue;
		}

		const node: SpecNode = {
			id: fm.id,
			type: fm.type,
			status: fm.status ?? "active",
			title: fm.title ?? fm.id,
			path: file.path,
			...(fm.parent ? { parent: fm.parent } : {}),
			"depends-on": [...fm["depends-on"]],
			references: [...fm.references],
			implements: [...fm.implements],
			covers: [...fm.covers],
			tags: [...fm.tags],
			frontmatter: fm,
			body: file.parsed.body,
			bodyStartLine: file.parsed.bodyStartLine,
			content: file.content,
		};
		nodes.push(node);
		byId.set(node.id, node);
		byPath.set(node.path, node);
	}

	for (const node of nodes) {
		if (node.parent && byId.has(node.parent)) {
			pushMapList(childrenById, node.parent, node.id);
		}
		for (const target of node["depends-on"]) {
			if (byId.has(target)) pushMapList(dependentsById, target, node.id);
		}
		for (const target of node.references) {
			if (byId.has(target)) pushMapList(referencedById, target, node.id);
		}
		for (const target of node.implements) {
			if (byId.has(target)) pushMapList(implementedById, target, node.id);
		}
	}

	return {
		nodes,
		byId,
		byPath,
		childrenById,
		dependentsById,
		referencedById,
		implementedById,
		duplicates: [...duplicateMap.values()],
	};
}

/** True when a spec node is a retired ephemeral task-spec (`type: task-spec` and `status: done`). */
export function isFinishedTaskSpec(node: Pick<SpecNode, "type" | "status">): boolean {
	return node.type === "task-spec" && node.status === "done";
}
