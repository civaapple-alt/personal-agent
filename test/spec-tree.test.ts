import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SpecGraphNodeDto } from "@pa/contracts";
import {
	buildSpecTree,
	isExpandedByDefault,
	specTypeLabel,
	visibleSpecIds,
} from "../apps/web/src/components/unified/spec-tree.ts";

function node(
	id: string,
	type: string,
	parent: string | null,
	extra: Partial<SpecGraphNodeDto> = {},
): SpecGraphNodeDto {
	return {
		id,
		type,
		status: "active",
		title: id,
		path: `${id}/SPEC.md`,
		parent,
		dependsOn: [],
		references: [],
		implements: [],
		covers: [],
		tags: [],
		...extra,
	};
}

const nodes = [
	node("goal", "goal-and-requirements", null),
	node("arch", "architecture-design", "goal"),
	node("backend", "module-design", "arch"),
	node("scan", "submodule-design", "backend", { tags: ["go"] }),
	node("task-a", "task-spec", "backend"),
	node("task-orphan", "task-spec", "missing"),
	node("loop-a", "module-design", "loop-b"),
	node("loop-b", "module-design", "loop-a"),
];

describe("Specs tree", () => {
	it("nests by parent, groups task specs under their parent, and breaks parent cycles", () => {
		const { roots, rootTasks } = buildSpecTree(nodes);
		assert.deepEqual(
			roots.map((r) => r.node.id),
			["goal", "loop-b"],
		);
		const backend = roots[0]!.children[0]!.children[0]!;
		assert.equal(backend.node.id, "backend");
		assert.deepEqual(
			backend.children.map((c) => c.node.id),
			["scan"],
		);
		assert.deepEqual(
			backend.tasks.map((t) => t.id),
			["task-a"],
		);
		assert.deepEqual(
			rootTasks.map((t) => t.id),
			["task-orphan"],
		);
	});

	it("expands goal and architecture by default only", () => {
		assert.deepEqual(nodes.slice(0, 4).map(isExpandedByDefault), [true, true, false, false]);
		assert.equal(specTypeLabel("submodule-design"), "子模块");
	});

	it("keeps search matches with their ancestors", () => {
		assert.equal(visibleSpecIds(nodes, "  "), null);
		assert.deepEqual([...(visibleSpecIds(nodes, "GO") ?? [])].sort(), ["arch", "backend", "goal", "scan"]);
	});
});
