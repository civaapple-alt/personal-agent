/** Deterministic Pi `.jsonl` transcript parsing, secret/path redaction, and session file discovery for Session Insights. */
import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { SessionInsightSessionSummary } from "@pa/contracts/session-insights";

export interface SessionInsightSource {
	sessionFile: string;
	sessionId?: string;
	/** Project id for navigation (legacy field name kept for wire compatibility). */
	matterId?: string | null;
	chatId?: string | null;
	memberId?: string | null;
	memberName?: string | null;
	updatedAt?: string;
}

interface ParsedToolCall {
	id: string;
	name: string;
	args: Record<string, unknown>;
}

interface ParsedCommandRun {
	commandKey: string;
	rawCommand: string;
	isError: boolean;
	errorSnippet?: string;
}

export interface ParsedSession {
	summary: SessionInsightSessionSummary;
	listedSkills: Set<string>;
	loadedSkills: Set<string>;
	fileEdits: Map<string, number>;
	commandRuns: ParsedCommandRun[];
	consecutiveRepeatMax: { tool: string; count: number; sample: string } | null;
	claimedTestsPassedWithoutRun: boolean;
	userInstructions: string[];
	toolStats: Map<string, { calls: number; errors: number }>;
	modelStats: Map<string, { costUsd: number; calls: number }>;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
	[/-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----/g, "[redacted-private-key]"],
	[/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [redacted]"],
	[
		/\b(?:sk-[A-Za-z0-9_-]{16,}|pat_[A-Za-z0-9_-]{12,}|gh[pou]_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{12,})\b/g,
		"[redacted]",
	],
	[/:\/\/([^/\s:@]+):([^/\s@]+)@/g, "://[redacted]@"],
	[/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]"],
];

/** Best-effort local redaction for home paths, credentials, tokens, private keys, and emails. */
export function redactInsightText(input: string, homePath: string = homedir()): string {
	let out = input;
	if (homePath && homePath.length > 1) {
		out = out.split(homePath).join("~");
	}
	for (const [pattern, replacement] of SECRET_PATTERNS) {
		out = out.replace(pattern, replacement);
	}
	return out;
}

export function truncateLine(text: string, maxLen = 140): string {
	const single = text.replace(/\s+/g, " ").trim();
	if (single.length <= maxLen) return single;
	return `${single.slice(0, maxLen - 1)}…`;
}

function extractTextParts(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const item of content) {
		if (!item || typeof item !== "object") continue;
		const rec = item as Record<string, unknown>;
		if (rec.type === "text" && typeof rec.text === "string") {
			parts.push(rec.text);
		}
	}
	return parts.join("\n");
}

function extractAvailableSkillsFromText(text: string, target: Set<string>): void {
	if (!text.includes("<available_skills>") && !text.includes("<name>")) return;
	for (const match of text.matchAll(/<skill>[\s\S]*?<name>\s*([a-zA-Z0-9._-]+)\s*<\/name>[\s\S]*?<\/skill>/g)) {
		if (match[1]) target.add(match[1]);
	}
}

function normalizeShellCommandKey(raw: string): string {
	const firstLine = raw.trim().split(/\r?\n/)[0]?.trim() ?? "";
	const tokens = firstLine.split(/\s+/).filter(Boolean);
	if (tokens.length === 0) return "";
	// Group by first 2-3 meaningful tokens (e.g. `npm test`, `npm run check`, `git status`, `node --test`)
	const take = tokens[0] === "npm" && tokens[1] === "run" ? 3 : Math.min(2, tokens.length);
	return tokens.slice(0, take).join(" ");
}

function isTestCommand(raw: string): boolean {
	return /\b(?:npm\s+(?:run\s+)?test|node\s+--test|vitest|jest|pytest|bun\s+test|cargo\s+test|go\s+test|phpunit|rspec)\b/i.test(
		raw,
	);
}

function claimsTestsPassed(text: string): boolean {
	return /(?:all\s+tests?\s+(?:passed|pass)|tests?\s+passed|测试(?:全部)?通过|单测(?:全部)?通过|全部\s*\d+\s*(?:项|个)?测试通过)/i.test(
		text,
	);
}

function normalizeInstruction(text: string): string {
	const cleaned = text
		.replace(/<pa_runtime_context>[\s\S]*?<\/pa_runtime_context>/g, "")
		.replace(/\[Current worker startup evidence\][\s\S]*?\[\/Current worker startup evidence\]/g, "")
		.replace(/\[PA workbench reference for this turn\][\s\S]*?\[\/PA workbench reference\]/g, "")
		.trim();
	const lines = cleaned
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length >= 12 && !line.startsWith("#") && !line.startsWith("Recent messages"));
	return (lines.at(-1) ?? cleaned).replace(/\s+/g, " ").trim();
}

function parseSessionNumber(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Parse one Pi `.jsonl` session transcript with fixed deterministic rules. */
export function analyzePiSessionFile(source: SessionInsightSource): ParsedSession | null {
	if (!source.sessionFile || !existsSync(source.sessionFile)) return null;
	let raw: string;
	try {
		raw = readFileSync(source.sessionFile, "utf8");
	} catch {
		return null;
	}
	const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
	if (lines.length === 0) return null;

	let sessionId = source.sessionId ?? basename(source.sessionFile, ".jsonl");
	let startedAt: string | undefined;
	let updatedAt = source.updatedAt;
	let title: string | undefined;
	let turns = 0;
	let toolCallsCount = 0;
	let toolErrorsCount = 0;
	let inputTokens = 0;
	let outputTokens = 0;
	let cacheReadTokens = 0;
	let cacheWriteTokens = 0;
	let costUsd = 0;

	const listedSkills = new Set<string>();
	const loadedSkills = new Set<string>();
	const fileEdits = new Map<string, number>();
	const commandRuns: ParsedCommandRun[] = [];
	const toolStats = new Map<string, { calls: number; errors: number }>();
	const modelStats = new Map<string, { costUsd: number; calls: number }>();
	const userInstructions: string[] = [];
	const pendingCalls = new Map<string, ParsedToolCall>();

	let lastCallSig = "";
	let repeatRun = 0;
	let consecutiveRepeatMax: { tool: string; count: number; sample: string } | null = null;
	let ranAnyTestCommand = false;
	let claimedTestsPassed = false;

	const recordToolCall = (call: ParsedToolCall) => {
		toolCallsCount += 1;
		pendingCalls.set(call.id, call);
		const stat = toolStats.get(call.name) ?? { calls: 0, errors: 0 };
		stat.calls += 1;
		toolStats.set(call.name, stat);

		const sig = `${call.name}:${JSON.stringify(call.args)}`;
		if (sig === lastCallSig) {
			repeatRun += 1;
		} else {
			lastCallSig = sig;
			repeatRun = 1;
		}
		if (repeatRun >= 3 && (!consecutiveRepeatMax || repeatRun > consecutiveRepeatMax.count)) {
			consecutiveRepeatMax = {
				tool: call.name,
				count: repeatRun,
				sample: truncateLine(redactInsightText(JSON.stringify(call.args)), 100),
			};
		}

		if (call.name === "load_available_skill" && typeof call.args.name === "string") {
			loadedSkills.add(call.args.name.trim());
		}
		if (call.name === "read" && typeof call.args.path === "string" && call.args.path.endsWith("SKILL.md")) {
			const parts = call.args.path.replaceAll("\\", "/").split("/");
			const skillFolder = parts.at(-2);
			if (skillFolder) loadedSkills.add(skillFolder);
		}
		if ((call.name === "edit" || call.name === "write") && typeof call.args.path === "string") {
			const cleanPath = redactInsightText(call.args.path.trim());
			fileEdits.set(cleanPath, (fileEdits.get(cleanPath) ?? 0) + 1);
		}
		if ((call.name === "bash" || call.name === "powershell") && typeof call.args.command === "string") {
			if (isTestCommand(call.args.command)) ranAnyTestCommand = true;
		}
	};

	for (const line of lines) {
		let entry: Record<string, unknown>;
		try {
			const parsed = JSON.parse(line);
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
			entry = parsed as Record<string, unknown>;
		} catch {
			continue;
		}

		if (typeof entry.timestamp === "string") {
			if (!startedAt) startedAt = entry.timestamp;
			updatedAt = entry.timestamp;
		}
		if (entry.type === "session") {
			if (typeof entry.id === "string" && entry.id.trim()) sessionId = entry.id.trim();
			continue;
		}

		const msg =
			entry.type === "message" && entry.message && typeof entry.message === "object"
				? (entry.message as Record<string, unknown>)
				: entry;
		const role = typeof msg.role === "string" ? msg.role : undefined;

		if (role === "user") {
			turns += 1;
			const text = extractTextParts(msg.content);
			extractAvailableSkillsFromText(text, listedSkills);
			const norm = normalizeInstruction(text);
			if (norm.length >= 12) {
				if (!title) title = truncateLine(redactInsightText(norm), 80);
				userInstructions.push(norm);
			}
		} else if (role === "system" || role === "custom") {
			const text = extractTextParts(msg.content);
			extractAvailableSkillsFromText(text, listedSkills);
		} else if (role === "assistant") {
			const text = extractTextParts(msg.content);
			if (text && claimsTestsPassed(text)) claimedTestsPassed = true;

			const provider = typeof msg.provider === "string" ? msg.provider : undefined;
			const model = typeof msg.model === "string" ? msg.model : undefined;
			const modelKey = provider && model ? `${provider}/${model}` : (model ?? "unknown");
			const usage = msg.usage && typeof msg.usage === "object" ? (msg.usage as Record<string, unknown>) : null;
			if (usage) {
				inputTokens += parseSessionNumber(usage.input);
				outputTokens += parseSessionNumber(usage.output);
				cacheReadTokens += parseSessionNumber(usage.cacheRead);
				cacheWriteTokens += parseSessionNumber(usage.cacheWrite);
				const costObj =
					usage.cost && typeof usage.cost === "object" ? (usage.cost as Record<string, unknown>) : null;
				const msgCost = parseSessionNumber(costObj?.total);
				costUsd += msgCost;
				const mStat = modelStats.get(modelKey) ?? { costUsd: 0, calls: 0 };
				mStat.costUsd += msgCost;
				mStat.calls += 1;
				modelStats.set(modelKey, mStat);
			}

			if (Array.isArray(msg.content)) {
				for (const block of msg.content) {
					if (!block || typeof block !== "object") continue;
					const rec = block as Record<string, unknown>;
					if (rec.type === "toolCall" && typeof rec.name === "string") {
						const id = typeof rec.id === "string" ? rec.id : `call_${toolCallsCount}`;
						const args =
							rec.arguments && typeof rec.arguments === "object" && !Array.isArray(rec.arguments)
								? (rec.arguments as Record<string, unknown>)
								: {};
						recordToolCall({ id, name: rec.name, args });
					}
				}
			}
		} else if (role === "toolResult") {
			const toolCallId = typeof msg.toolCallId === "string" ? msg.toolCallId : undefined;
			const toolName =
				typeof msg.toolName === "string"
					? msg.toolName
					: toolCallId
						? pendingCalls.get(toolCallId)?.name
						: undefined;
			const isError = msg.isError === true;
			if (isError) {
				toolErrorsCount += 1;
				if (toolName) {
					const stat = toolStats.get(toolName) ?? { calls: 0, errors: 0 };
					stat.errors += 1;
					toolStats.set(toolName, stat);
				}
			}
			const pending = toolCallId ? pendingCalls.get(toolCallId) : undefined;
			if (pending && (pending.name === "bash" || pending.name === "powershell")) {
				const rawCommand = typeof pending.args.command === "string" ? pending.args.command : "";
				const commandKey = normalizeShellCommandKey(rawCommand);
				if (commandKey) {
					const resultText = extractTextParts(msg.content);
					commandRuns.push({
						commandKey,
						rawCommand: redactInsightText(rawCommand),
						isError,
						...(isError && resultText ? { errorSnippet: truncateLine(redactInsightText(resultText), 120) } : {}),
					});
				}
			}
		}
	}

	if (!updatedAt) {
		try {
			updatedAt = statSync(source.sessionFile).mtime.toISOString();
		} catch {
			// Ignore stat failure
		}
	}

	return {
		summary: {
			sessionId,
			matterId: source.matterId ?? null,
			chatId: source.chatId ?? null,
			memberId: source.memberId ?? null,
			memberName: source.memberName ?? null,
			title,
			startedAt,
			updatedAt,
			turns,
			toolCalls: toolCallsCount,
			toolErrors: toolErrorsCount,
			inputTokens,
			outputTokens,
			cacheReadTokens,
			cacheWriteTokens,
			costUsd: Number(costUsd.toFixed(6)),
			models: [...modelStats.keys()].sort(),
		},
		listedSkills,
		loadedSkills,
		fileEdits,
		commandRuns,
		consecutiveRepeatMax,
		claimedTestsPassedWithoutRun: claimedTestsPassed && !ranAnyTestCommand,
		userInstructions,
		toolStats,
		modelStats,
	};
}

/** Recursively discover `.jsonl` Pi session files under a sessions directory. */
export function discoverPiSessionFiles(sessionDir: string, limit = 50): SessionInsightSource[] {
	if (!sessionDir || !existsSync(sessionDir)) return [];
	const found: Array<{ file: string; mtimeMs: number }> = [];
	const visit = (dir: string, depth: number) => {
		if (depth > 4) return;
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				visit(full, depth + 1);
			} else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
				try {
					found.push({ file: full, mtimeMs: statSync(full).mtimeMs });
				} catch {
					// Ignore unreadable files
				}
			}
		}
	};
	visit(resolve(sessionDir), 0);
	found.sort((a, b) => b.mtimeMs - a.mtimeMs);
	return found.slice(0, limit).map((item) => ({
		sessionFile: item.file,
		updatedAt: new Date(item.mtimeMs).toISOString(),
	}));
}
