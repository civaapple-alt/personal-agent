import assert from "node:assert/strict";
import test from "node:test";
import { findAntiDriftViolations, parseSpecFrontmatter, validateSpecGraph } from "../scripts/check-docs.mjs";

test("parseSpecFrontmatter extracts pi-spec-graph compatible frontmatter", () => {
	const parsed = parseSpecFrontmatter(`---
id: module-sample
type: module-design
status: active
title: Sample Module
parent: architecture
depends-on: [module-contracts, module-pi-rpc]
tags: [sample]
---

## Body
`);
	assert.deepEqual(parsed, {
		id: "module-sample",
		type: "module-design",
		status: "active",
		title: "Sample Module",
		parent: "architecture",
		"depends-on": ["module-contracts", "module-pi-rpc"],
		tags: ["sample"],
	});
	assert.equal(parseSpecFrontmatter("# Plain markdown without frontmatter"), null);
});

test("validateSpecGraph accepts valid graph and rejects duplicates, dangling links, and cycles", () => {
	validateSpecGraph([
		{ id: "root", type: "goal-and-requirements", relPath: "goal-and-requirements.md" },
		{ id: "arch", type: "architecture-design", parent: "root", relPath: "architecture.md" },
		{ id: "mod", type: "module-design", parent: "arch", "depends-on": ["arch"], relPath: "packages/a/SPEC.md" },
	]);

	assert.throws(
		() =>
			validateSpecGraph([
				{ id: "dup", type: "module-design", relPath: "a/SPEC.md" },
				{ id: "dup", type: "module-design", relPath: "b/SPEC.md" },
			]),
		/Duplicate Spec id/,
	);

	assert.throws(
		() => validateSpecGraph([{ id: "mod", type: "module-design", parent: "missing", relPath: "a/SPEC.md" }]),
		/dangling Spec parent/,
	);

	assert.throws(
		() =>
			validateSpecGraph([
				{ id: "a", type: "module-design", parent: "b", relPath: "a/SPEC.md" },
				{ id: "b", type: "module-design", parent: "a", relPath: "b/SPEC.md" },
			]),
		/Spec parent cycle/,
	);
});

test("findAntiDriftViolations flags retired 0.9.x terms in living docs and skips historical archives", () => {
	const hits = findAntiDriftViolations(
		"docs/guides/user-guide.md",
		"Legacy TeamOrchestrator and Pi Default should not appear.\n",
	);
	assert.equal(hits.length, 2);
	assert.match(hits[0] ?? "", /TeamOrchestrator/);
	assert.match(hits[1] ?? "", /Pi Default/);

	assert.deepEqual(
		findAntiDriftViolations("docs/history/solo-and-team-modes-0.9.md", "Pi Default and TeamOrchestrator"),
		[],
	);
	assert.deepEqual(findAntiDriftViolations("CHANGELOG.md", "TeamOrchestrator"), []);
	assert.deepEqual(findAntiDriftViolations("docs/releases/v0.9.2.md", "ChatStage"), []);
});

test("living docs reject retired 0.10.x APIs while historical records remain readable", () => {
	for (const term of ["propose_skill", "board_spawn", "space_document_feedback", "SkillTrustPolicy"]) {
		assert.equal(findAntiDriftViolations("docs/guides/user-guide.md", term).length, 1);
		assert.deepEqual(findAntiDriftViolations("docs/releases/v0.10.2.md", term), []);
	}
});
