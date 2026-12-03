#!/usr/bin/env node
// Prepare task-spec exclusion before a file tool creates .pa/context/ content.
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { ensurePaContextGitExcluded } from "./core/index.ts";

const root = resolve(process.argv[2] ?? process.cwd());
const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
try {
	if (!existsSync(root)) throw new Error(`Workspace does not exist: ${root}`);
	const top = git("rev-parse", "--show-toplevel");
	if (top.error) throw top.error;
	const isGit = top.status === 0;
	if (!isGit && !top.stderr.includes("not a git repository")) throw new Error(top.stderr.trim());
	if (isGit) {
		if (realpathSync(top.stdout.trim()) !== realpathSync(root)) throw new Error("Run at the Git workspace root");
		const tracked = git("ls-files", "--", ".pa/context");
		if (tracked.status !== 0) throw new Error(tracked.stderr.trim());
		if (tracked.stdout.trim()) throw new Error("Tracked .pa/context files already exist; exclusion cannot protect them");
	}
	const updated = ensurePaContextGitExcluded(root);
	if (isGit) {
		const verify = git("check-ignore", "--no-index", "-q", ".pa/context/TASK-probe.md");
		if (verify.status !== 0) throw new Error("Failed to verify task-spec exclusion");
	}
	process.stdout.write(updated ? "Prepared .pa/.gitignore.\n" : ".pa/.gitignore already prepared.\n");
	process.stdout.write(isGit ? "Exclusion affects untracked files only; verify status before committing.\n" : "Non-Git workspace: local rule is ready for a future Git repository.\n");
} catch (error) {
	process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
}
