import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { SpecIndex, validateSpecs } from "../pi-extensions/spec-graph/core/index.ts";

const helper = resolve("pi-extensions/spec-graph/prepare-context.mjs");
const cli = resolve("pi-extensions/spec-graph/cli.mjs");
test("task-spec file workflow protects existing Git rules and handles non-Git workspaces", () => {
	const root = mkdtempSync(join(tmpdir(), "pa-context-"));
	const run = (cmd: string, args: string[], cwd = root) => spawnSync(cmd, args, { cwd, encoding: "utf8" });
	try {
		assert.equal(run(process.execPath, [helper, root]).status, 0);
		assert.equal(run("git", ["init", "-q"]).status, 0);
		const exclude = join(root, ".git/info/exclude");
		writeFileSync(exclude, "existing-rule");
		assert.equal(run(process.execPath, [helper, root]).status, 0);
		const prepared = readFileSync(exclude, "utf8");
		assert.equal(prepared, "existing-rule\n.pa/context/\n");
		assert.equal(run(process.execPath, [helper, root]).status, 0);
		assert.equal(readFileSync(exclude, "utf8"), prepared);
		mkdirSync(join(root, ".pa/context"), { recursive: true });
		const path = join(root, ".pa/context/TASK-example.md");
		writeFileSync(path, "---\nid: task-example\ntype: task-spec\nstatus: draft\ntitle: Sample\n---\n# Sample\n");
		assert.equal(run("git", ["check-ignore", "-q", ".pa/context/TASK-example.md"]).status, 0);
		assert.equal(validateSpecs(new SpecIndex(root).getGraph()).ok, true);
		assert.ok(
			JSON.parse(run(process.execPath, [cli, "search", "Sample", "--root", root, "--json"]).stdout).results.length,
		);
		writeFileSync(path, readFileSync(path, "utf8").replace("status: draft", "status: done"));
		assert.equal(validateSpecs(new SpecIndex(root).getGraph()).ok, true);
		assert.equal(
			JSON.parse(run(process.execPath, [cli, "search", "Sample", "--root", root, "--json"]).stdout).results.length,
			0,
		);
		assert.equal(run("git", ["add", "-f", ".pa/context/TASK-example.md"]).status, 0);
		assert.equal(run(process.execPath, [helper, root]).status, 1);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("project skill links resolve to the single maintained sources", () => {
	const targets = [
		...readdirSync("pa-extensions/workflow/skills", { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => [entry.name, `pa-extensions/workflow/skills/${entry.name}`]),
		["spec-graph", "pi-extensions/spec-graph/skills/spec-graph"],
		["grill-me", "pi-extensions/skills/grill-me"],
	];
	for (const [name, target] of targets) {
		assert.equal(realpathSync(`.agents/skills/${name}/SKILL.md`), realpathSync(`${target}/SKILL.md`));
	}
});
