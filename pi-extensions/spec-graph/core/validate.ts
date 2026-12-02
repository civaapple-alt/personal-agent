/**
 * Structural validation for a spec graph: duplicate IDs, dangling links, and parent cycles.
 * Zero external dependencies.
 */

import type { SpecGraph } from "./graph.ts";

export type SpecValidationIssueKind = "duplicate-id" | "dangling-link" | "parent-cycle";

export interface SpecValidationIssue {
	kind: SpecValidationIssueKind;
	specId: string;
	path: string;
	field?: "parent" | "depends-on" | "references" | "implements";
	targetId?: string;
	message: string;
}

export interface SpecValidationResult {
	ok: boolean;
	nodeCount: number;
	issues: SpecValidationIssue[];
}

/** Validate a derived spec graph for duplicate IDs, dangling links, and parent cycles. */
export function validateSpecs(graph: SpecGraph): SpecValidationResult {
	const issues: SpecValidationIssue[] = [];

	for (const dup of graph.duplicates) {
		for (const dupPath of dup.duplicatePaths) {
			issues.push({
				kind: "duplicate-id",
				specId: dup.id,
				path: dupPath,
				message: `Duplicate Spec id "${dup.id}": ${dup.winnerPath} and ${dupPath}`,
			});
		}
	}

	for (const node of graph.nodes) {
		if (node.parent && !graph.byId.has(node.parent)) {
			issues.push({
				kind: "dangling-link",
				specId: node.id,
				path: node.path,
				field: "parent",
				targetId: node.parent,
				message: `${node.path}: dangling Spec parent "${node.parent}"`,
			});
		}
		for (const field of ["depends-on", "references", "implements"] as const) {
			for (const targetId of node[field]) {
				if (!graph.byId.has(targetId)) {
					issues.push({
						kind: "dangling-link",
						specId: node.id,
						path: node.path,
						field,
						targetId,
						message: `${node.path}: dangling Spec ${field} "${targetId}"`,
					});
				}
			}
		}
	}

	for (const node of graph.nodes) {
		const visited = new Set<string>([node.id]);
		let cursor = node.parent;
		while (cursor) {
			if (visited.has(cursor)) {
				issues.push({
					kind: "parent-cycle",
					specId: node.id,
					path: node.path,
					field: "parent",
					targetId: cursor,
					message: `${node.path}: Spec parent cycle detected at "${cursor}"`,
				});
				break;
			}
			visited.add(cursor);
			cursor = graph.byId.get(cursor)?.parent;
		}
	}

	return {
		ok: issues.length === 0,
		nodeCount: graph.nodes.length,
		issues,
	};
}
