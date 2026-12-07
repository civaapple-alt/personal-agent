/** Recovers a delegation task from the Pi session when the run was stored before `promptText`. */

import { closeSync, existsSync, openSync, readSync } from "node:fs";
import type { UnifiedTaskRunRecord } from "./run-state-rows.ts";

const SCAN_BYTES = 8 * 1024 * 1024;

export function firstSessionUserText(sessionFile: string): string | null {
	if (!sessionFile || !existsSync(sessionFile)) return null;
	const fd = openSync(sessionFile, "r");
	try {
		const buf = Buffer.alloc(SCAN_BYTES);
		const read = readSync(fd, buf, 0, SCAN_BYTES, 0);
		const lines = buf.subarray(0, read).toString("utf8").split("\n");
		if (read === SCAN_BYTES) lines.pop();
		for (const line of lines) {
			if (!line.includes('"role":"user"') && !line.includes('"role": "user"')) continue;
			const text = userTextFromLine(line);
			if (text) return text;
		}
		return null;
	} finally {
		closeSync(fd);
	}
}

/** Fills `promptText` from the session for older delegation runs that only kept a title. */
export function withDelegationTask(run: UnifiedTaskRunRecord): UnifiedTaskRunRecord {
	if (run.triggerSource !== "main_delegation" || run.promptText?.trim() || !run.piSessionFile) return run;
	const task = firstSessionUserText(run.piSessionFile);
	return task ? { ...run, promptText: task } : run;
}

function userTextFromLine(line: string): string | null {
	try {
		const parsed = JSON.parse(line) as { type?: string; message?: unknown };
		if (parsed.type !== "message") return null;
		return userText(parsed.message);
	} catch {
		return null;
	}
}

function userText(message: unknown): string | null {
	if (!message || typeof message !== "object") return null;
	const record = message as { role?: unknown; content?: unknown };
	if (record.role !== "user") return null;
	if (typeof record.content === "string") return record.content.trim() || null;
	if (!Array.isArray(record.content)) return null;
	const text = record.content
		.flatMap((part) => {
			if (!part || typeof part !== "object") return [];
			const value = (part as { text?: unknown }).text;
			return typeof value === "string" ? [value] : [];
		})
		.join("\n")
		.trim();
	return text || null;
}
