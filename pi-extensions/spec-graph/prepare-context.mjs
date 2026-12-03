#!/usr/bin/env node
// Prepare task-spec exclusion before a file tool creates .pa/context/ content.
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { ensurePaContextGitExcluded, isPaContextGitTracked } from "./core/index.ts";

const root = resolve(process.argv[2] ?? process.cwd());
const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
try {
	if (!existsSync(root)) throw new Error(`Workspace does not exist: ${root}`);
	const top = git("rev-parse", "--show-toplevel");
	if (top.error) throw top.error;
	const isGit = top.status === 0;
	if (!isGit && !top.stderr.includes("not a git repository")) throw new Error(top.stderr.trim());
	let trackingContext = false;
	if (isGit) {
		if (realpathSync(top.stdout.trim()) !== realpathSync(root)) throw new Error("Run at the Git workspace root");
		trackingContext = isPaContextGitTracked(root);
	}
	const updated = ensurePaContextGitExcluded(root, { excludeContext: !trackingContext });
	if (isGit && !trackingContext) {
		const verify = git("check-ignore", "--no-index", "-q", ".pa/context/TASK-probe.md");
		if (verify.status !== 0) throw new Error("Failed to verify task-spec exclusion");
	}
	if (trackingContext) {
		process.stdout.write(
			updated
				? "Prepared .pa/.gitignore (tracking mode: .pa/context already tracked).\n"
				: ".pa/.gitignore ready (tracking mode: .pa/context already tracked).\n",
		);
		process.stdout.write("Task-specs under .pa/context/ are intentionally tracked in this workspace.\n");
	} else {
		process.stdout.write(updated ? "Prepared .pa/.gitignore.\n" : ".pa/.gitignore already prepared.\n");
		process.stdout.write(
			isGit
				? "Exclusion affects untracked files only; verify status before committing.\n"
				: "Non-Git workspace: local rule is ready for a future Git repository.\n",
		);
	}
} catch (error) {
	process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
}
