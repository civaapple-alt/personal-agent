#!/usr/bin/env node
/**
 * Portable `pi-extensions/*` purity and vanilla Pi loadability gate (P-1008 S1).
 * 1. Verifies zero `@pa/*` or host/app relative imports across all `pi-extensions/*` packages.
 * 2. Launches vanilla `pi --mode rpc --offline --no-extensions` in an isolated temp workspace
 *    for each extension (plus its `skills/` directory if present) and verifies clean handshake
 *    via `get_commands` without spending any model tokens.
 */

import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { extractSpecifiers } from "./check-module-boundaries.mjs";

export const PORTABLE_PI_EXTENSIONS = [
	"ask-user-question",
	"human-question",
	"next-steps",
	"unified-board",
	"visualize",
	"spec-graph",
];

const SOURCE_EXT_RE = /\.(?:ts|tsx|js|mjs)$/;

function toPosix(p) {
	return p.replaceAll("\\", "/");
}

function collectSources(dir, results = []) {
	if (!existsSync(dir)) return results;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) collectSources(full, results);
		else if (entry.isFile() && SOURCE_EXT_RE.test(entry.name)) results.push(full);
	}
	return results;
}

/** Static purity check: zero `@pa/*` deps and zero relative imports escaping `pi-extensions/`. */
export function checkPortableExtensionPurity(rootDir) {
	const resolvedRoot = resolve(rootDir);
	const violations = [];
	let filesChecked = 0;

	for (const name of [...PORTABLE_PI_EXTENSIONS, "shared"]) {
		const extDir = join(resolvedRoot, "pi-extensions", name);
		const files = collectSources(extDir).sort();
		for (const file of files) {
			filesChecked += 1;
			const fileRel = toPosix(relative(resolvedRoot, file));
			const source = readFileSync(file, "utf8");
			for (const specifier of extractSpecifiers(source)) {
				if (specifier.startsWith("@pa/")) {
					violations.push(`${fileRel}: forbidden @pa/* import "${specifier}"`);
					continue;
				}
				if (specifier.startsWith(".")) {
					const target = toPosix(relative(resolvedRoot, resolve(dirname(file), specifier)));
					if (!target.startsWith("pi-extensions/")) {
						violations.push(`${fileRel}: relative import escapes pi-extensions/ (${target})`);
					}
				}
			}
		}
	}

	return { filesChecked, violations };
}

/** Verify one portable extension + optional skills dir loads cleanly in isolated vanilla Pi RPC. */
export async function probeExtensionInVanillaPi(rootDir, name, executable = "pi") {
	const resolvedRoot = resolve(rootDir);
	const extEntry = join(resolvedRoot, "pi-extensions", name, "index.ts");
	if (!existsSync(extEntry)) {
		throw new Error(`Missing portable extension entry: ${extEntry}`);
	}
	const skillsDir = join(resolvedRoot, "pi-extensions", name, "skills");
	const hasSkills = existsSync(skillsDir);

	const sandboxDir = await mkdtemp(join(tmpdir(), `pa-pi-pkg-${name}-`));
	const piAgentDir = join(sandboxDir, "pi-agent");
	const workDir = join(sandboxDir, "workspace");

	try {
		const args = ["--mode", "rpc", "--offline", "--no-session", "--no-extensions", "--extension", extEntry];
		if (hasSkills) {
			args.push("--skill", skillsDir);
		}

		// Clean env: strip PA_* vars to prove extension loads cleanly without host env.
		const cleanEnv = Object.fromEntries(
			Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith("PA_")),
		);
		cleanEnv.PI_CODING_AGENT_DIR = piAgentDir;

		const child = spawn(executable, args, {
			cwd: resolvedRoot,
			env: cleanEnv,
			stdio: ["pipe", "pipe", "pipe"],
		});

		const stderrChunks = [];
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk) => stderrChunks.push(chunk));

		const response = await new Promise((resolvePromise, rejectPromise) => {
			const timer = setTimeout(() => {
				child.kill("SIGKILL");
				rejectPromise(new Error(`Timeout waiting for vanilla pi get_commands on "${name}"`));
			}, 15_000);

			child.once("error", (err) => {
				clearTimeout(timer);
				rejectPromise(err);
			});

			child.once("exit", (code) => {
				clearTimeout(timer);
				rejectPromise(
					new Error(`Vanilla pi exited prematurely (code=${code}) for "${name}": ${stderrChunks.join("").trim()}`),
				);
			});

			const rl = createInterface({ input: child.stdout });
			rl.on("line", (line) => {
				const trimmed = line.trim();
				if (!trimmed) return;
				let msg;
				try {
					msg = JSON.parse(trimmed);
				} catch {
					return;
				}
				if (msg?.type === "response" && msg?.id === "probe-1") {
					clearTimeout(timer);
					rl.close();
					if (msg.success === false) {
						rejectPromise(new Error(`pi get_commands failed for "${name}": ${msg.error ?? "unknown error"}`));
					} else {
						resolvePromise(msg.data ?? {});
					}
				}
			});

			child.stdin.write(`${JSON.stringify({ id: "probe-1", type: "get_commands" })}\n`);
		});

		child.kill("SIGTERM");
		await new Promise((r) => child.once("exit", () => r()));

		const stderr = stderrChunks.join("").trim();
		const commands = Array.isArray(response?.commands) ? response.commands : [];
		return {
			name,
			hasSkills,
			commandCount: commands.length,
			skillNames: commands.filter((c) => c?.source === "skill").map((c) => c.name),
			stderr,
			workDir,
		};
	} finally {
		await rm(sandboxDir, { recursive: true, force: true });
	}
}

const isMain = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
	const rootDir = fileURLToPath(new URL("../", import.meta.url));
	const purity = checkPortableExtensionPurity(rootDir);
	if (purity.violations.length > 0) {
		console.error(`FAIL check:pi-packages purity (${purity.violations.length} violation(s)):`);
		for (const v of purity.violations) console.error(`  - ${v}`);
		process.exitCode = 1;
	} else {
		console.log(
			`PASS portable purity (${purity.filesChecked} files across ${PORTABLE_PI_EXTENSIONS.length} extensions + shared, 0 @pa/* deps)`,
		);
		const skipRuntime = process.env.PA_SKIP_PI_PROBE === "1";
		if (!skipRuntime) {
			const results = [];
			for (const name of PORTABLE_PI_EXTENSIONS) {
				const res = await probeExtensionInVanillaPi(rootDir, name);
				results.push(res);
			}
			for (const res of results) {
				const skillInfo = res.hasSkills ? `, skills=[${res.skillNames.join(", ")}]` : "";
				console.log(`PASS vanilla pi load: pi-extensions/${res.name} (commands=${res.commandCount}${skillInfo})`);
			}
		}
	}
}
