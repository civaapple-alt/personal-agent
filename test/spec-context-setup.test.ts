import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { SpecIndex, validateSpecs } from "../pi-extensions/spec-graph/core/index.ts";

const helper = resolve("pi-extensions/spec-graph/prepare-context.mjs");
const cli = resolve("pi-extensions/spec-graph/cli.mjs");
test("task-spec file workflow uses local ignore rules and handles non-Git workspaces", () => {
	const root = mkdtempSync(join(tmpdir(), "pa-context-"));
	const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { cwd: root, encoding: "utf8" });
	try {
		assert.equal(run(process.execPath, [helper, root]).status, 0);
		assert.equal(readFileSync(join(root, ".pa/.gitignore"), "utf8"), "/.gitignore\n/context/\n");
		assert.equal(run("git", ["init", "-q"]).status, 0);
		const exclude = join(root, ".git/info/exclude");
		writeFileSync(exclude, "existing-rule");
		assert.equal(run(process.execPath, [helper, root]).status, 0);
		assert.equal(readFileSync(exclude, "utf8"), "existing-rule");
		mkdirSync(join(root, ".pa/context"), { recursive: true });
		const path = join(root, ".pa/context/TASK-example.md");
		writeFileSync(path, "---\nid: task-example\ntype: task-spec\nstatus: draft\ntitle: Sample\n---\n# Sample\n");
		assert.equal(run("git", ["check-ignore", "-q", ".pa/context/TASK-example.md"]).status, 0);
		assert.equal(run("git", ["check-ignore", "-q", ".pa/.gitignore"]).status, 0);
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
		writeFileSync(join(root, ".pa/.gitignore"), "# tracking mode fixture\n");
		const trackedPrep = run(process.execPath, [helper, root]);
		assert.equal(trackedPrep.status, 0);
		assert.match(trackedPrep.stdout, /tracking mode/i);
		assert.equal(readFileSync(join(root, ".pa/.gitignore"), "utf8"), "# tracking mode fixture\n");
		assert.equal(run("git", ["check-ignore", "-q", ".pa/context/TASK-example.md"]).status, 1);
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

test("existing local rules are preserved and context exclusion is appended once", () => {
	const root = mkdtempSync(join(tmpdir(), "pa-context-preserve-"));
	try {
		mkdirSync(join(root, ".pa"));
		const file = join(root, ".pa/.gitignore");
		writeFileSync(file, "keep-existing");
		const run = () => spawnSync(process.execPath, [helper, root], { cwd: root, encoding: "utf8" });
		assert.equal(run().status, 0);
		assert.equal(readFileSync(file, "utf8"), "keep-existing\n/context/\n");
		assert.equal(run().status, 0);
		assert.equal(readFileSync(file, "utf8"), "keep-existing\n/context/\n");
		// Already has /context/ anywhere — do not append a duplicate.
		writeFileSync(file, "keep-existing\n/context/\nextra\n");
		assert.equal(run().status, 0);
		assert.equal(readFileSync(file, "utf8"), "keep-existing\n/context/\nextra\n");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test(
	"local exclusion refuses symlinked .pa directories and ignore files",
	{ skip: process.platform === "win32" },
	() => {
		const root = mkdtempSync(join(tmpdir(), "pa-context-link-"));
		const external = mkdtempSync(join(tmpdir(), "pa-context-outside-"));
		try {
			symlinkSync(external, join(root, ".pa"), "dir");
			const run = () => spawnSync(process.execPath, [helper, root], { cwd: root, encoding: "utf8" });
			assert.equal(run().status, 1);
			assert.deepEqual(readdirSync(external), []);
			rmSync(join(root, ".pa"));
			mkdirSync(join(root, ".pa"));
			const target = join(external, "rules");
			writeFileSync(target, "keep\n");
			symlinkSync(target, join(root, ".pa/.gitignore"), "file");
			assert.equal(run().status, 1);
			assert.equal(readFileSync(target, "utf8"), "keep\n");
		} finally {
			rmSync(root, { recursive: true, force: true });
			rmSync(external, { recursive: true, force: true });
		}
	},
);

test("linked worktrees have independent .pa ignore files", () => {
	const parent = mkdtempSync(join(tmpdir(), "pa-context-worktrees-"));
	const root = join(parent, "repo");
	const linked = join(parent, "linked");
	mkdirSync(root);
	const env = {
		...process.env,
		GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
		GIT_CONFIG_NOSYSTEM: "1",
	};
	const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, env, encoding: "utf8" });
	try {
		assert.equal(git(root, "init", "-q").status, 0);
		writeFileSync(join(root, "file.txt"), "baseline\n");
		assert.equal(git(root, "add", "file.txt").status, 0);
		assert.equal(
			git(
				root,
				"-c",
				"user.name=Test",
				"-c",
				"user.email=test@example.invalid",
				"-c",
				"core.hooksPath=/dev/null",
				"commit",
				"-qm",
				"baseline",
			).status,
			0,
		);
		assert.equal(git(root, "worktree", "add", "-qb", "test-linked", linked).status, 0);
		assert.equal(spawnSync(process.execPath, [helper, linked], { cwd: linked, env }).status, 0);
		assert.equal(git(linked, "check-ignore", "-q", ".pa/context/TASK-example.md").status, 0);
		assert.equal(git(root, "check-ignore", "-q", ".pa/context/TASK-example.md").status, 1);
		assert.equal(git(root, "status", "--porcelain").stdout, "");
	} finally {
		rmSync(parent, { recursive: true, force: true });
	}
});
