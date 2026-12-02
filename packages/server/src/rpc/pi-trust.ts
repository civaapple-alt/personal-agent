/** Reads and updates Pi native `~/.pi/agent/trust.json` project trust decisions. */

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface PiProjectTrustState {
	decision: boolean | null;
	matchedPath: string | null;
}

function resolvePiAgentDir(): string {
	return process.env.PI_CODING_AGENT_DIR?.trim() || join(homedir(), ".pi", "agent");
}

function canonicalizeFsPath(inputPath: string): string {
	const resolved = resolve(inputPath);
	try {
		return realpathSync(resolved);
	} catch {
		return resolved;
	}
}

function sameFsPath(left: string, right: string): boolean {
	return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

export function readPiProjectTrustState(cwd: string, agentDir?: string): PiProjectTrustState {
	const trustPath = join(agentDir ?? resolvePiAgentDir(), "trust.json");
	if (!existsSync(trustPath)) return { decision: null, matchedPath: null };
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(trustPath, "utf8").replace(/^\uFEFF/, ""));
	} catch {
		return { decision: null, matchedPath: null };
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { decision: null, matchedPath: null };
	const entries = Object.entries(parsed as Record<string, unknown>)
		.filter(([, value]) => value === true || value === false)
		.map(([key, value]) => ({ rawKey: key, path: canonicalizeFsPath(key), decision: value as boolean }));
	if (entries.length === 0) return { decision: null, matchedPath: null };

	let currentDir = canonicalizeFsPath(cwd);
	while (true) {
		const matched = entries.find((entry) => sameFsPath(entry.path, currentDir));
		if (matched) return { decision: matched.decision, matchedPath: matched.rawKey };
		const parentDir = dirname(currentDir);
		if (parentDir === currentDir) return { decision: null, matchedPath: null };
		currentDir = parentDir;
	}
}

export function writePiProjectTrustDecision(
	cwd: string,
	decision: boolean | null,
	agentDir?: string,
): PiProjectTrustState {
	const dir = agentDir ?? resolvePiAgentDir();
	const trustPath = join(dir, "trust.json");
	mkdirSync(dir, { recursive: true });
	const data: Record<string, boolean> = {};
	if (existsSync(trustPath)) {
		try {
			const parsed: unknown = JSON.parse(readFileSync(trustPath, "utf8").replace(/^\uFEFF/, ""));
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
					if (value === true || value === false) data[key] = value;
				}
			}
		} catch {
			// Fall back to a clean object if the existing file is unreadable or corrupt.
		}
	}
	const canonicalCwd = canonicalizeFsPath(cwd);
	for (const existingKey of Object.keys(data)) {
		if (sameFsPath(canonicalizeFsPath(existingKey), canonicalCwd)) {
			delete data[existingKey];
		}
	}
	if (decision === true || decision === false) {
		data[canonicalCwd] = decision;
	}
	const tempPath = `${trustPath}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
	renameSync(tempPath, trustPath);
	return readPiProjectTrustState(cwd, agentDir);
}
