#!/usr/bin/env node
// Anti-bloat gate for agent-facing and living architecture text: prevents prose creep from returning.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(process.cwd());
const LIMITS = {
	agentsMdMaxBytes: 1_500,
	architectureMaxLines: 120,
	piCompatMaxLines: 80,
	uiDesignMaxLines: 80,
	dbSchemaMaxLines: 80,
};

const WALK_IGNORED = new Set(["node_modules", "dist", ".git", ".data", ".notes", "playwright-report", "test-results"]);

function walkFiles(root, dir = root, results = []) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (WALK_IGNORED.has(entry.name)) continue;
		const abs = join(dir, entry.name);
		const rel = relative(root, abs).replaceAll("\\", "/");
		if (entry.isSymbolicLink() || entry.isFile()) {
			results.push(rel);
		} else if (entry.isDirectory()) {
			walkFiles(root, abs, results);
		}
	}
	return results;
}

function trackedFiles(root) {
	if (!existsSync(resolve(root, ".git"))) {
		return walkFiles(root);
	}
	return execFileSync("git", ["-C", root, "ls-files"], { encoding: "utf8" })
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
}

function lineCount(content) {
	return content === "" ? 0 : content.replace(/\n$/, "").split("\n").length;
}

const violations = [];

// 1. Root AGENTS.md byte budget
const agentsPath = resolve(ROOT, "AGENTS.md");
if (existsSync(agentsPath)) {
	const bytes = Buffer.byteLength(readFileSync(agentsPath, "utf8"), "utf8");
	if (bytes > LIMITS.agentsMdMaxBytes) {
		violations.push(
			`AGENTS.md is ${bytes} bytes (limit ${LIMITS.agentsMdMaxBytes}); move enforceable rules into tests/lints instead of prose`,
		);
	}
}

// 2. Living human architecture/compat line budgets
const archPath = resolve(ROOT, "architecture.md");
if (existsSync(archPath)) {
	const lines = lineCount(readFileSync(archPath, "utf8"));
	if (lines > LIMITS.architectureMaxLines) {
		violations.push(`architecture.md is ${lines} lines (limit ${LIMITS.architectureMaxLines})`);
	}
}

const compatPath = resolve(ROOT, "pi-compatibility.md");
if (existsSync(compatPath)) {
	const lines = lineCount(readFileSync(compatPath, "utf8"));
	if (lines > LIMITS.piCompatMaxLines) {
		violations.push(`pi-compatibility.md is ${lines} lines (limit ${LIMITS.piCompatMaxLines})`);
	}
}

for (const [rel, maxLines] of [
	["docs/reference/ui-design-system.md", LIMITS.uiDesignMaxLines],
	["docs/reference/database-schema.md", LIMITS.dbSchemaMaxLines],
]) {
	const abs = resolve(ROOT, rel);
	if (existsSync(abs)) {
		const lines = lineCount(readFileSync(abs, "utf8"));
		if (lines > maxLines) {
			violations.push(`${rel} is ${lines} lines (limit ${maxLines})`);
		}
	}
}

// 3. No tracked dev-only prose creep (.pa/context/*.md, **/SPEC.md, .agents/skills/**/*.md or symlinks, retired doc archives)
const RETIRED_DOC_DIRS = ["docs/proposed/", "docs/validation/", "docs/history/", "docs/concepts/"];
for (const rel of trackedFiles(ROOT)) {
	for (const prefix of RETIRED_DOC_DIRS) {
		if (rel.startsWith(prefix)) {
			violations.push(`${rel}: ${prefix} is retired; keep lasting decisions in architecture.md or git history`);
		}
	}
	if (rel.startsWith(".pa/context/") && rel.endsWith(".md")) {
		violations.push(`${rel}: tracked task-spec prose is forbidden (use git history / tests instead)`);
	}
	if (rel === "SPEC.md" || rel.endsWith("/SPEC.md")) {
		violations.push(
			`${rel}: module SPEC.md prose is retired; enforce invariants in code/tests or record major ADRs in architecture.md`,
		);
	}
	if (rel.startsWith(".agents/skills/")) {
		const abs = resolve(ROOT, rel);
		if (rel.endsWith(".md")) {
			violations.push(`${rel}: dev-only skill prose is forbidden (keep executable scripts only)`);
		} else if (existsSync(abs) && lstatSync(abs).isSymbolicLink()) {
			violations.push(`${rel}: dev-only skill symlink is forbidden`);
		}
	}
}

if (violations.length > 0) {
	console.error(`FAIL check:agent-text (${violations.length} violation(s)):`);
	for (const v of violations) console.error(`  - ${v}`);
	process.exitCode = 1;
} else {
	console.log(
		`PASS agent-text budget (AGENTS.md <= ${LIMITS.agentsMdMaxBytes}B, architecture.md <= ${LIMITS.architectureMaxLines}L, pi-compatibility.md <= ${LIMITS.piCompatMaxLines}L, 0 dev skill/spec/context creep)`,
	);
}
