#!/usr/bin/env node
/**
 * Read-only retrospective inspector for Personal Agent (PA) chats and Projects.
 *
 * Reads a repo chat (`#/repo-chats/<chatId>`) or a Project (`#/projects/<projectId>`) from the
 * workbench HTTP API (personal loopback or authenticated team mode) or, explicitly, from SQLite.
 * Never writes data or triggers AI turns; password login creates a temporary auth session.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "../../../..");
const INSIGHTS_SCRIPT = resolve(REPO_ROOT, "pa-extensions/self-inspect/skills/pa-self-inspection/scripts/session-insights.mjs");
const SELF = "node .agents/skills/pa-matter-retrospective/scripts/inspect-chat.mjs";
/** Title of a host-woken Main round after subagents settle; recorded with trigger `user_main`. */
const AGGREGATION_TITLE = "汇总子代理结果";

function printHelp() {
	console.log(`Usage:
  ${SELF} <chat-or-project-url-or-id> [options]
  ${SELF} --recent [N] [options]

Targets:
  http://127.0.0.1:4310/#/repo-chats/chat_xxx   repo chat (Main + lightweight subagents)
  http://127.0.0.1:4310/#/projects/proj_xxx     Project (Main + named subagents, board, events)
  chat_xxx | proj_xxx                           bare id

Options:
  --source <auto|api|db>   HTTP by default; db reads local SQLite read-only
  --local-db               Add DB-only evidence (project events) and fall back to SQLite when the
                           server is unreachable (never on HTTP errors such as 401/403)
  --base-url <url>         Workbench base URL (default: from target URL or http://127.0.0.1:4310)
  --token <token>          Access token (or env PA_TOKEN)
  --email / --password     Temporary login (or env PA_EMAIL / PA_PASSWORD); logged out afterwards
  --db <path>              SQLite path (default: <dataDir>/personal-agent.db; env PA_DB_PATH / PA_DATA_DIR)
  --sessions               Parse each run's Pi session JSONL (read-only, local files)
  --insights               Append deterministic session insights (session-insights.mjs --chat)
  --full                   Do not truncate prompts, outputs or tool previews
  --json                   Structured JSON instead of Markdown
  --recent [N]             List the N most recently active chats (default 10)
  -h, --help               Show this help`);
}

function parseArgs(argv) {
	const opts = {
		target: null,
		source: "auto",
		baseUrl: null,
		token: process.env.PA_TOKEN || null,
		email: process.env.PA_EMAIL || null,
		password: process.env.PA_PASSWORD || null,
		dbPath: null,
		localDb: false,
		sessions: false,
		insights: false,
		full: false,
		json: false,
		recent: null,
		help: false,
	};
	const flags = { "--local-db": "localDb", "--sessions": "sessions", "--insights": "insights", "--full": "full", "--json": "json" };
	const values = { "--source": "source", "--base-url": "baseUrl", "--token": "token", "--email": "email", "--password": "password", "--db": "dbPath" };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "-h" || arg === "--help") opts.help = true;
		else if (flags[arg]) opts[flags[arg]] = true;
		else if (values[arg]) opts[values[arg]] = argv[++i] ?? null;
		else if (arg === "--recent") {
			const next = argv[i + 1];
			opts.recent = next && /^\d+$/u.test(next) ? Number.parseInt(argv[++i], 10) : 10;
		} else if (!arg.startsWith("-") && !opts.target) opts.target = arg;
		else throw new Error(`Unknown argument: ${arg}`);
	}
	if (!["auto", "api", "db"].includes(opts.source)) throw new Error(`Invalid --source: ${opts.source} (expected auto|api|db)`);
	return opts;
}

export function parseTarget(target) {
	if (!target) return { kind: null, id: null, origin: null };
	const trimmed = target.trim();
	let id = trimmed;
	let origin = null;
	if (/^https?:\/\//iu.test(trimmed)) {
		const url = new URL(trimmed);
		const host = url.hostname === "0.0.0.0" ? "127.0.0.1" : url.hostname;
		origin = `${url.protocol}//${host}${url.port ? `:${url.port}` : ""}`;
		const match = `${url.hash}${url.pathname}`.match(/\/(repo-chats|chats|projects)\/([^/?#]+)/u);
		if (!match) throw new Error(`Cannot find a chat or project id in ${trimmed}`);
		id = decodeURIComponent(match[2]);
	}
	if (id.startsWith("proj_")) return { kind: "project", id, origin };
	if (id.startsWith("chat_")) return { kind: "chat", id, origin };
	throw new Error(`Unrecognised id "${id}" (expected chat_* or proj_*)`);
}

function defaultBaseUrl(origin) {
	if (origin) return origin;
	const raw = process.env.PA_HOST || "127.0.0.1";
	const host = raw === "0.0.0.0" || raw === "::" ? "127.0.0.1" : raw;
	return `http://${host}:${process.env.PA_PORT || process.env.PORT || "4310"}`;
}

function defaultDbPath() {
	if (process.env.PA_DB_PATH) return resolve(process.env.PA_DB_PATH);
	const dataDir = process.env.PA_DATA_DIR ? resolve(process.env.PA_DATA_DIR) : resolve(REPO_ROOT, ".data");
	return resolve(dataDir, "personal-agent.db");
}

function gitHead() {
	try {
		return execFileSync("git", ["-C", REPO_ROOT, "log", "-1", "--format=%h %cs %s"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return null;
	}
}

function parseJson(raw, fallback = null) {
	if (typeof raw !== "string" || !raw) return fallback;
	try {
		return JSON.parse(raw);
	} catch {
		return fallback;
	}
}

function clip(text, max, full) {
	if (typeof text !== "string") return "";
	if (full || text.length <= max) return text;
	return `${text.slice(0, max)}…[truncated, ${text.length} chars]`;
}

// ---------- HTTP ----------

async function request(url, init = {}, timeoutMs = 5000) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(url, { ...init, signal: controller.signal });
		const text = await res.text();
		return { ok: res.ok, status: res.status, body: parseJson(text, { raw: text }), headers: res.headers };
	} catch (error) {
		return { ok: false, status: 0, error: error instanceof Error ? error.message : String(error), body: null };
	} finally {
		clearTimeout(timer);
	}
}

function apiClient(baseUrl, token) {
	const headers = { Accept: "application/json" };
	if (token) headers.Authorization = `Bearer ${token}`;
	return (path) => request(`${baseUrl}${path}`, { headers });
}

async function login(baseUrl, email, password) {
	const res = await request(`${baseUrl}/api/auth/login`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Accept: "application/json", Origin: baseUrl },
		body: JSON.stringify({ email, password }),
	});
	if (!res.ok) throw new Error(`login failed: HTTP ${res.status || res.error}`);
	const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie")];
	const token = cookies.filter(Boolean).join("; ").match(/pa_session=([^;]+)/u)?.[1]?.trim();
	if (!token) throw new Error("login succeeded without a session token");
	return token;
}

async function logout(baseUrl, token) {
	await request(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: baseUrl } }, 3000);
}

function httpFailure(res, what) {
	const detail = res.body?.error ?? res.error ?? "";
	return Object.assign(new Error(`${what}: HTTP ${res.status || "unreachable"}${detail ? ` (${detail})` : ""}`), {
		unreachable: res.status === 0,
	});
}

async function loadFromApi(get, target) {
	const runtime = await get("/api/runtime");
	if (target.kind === "chat") {
		const res = await get(`/api/chats/${encodeURIComponent(target.id)}/runs`);
		if (!res.ok) throw httpFailure(res, "GET /api/chats/:id/runs");
		const { chat, runs = [], running = false, pendingDialogs = [] } = res.body;
		if (chat.projectId) return loadFromApi(get, { kind: "project", id: chat.projectId });
		return { project: null, chats: [chat], boardMembers: [], runs, running, pendingDialogs, events: null, runtime: runtime.ok ? runtime.body : null };
	}
	const board = await get(`/api/projects/${encodeURIComponent(target.id)}/board`);
	if (!board.ok) throw httpFailure(board, "GET /api/projects/:id/board");
	const runs = await get(`/api/projects/${encodeURIComponent(target.id)}/runs`);
	if (!runs.ok) throw httpFailure(runs, "GET /api/projects/:id/runs");
	const chats = await get(`/api/chats?projectId=${encodeURIComponent(target.id)}`);
	return {
		project: board.body.project,
		members: board.body.members ?? [],
		chats: chats.ok ? chats.body.chats : [],
		boardMembers: board.body.boardMembers ?? [],
		runs: runs.body.runs ?? [],
		running: null,
		pendingDialogs: board.body.pendingDialogs ?? [],
		events: null,
		runtime: runtime.ok ? runtime.body : null,
	};
}

async function recentFromApi(get, limit) {
	const [chats, projects] = await Promise.all([get("/api/chats"), get("/api/projects")]);
	if (!chats.ok) throw httpFailure(chats, "GET /api/chats");
	const items = chats.body.chats.map((c) => ({
		kind: "chat",
		id: c.id,
		title: c.title,
		workspaceId: c.workspaceId,
		status: c.status,
		lastActivityAt: c.lastActivityAt ?? c.updatedAt,
	}));
	for (const p of projects.ok ? projects.body.projects : []) {
		items.push({ kind: "project", id: p.id, title: p.name, workspaceId: null, status: p.status, lastActivityAt: p.updatedAt });
	}
	return items.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt)).slice(0, limit);
}

// ---------- SQLite (read-only) ----------

function openDb(dbPath) {
	if (!existsSync(dbPath)) throw new Error(`SQLite database not found: ${dbPath}`);
	return new DatabaseSync(dbPath, { readOnly: true });
}

function runFromRow(row) {
	return {
		id: row.id,
		chatId: row.chat_id,
		projectId: row.project_id ?? null,
		parentRunId: row.parent_run_id ?? null,
		instanceName: row.instance_name,
		profileId: row.profile_id ?? null,
		tools: parseJson(row.tools_json, []),
		title: row.title,
		promptText: row.prompt_text || undefined,
		triggerSource: row.trigger_source,
		artifacts: parseJson(row.artifacts_json, []),
		toolCards: parseJson(row.tool_cards_json, []),
		status: row.status,
		requestedModel: parseJson(row.requested_model_json),
		actualModel: parseJson(row.actual_model_json),
		piSessionFile: row.pi_session_file ?? null,
		errorMessage: row.error_message ?? null,
		outputText: row.output_text ?? "",
		startedAt: row.started_at ?? null,
		endedAt: row.ended_at ?? null,
		createdAt: row.created_at,
	};
}

function chatFromRow(row) {
	return {
		id: row.id,
		projectId: row.project_id ?? null,
		workspaceId: row.workspace_id ?? null,
		chatRole: row.chat_role,
		instanceName: row.instance_name ?? null,
		title: row.title,
		status: row.status,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function projectEvents(db, projectId) {
	return db
		.prepare("SELECT seq, event_type, producer, consumer, run_id, payload_json, wakeup_suppressed, created_at FROM project_events WHERE project_id = ? ORDER BY seq")
		.all(projectId)
		.map((e) => ({
			seq: e.seq,
			type: e.event_type,
			producer: e.producer,
			consumer: e.consumer,
			runId: e.run_id ?? null,
			wakeupSuppressed: Boolean(e.wakeup_suppressed),
			createdAt: e.created_at,
			payload: parseJson(e.payload_json, {}),
		}));
}

export function loadFromDb(dbPath, target) {
	const db = openDb(dbPath);
	try {
		let projectId = target.kind === "project" ? target.id : null;
		if (target.kind === "chat") {
			const row = db.prepare("SELECT * FROM chats WHERE id = ?").get(target.id);
			if (!row) throw new Error(`Chat not found in ${dbPath}: ${target.id}`);
			if (!row.project_id) {
				const runs = db.prepare("SELECT * FROM task_runs WHERE chat_id = ? ORDER BY created_at, id").all(target.id).map(runFromRow);
				return { project: null, chats: [chatFromRow(row)], boardMembers: [], runs, running: null, pendingDialogs: null, events: null, runtime: null };
			}
			projectId = row.project_id;
		}
		const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId);
		if (!project) throw new Error(`Project not found in ${dbPath}: ${projectId}`);
		return {
			project: { id: project.id, name: project.name, summary: project.summary, status: project.status, orgId: project.org_id ?? null },
			chats: db.prepare("SELECT * FROM chats WHERE project_id = ? ORDER BY created_at").all(projectId).map(chatFromRow),
			boardMembers: db
				.prepare("SELECT instance_name, profile_name, tools_json, created_at FROM unified_board_members WHERE project_id = ? ORDER BY created_at")
				.all(projectId)
				.map((m) => ({ instanceName: m.instance_name, profileName: m.profile_name, tools: parseJson(m.tools_json, []), createdAt: m.created_at })),
			runs: db.prepare("SELECT * FROM task_runs WHERE project_id = ? ORDER BY created_at, id").all(projectId).map(runFromRow),
			running: null,
			pendingDialogs: null,
			events: projectEvents(db, projectId),
			runtime: null,
		};
	} finally {
		db.close();
	}
}

export function recentFromDb(dbPath, limit) {
	const db = openDb(dbPath);
	try {
		return db
			.prepare(
				`SELECT c.id, c.project_id, c.workspace_id, c.title, c.status, p.name AS project_name,
					COALESCE((SELECT MAX(r.created_at) FROM task_runs r WHERE r.chat_id = c.id), c.updated_at) AS last_activity_at
				FROM chats c LEFT JOIN projects p ON p.id = c.project_id
				WHERE c.chat_role = 'main' ORDER BY last_activity_at DESC LIMIT ?`,
			)
			.all(limit)
			.map((r) =>
				r.project_id
					? { kind: "project", id: r.project_id, title: r.project_name ?? r.title, workspaceId: null, status: r.status, lastActivityAt: r.last_activity_at }
					: { kind: "chat", id: r.id, title: r.title, workspaceId: r.workspace_id ?? null, status: r.status, lastActivityAt: r.last_activity_at },
			);
	} finally {
		db.close();
	}
}

// ---------- Pi sessions & insights ----------

export function inspectSession(sessionFile, full) {
	if (!sessionFile || !existsSync(sessionFile)) return { sessionFile, exists: false, turns: [] };
	const lines = readFileSync(sessionFile, "utf8").split(/\r?\n/u).filter(Boolean);
	const summary = { sessionFile, exists: true, lineCount: lines.length, header: null, compactions: 0, turns: [] };
	let turn = null;
	const textOf = (parts) =>
		parts
			.filter((p) => p.type === "text")
			.map((p) => p.text ?? "")
			.join("\n");
	for (let i = 0; i < lines.length; i += 1) {
		const obj = parseJson(lines[i]);
		if (!obj) continue;
		if (obj.type === "session") summary.header = { id: obj.id, cwd: obj.cwd, timestamp: obj.timestamp };
		else if (obj.type === "compaction") summary.compactions += 1;
		if (obj.type !== "message") continue;
		const msg = obj.message ?? {};
		const parts = Array.isArray(msg.content) ? msg.content : typeof msg.content === "string" ? [{ type: "text", text: msg.content }] : [];
		if (msg.role === "user") {
			const text = textOf(parts);
			turn = { line: i + 1, timestamp: obj.timestamp, userChars: text.length, userPreview: clip(text, 240, full), toolCalls: [], toolResults: [], assistantChars: 0 };
			summary.turns.push(turn);
		} else if (msg.role === "assistant") {
			if (!turn) {
				turn = { line: i + 1, timestamp: obj.timestamp, userChars: 0, userPreview: "", toolCalls: [], toolResults: [], assistantChars: 0 };
				summary.turns.push(turn);
			}
			for (const part of parts) {
				if (part.type === "toolCall") turn.toolCalls.push({ name: part.name, args: clip(JSON.stringify(part.arguments ?? {}), 240, full) });
				else if (part.type === "text") turn.assistantChars += (part.text ?? "").length;
			}
		} else if (msg.role === "toolResult" && turn) {
			const text = textOf(parts);
			turn.toolResults.push({ toolName: msg.toolName, isError: Boolean(msg.isError), chars: text.length, preview: clip(text, 280, full) });
		}
	}
	return summary;
}

function runInsights(chatId, dbPath) {
	if (!existsSync(INSIGHTS_SCRIPT)) return { chatId, error: `missing ${INSIGHTS_SCRIPT}` };
	try {
		const out = execFileSync(process.execPath, [INSIGHTS_SCRIPT, "--chat", chatId, "--db", dbPath, "--json"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});
		return { chatId, result: parseJson(out, { raw: out }) };
	} catch (error) {
		return { chatId, error: error instanceof Error ? error.message : String(error) };
	}
}

// ---------- Report ----------

function durationOf(run) {
	if (!run.startedAt || !run.endedAt) return null;
	const total = Math.max(0, Math.round((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000));
	if (Number.isNaN(total)) return null;
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	return h ? `${h}h ${m}m ${s}s` : m ? `${m}m ${s}s` : `${s}s`;
}

function modelOf(m) {
	return m ? `${m.provider}/${m.model}${m.thinkingLevel ? ` (${m.thinkingLevel})` : ""}` : null;
}

export function buildReport(data, opts) {
	const runs = [...data.runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	const byId = new Map(runs.map((r) => [r.id, r]));
	const gaps = [];
	if (data.events === null && data.project) gaps.push("Project events (task.dispatched / settled / steered) are DB-only; add --local-db or --source db.");
	if (data.pendingDialogs === null) gaps.push("Pending DialogBroker questions live in server memory; only the HTTP source reports them.");
	if (!opts.sessions) gaps.push("Pi session transcripts not read; add --sessions for injected context and tool arguments.");
	if (runs.some((r) => !r.piSessionFile)) gaps.push("Some runs have no pi_session_file (never started, or older history).");
	gaps.push("Tool cards only keep a summary per call; check --sessions or the session JSONL before concluding a tool was not called.");
	return {
		generatedAt: new Date().toISOString(),
		repoHead: gitHead(),
		source: opts.sourceUsed,
		target: opts.target,
		project: data.project,
		chats: data.chats,
		boardMembers: data.boardMembers,
		running: data.running,
		pendingDialogs: data.pendingDialogs,
		runtime: data.runtime?.base
			? {
					pi: data.runtime.base.version ?? null,
					node: data.runtime.base.nodeVersion ?? null,
					sessionMode: data.runtime.base.sessionMode ?? null,
					extensions: Array.isArray(data.runtime.extensions) ? data.runtime.extensions.length : null,
					checkedAt: data.runtime.checkedAt ?? null,
				}
			: null,
		runs: runs.map((r) => ({
			id: r.id,
			chatId: r.chatId,
			createdAt: r.createdAt,
			instanceName: r.instanceName,
			triggerSource: r.triggerSource,
			aggregationWake: r.triggerSource === "user_main" && r.title === AGGREGATION_TITLE,
			status: r.status,
			duration: durationOf(r),
			model: modelOf(r.actualModel) ?? (r.requestedModel ? `${modelOf(r.requestedModel)} (requested)` : null),
			parentRunId: r.parentRunId,
			parentInstance: r.parentRunId ? (byId.get(r.parentRunId)?.instanceName ?? "unknown") : null,
			prompt: clip(r.promptText || r.title || "", 400, opts.full),
			output: clip(r.outputText ?? "", 600, opts.full),
			tools: (r.toolCards ?? []).map((c) => c.toolName),
			artifacts: (r.artifacts ?? []).map((a) => `${a.kind}: ${a.label}${a.path ? ` (${a.path})` : ""}`),
			error: r.errorMessage,
			piSessionFile: r.piSessionFile,
		})),
		events: data.events,
		sessions: opts.sessions ? [...new Set(runs.map((r) => r.piSessionFile).filter(Boolean))].map((f) => inspectSession(f, opts.full)) : null,
		insights: opts.insights ? data.chats.map((c) => runInsights(c.id, opts.dbPath)) : null,
		gaps,
	};
}

function renderReport(r) {
	const out = [];
	const head = r.project ? `Project「${r.project.name}」 (${r.project.id})` : `Repo chat「${r.chats[0]?.title || "未命名"}」 (${r.chats[0]?.id})`;
	out.push(`# Retrospective evidence: ${head}`, "");
	out.push(`- Source: ${r.source} · generated ${r.generatedAt}`, `- Repo HEAD: ${r.repoHead ?? "unknown"} (current checkout, not necessarily the version that ran)`);
	if (r.runtime) out.push(`- Runtime: ${JSON.stringify(r.runtime)}`);
	if (!r.project && r.chats[0]) out.push(`- Workspace: ${r.chats[0].workspaceId ?? "none"} · status ${r.chats[0].status}${r.running ? " · running" : ""}`);
	out.push("", "## Chats", "");
	for (const c of r.chats) out.push(`- ${c.chatRole}${c.instanceName ? ` @${c.instanceName}` : ""} · ${c.id} · ${c.title || "-"} · ${c.status}`);
	if (r.boardMembers.length) {
		out.push("", "## Board members", "");
		for (const m of r.boardMembers) out.push(`- @${m.instanceName} (${m.profileName}) tools: ${(m.tools ?? []).join(", ") || "-"}`);
	}
	out.push("", `## Run timeline (${r.runs.length})`, "");
	for (const run of r.runs) {
		const trigger = run.aggregationWake ? `${run.triggerSource} (aggregation wake-up)` : run.triggerSource;
		const meta = [trigger, run.status, run.duration && `用时 ${run.duration}`, run.model].filter(Boolean).join(" · ");
		out.push(`### ${run.createdAt} @${run.instanceName} — ${meta}`, "", `- run ${run.id}${run.parentRunId ? ` · parent ${run.parentRunId} (@${run.parentInstance})` : ""}`);
		if (run.prompt) out.push(`- Prompt: ${run.prompt.replace(/\n/gu, " ⏎ ")}`);
		if (run.tools.length) out.push(`- Tools: ${run.tools.join(", ")}`);
		if (run.artifacts.length) out.push(`- Artifacts: ${run.artifacts.join("; ")}`);
		if (run.error) out.push(`- Error: ${run.error}`);
		if (run.output) out.push(`- Output: ${run.output.replace(/\n/gu, " ⏎ ")}`);
		out.push("");
	}
	if (r.events) {
		out.push(`## Project events (${r.events.length})`, "");
		for (const e of r.events) out.push(`- #${e.seq} ${e.createdAt} ${e.type} ${e.producer} → ${e.consumer}${e.runId ? ` run ${e.runId}` : ""}${e.wakeupSuppressed ? " · wakeup_suppressed=1" : ""}`);
		out.push("");
	}
	if (r.pendingDialogs?.length) {
		out.push("## Pending dialogs", "");
		for (const d of r.pendingDialogs) out.push(`- ${d.id} from ${d.memberName}: ${d.request?.title?.split("\n")[0] ?? ""}`);
		out.push("");
	}
	if (r.sessions) {
		out.push("## Pi sessions", "");
		for (const s of r.sessions) {
			if (!s.exists) {
				out.push(`- ${s.sessionFile}: missing`);
				continue;
			}
			out.push(`- ${s.sessionFile}: ${s.turns.length} turns, ${s.compactions} compactions, cwd ${s.header?.cwd ?? "?"}`);
			for (const t of s.turns) {
				const calls = t.toolCalls.map((c) => c.name).join(", ") || "none";
				const errors = t.toolResults.filter((x) => x.isError).length;
				out.push(`  - L${t.line} ${t.timestamp ?? ""} user ${t.userChars} chars · tools: ${calls}${errors ? ` · ${errors} tool errors` : ""}`);
			}
		}
		out.push("");
	}
	if (r.insights) {
		out.push("## Session insights", "");
		for (const i of r.insights) out.push(`- ${i.chatId}: ${i.error ? `error ${i.error}` : JSON.stringify(i.result).slice(0, 2000)}`);
		out.push("");
	}
	out.push("## Evidence gaps", "", ...r.gaps.map((g) => `- ${g}`));
	return out.join("\n");
}

function renderRecent(items, source) {
	const out = [`# Recent chats (${source})`, ""];
	for (const it of items) out.push(`- ${it.lastActivityAt} · ${it.kind} ${it.id} · ${it.title || "-"} · ${it.status}`);
	return out.join("\n");
}

// ---------- main ----------

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.help || (!opts.target && opts.recent === null)) {
		printHelp();
		return;
	}
	const target = parseTarget(opts.target);
	const baseUrl = (opts.baseUrl ?? defaultBaseUrl(target.origin)).replace(/\/+$/u, "");
	const dbPath = resolve(opts.dbPath ?? defaultDbPath());
	let token = opts.token;
	let tempSession = false;
	let data;
	let recent;
	let sourceUsed;
	try {
		if (opts.source !== "db") {
			try {
				if (!token && opts.email && opts.password) {
					token = await login(baseUrl, opts.email, opts.password);
					tempSession = true;
				}
				const get = apiClient(baseUrl, token);
				if (opts.recent !== null) recent = await recentFromApi(get, opts.recent);
				else data = await loadFromApi(get, target);
				sourceUsed = `api ${baseUrl}`;
				if (data?.project && opts.localDb && existsSync(dbPath)) {
					data.events = loadFromDb(dbPath, { kind: "project", id: data.project.id }).events;
					sourceUsed += ` + db events ${dbPath}`;
				}
			} catch (error) {
				const canFallback = opts.source === "auto" && opts.localDb && error.unreachable;
				if (!canFallback) throw error;
				sourceUsed = `db ${dbPath} (server unreachable)`;
			}
		}
		if (!sourceUsed || sourceUsed.startsWith("db")) {
			sourceUsed ??= `db ${dbPath}`;
			if (opts.recent !== null) recent = recentFromDb(dbPath, opts.recent);
			else data = loadFromDb(dbPath, target);
		}
	} finally {
		if (tempSession) await logout(baseUrl, token);
	}
	if (recent) {
		console.log(opts.json ? JSON.stringify({ source: sourceUsed, items: recent }, null, 2) : renderRecent(recent, sourceUsed));
		return;
	}
	const report = buildReport(data, { ...opts, sourceUsed, dbPath, target: opts.target });
	console.log(opts.json ? JSON.stringify(report, null, 2) : renderReport(report));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	});
}
