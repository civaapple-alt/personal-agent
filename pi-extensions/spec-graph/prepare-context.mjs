#!/usr/bin/env node
// Prepare task-spec exclusion before a file tool creates .pa/context/ content.
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(process.argv[2] ?? process.cwd());
const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
try {
	if (!existsSync(root)) throw new Error(`Workspace does not exist: ${root}`);
	const top = git("rev-parse", "--show-toplevel");
	if (top.error) throw top.error;
	if (top.status !== 0) {
		if (!top.stderr.includes("not a git repository")) throw new Error(top.stderr.trim());
		process.stdout.write("Non-Git workspace: no exclude file needed.\n");
	} else {
		if (realpathSync(top.stdout.trim()) !== realpathSync(root)) throw new Error("Run at the Git workspace root");
		const tracked = git("ls-files", "--", ".pa/context");
		if (tracked.status !== 0) throw new Error(tracked.stderr.trim());
		if (tracked.stdout.trim()) throw new Error("Tracked .pa/context files already exist; exclusion cannot protect them");
		const check = git("check-ignore", "--no-index", "-q", ".pa/context/TASK-probe.md");
		if (check.status === 0) {
			process.stdout.write("Task-specs are already excluded.\n");
		} else {
			if (check.status !== 1) throw new Error(check.stderr.trim());
			const pathResult = git("rev-parse", "--path-format=absolute", "--git-path", "info/exclude");
			if (pathResult.status !== 0) throw new Error(pathResult.stderr.trim());
			const path = pathResult.stdout.trim();
			mkdirSync(dirname(path), { recursive: true });
			const old = existsSync(path) ? readFileSync(path, "utf8") : "";
			appendFileSync(path, `${old && !old.endsWith("\n") ? "\n" : ""}.pa/context/\n`);
			const verify = git("check-ignore", "--no-index", "-q", ".pa/context/TASK-probe.md");
			if (verify.status !== 0) throw new Error("Failed to verify task-spec exclusion");
			process.stdout.write(`Added .pa/context/ to ${path}.\n`);
		}
		process.stdout.write("Exclusion affects untracked files only; verify status before committing.\n");
	}
} catch (error) {
	process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
}
