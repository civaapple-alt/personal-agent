import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SpaceDocumentMetaDto } from "../apps/web/src/api/space.ts";
import type { UnifiedTaskRunDto } from "../apps/web/src/api/unified.ts";
import {
	filterSpaceDocs,
	groupSpaceDocs,
	ownerLabel,
	runArtifactDocIds,
} from "../apps/web/src/components/unified/space-doc-groups.ts";
import { formatRelativeTime } from "../apps/web/src/utils/formatters.ts";

function doc(id: string, ownerDir: string, updatedAt: string, extra: Partial<SpaceDocumentMetaDto> = {}) {
	return { id, ownerDir, updatedAt, title: `文档 ${id}`, docType: "docs", ...extra } as SpaceDocumentMetaDto;
}

describe("Spaces pane grouping", () => {
	it("collects artifact doc ids newest run first without duplicates", () => {
		const runs = [
			{ artifacts: [{ kind: "space_doc", label: "a", docId: "d1" }] },
			{
				artifacts: [
					{ kind: "space_doc", label: "b", docId: "d2" },
					{ kind: "file", label: "f" },
				],
			},
			{ artifacts: [{ kind: "space_doc", label: "a2", docId: "d1" }] },
		] as unknown as UnifiedTaskRunDto[];
		assert.deepEqual(runArtifactDocIds(runs), ["d1", "d2"]);
	});

	it("pins chat outputs and groups the rest: Main first, then by latest update", () => {
		const docs = [
			doc("old", "agents/scout-backend", "2026-12-06T13:00:00Z"),
			doc("new", "agents/scout-frontend", "2026-12-06T15:00:00Z"),
			doc("mid", "agents/scout-backend", "2026-12-06T14:00:00Z"),
			doc("summary", "main", "2026-12-06T12:00:00Z"),
			doc("pinned", "agents/scout-frontend", "2026-12-06T15:30:00Z"),
		];
		const { pinned, groups } = groupSpaceDocs(docs, ["pinned", "missing"]);
		assert.deepEqual(
			pinned.map((d) => d.id),
			["pinned"],
		);
		assert.deepEqual(
			groups.map((g) => [g.label, g.docs.map((d) => d.id)]),
			[
				["Main", ["summary"]],
				["@scout-frontend", ["new"]],
				["@scout-backend", ["mid", "old"]],
			],
		);
	});

	it("filters by title or owner dir and by type", () => {
		const docs = [
			doc("a", "agents/scout-vscode", "2026-12-06T13:00:00Z", { title: "边界报告" }),
			doc("b", "main", "2026-12-06T13:00:00Z", { title: "评估", docType: "artifacts" }),
		];
		assert.deepEqual(
			filterSpaceDocs(docs, "VSCODE", "all").map((d) => d.id),
			["a"],
		);
		assert.deepEqual(
			filterSpaceDocs(docs, "", "artifacts").map((d) => d.id),
			["b"],
		);
	});

	it("labels owners and formats relative time", () => {
		assert.equal(ownerLabel(""), "Main");
		assert.equal(ownerLabel("agents/scout-docs-edge"), "@scout-docs-edge");
		const now = Date.parse("2026-12-06T15:00:00Z");
		assert.equal(formatRelativeTime("2026-12-06T14:59:40Z", now), "刚刚");
		assert.equal(formatRelativeTime("2026-12-06T14:48:00Z", now), "12 分钟前");
		assert.equal(formatRelativeTime("2026-12-06T12:00:00Z", now), "3 小时前");
		assert.equal(formatRelativeTime("2026-12-04T15:00:00Z", now), "2 天前");
	});
});
