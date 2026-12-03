import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { SpecIndex, searchSpecs, sliceGraph, validateSpecs } from "../pi-extensions/spec-graph/core/index.ts";

const cli = resolve("pi-extensions/spec-graph/cli.mjs");
test("CLI matches core results and distinguishes empty, invalid and usage errors", () => {
	const root = mkdtempSync(join(tmpdir(), "spec-cli-"));
	const run = (...args: string[]) =>
		spawnSync(process.execPath, [cli, ...args, "--root", root, "--json"], { encoding: "utf8" });
	try {
		writeFileSync(
			join(root, "root.md"),
			"---\nid: root\ntype: module-design\nstatus: active\ntitle: Root\n---\n# Alpha\nBoard execution\n",
		);
		writeFileSync(
			join(root, "child.md"),
			"---\nid: child\ntype: module-design\nstatus: active\ntitle: Child\nparent: root\n---\n# Child\n",
		);
		const graph = new SpecIndex(root).getGraph();
		assert.deepEqual(
			JSON.parse(run("search", "Board").stdout).results,
			searchSpecs(graph, { query: "Board", limit: 10 }),
		);
		assert.deepEqual(JSON.parse(run("search", "xyzzyunlikely").stdout), { results: [] });
		assert.equal(JSON.parse(run("show", "child").stdout).path, "child.md");
		const expected = sliceGraph(graph, { id: "child", mode: "ancestors", depth: 2 });
		assert.deepEqual(JSON.parse(run("graph", "child", "--mode", "ancestors").stdout), {
			...expected,
			truncated: false,
		});
		assert.deepEqual(JSON.parse(run("validate").stdout), validateSpecs(graph));
		assert.equal(run("show", "missing").status, 2);
		assert.equal(run("graph", "missing").status, 2);
		assert.equal(run("search", "x", "--limit", "0").status, 2);
		assert.equal(run("wat").status, 2);
		writeFileSync(
			join(root, "child.md"),
			"---\nid: child\ntype: module-design\nstatus: active\ntitle: Child\nparent: missing\n---\n",
		);
		const invalid = run("validate");
		assert.equal(invalid.status, 1);
		assert.deepEqual(JSON.parse(invalid.stdout), validateSpecs(new SpecIndex(root).getGraph()));
		const missingRoot = spawnSync(process.execPath, [cli, "validate", "--root", join(root, "missing"), "--json"], {
			encoding: "utf8",
		});
		assert.equal(missingRoot.status, 2);
		assert.ok(JSON.parse(missingRoot.stderr).error);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
