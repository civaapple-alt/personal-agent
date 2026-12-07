/** Isolated SQLite bootstrapper for unified orchestrator tests and standalone runtime state. */

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BUILTIN_AGENT_PROFILES } from "@pa/contracts";
import { ensureNullableBoardMemberProfileId } from "../../storage/unified-schema.ts";

/** 0.10.0 isolated database application_id ("PA10"), distinct from 0.9.x PA70. */
export const UNIFIED_DATABASE_APPLICATION_ID = 0x50413130;

const UNIFIED_STAGE2_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS projects (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	summary TEXT NOT NULL DEFAULT '',
	group_name TEXT,
	status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'archived')),
	org_id TEXT,
	shared_space_id TEXT,
	created_by_user_id TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_workspaces (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	workspace_id TEXT NOT NULL,
	added_at TEXT NOT NULL,
	PRIMARY KEY (project_id, workspace_id)
);

CREATE TABLE IF NOT EXISTS project_members (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL,
	role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member', 'viewer')),
	joined_at TEXT NOT NULL,
	PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS agent_profiles (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL UNIQUE,
	description TEXT NOT NULL DEFAULT '',
	scope TEXT NOT NULL CHECK (scope IN ('builtin', 'global', 'org', 'personal')),
	org_id TEXT,
	owner_user_id TEXT,
	tools_json TEXT NOT NULL DEFAULT '["read","grep","find","ls"]',
	model_pin_json TEXT,
	skills_json TEXT NOT NULL DEFAULT '[]',
	user_invocable INTEGER NOT NULL DEFAULT 0 CHECK (user_invocable IN (0, 1)),
	inherit_project_context INTEGER NOT NULL DEFAULT 0 CHECK (inherit_project_context IN (0, 1)),
	system_prompt TEXT NOT NULL DEFAULT '',
	enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
	source TEXT NOT NULL DEFAULT 'builtin' CHECK (source IN ('builtin', 'file', 'custom')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chats (
	id TEXT PRIMARY KEY,
	project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
	workspace_id TEXT,
	owner_user_id TEXT NOT NULL,
	chat_role TEXT NOT NULL DEFAULT 'main' CHECK (chat_role IN ('main', 'subagent')),
	instance_name TEXT,
	profile_id TEXT REFERENCES agent_profiles(id) ON DELETE SET NULL,
	title TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'archived')),
	model_selection_json TEXT CHECK (
		model_selection_json IS NULL OR json_valid(model_selection_json)
	),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS unified_board_members (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	instance_name TEXT NOT NULL,
	profile_id TEXT REFERENCES agent_profiles(id) ON DELETE RESTRICT,
	profile_name TEXT NOT NULL,
	tools_json TEXT NOT NULL,
	assigned_model_json TEXT,
	last_read_post_no INTEGER NOT NULL DEFAULT 0,
	pi_session_file TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (project_id, instance_name)
);

CREATE TABLE IF NOT EXISTS unified_board_posts (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	post_no INTEGER NOT NULL,
	author_name TEXT NOT NULL,
	mentions_json TEXT NOT NULL DEFAULT '[]',
	message TEXT NOT NULL,
	created_at TEXT NOT NULL,
	UNIQUE (project_id, post_no)
);

CREATE TABLE IF NOT EXISTS task_runs (
	id TEXT PRIMARY KEY,
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
	parent_run_id TEXT,
	instance_name TEXT NOT NULL,
	profile_id TEXT,
	tools_json TEXT NOT NULL,
	initiator_user_id TEXT,
	trigger_post_no INTEGER,
	title TEXT NOT NULL DEFAULT '',
	trigger_source TEXT NOT NULL DEFAULT 'user_main' CHECK (trigger_source IN ('user_main', 'main_delegation', 'user_direct_subagent')),
	artifacts_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(artifacts_json)),
	tool_cards_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tool_cards_json)),
	prompt_text TEXT NOT NULL DEFAULT '',
	role_prompt TEXT NOT NULL DEFAULT '',
	role_description TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting_human', 'completed', 'failed', 'cancelled', 'interrupted')),
	requested_model_json TEXT,
	actual_model_json TEXT,
	pi_session_file TEXT,
	error_message TEXT,
	output_text TEXT NOT NULL DEFAULT '',
	started_at TEXT,
	ended_at TEXT,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_events (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	id TEXT NOT NULL UNIQUE,
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	event_type TEXT NOT NULL CHECK (event_type IN ('task.dispatched', 'task.steered', 'task.settled', 'command.settled')),
	producer TEXT NOT NULL,
	consumer TEXT NOT NULL,
	run_id TEXT,
	payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
	wakeup_suppressed INTEGER NOT NULL DEFAULT 0 CHECK (wakeup_suppressed IN (0, 1)),
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_events_consumer
	ON project_events(project_id, consumer, seq);

CREATE TABLE IF NOT EXISTS project_event_offsets (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	consumer TEXT NOT NULL,
	last_consumed_seq INTEGER NOT NULL DEFAULT 0,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (project_id, consumer)
);

CREATE TABLE IF NOT EXISTS review_evidence (
	id TEXT PRIMARY KEY,
	task_run_id TEXT NOT NULL UNIQUE REFERENCES task_runs(id) ON DELETE CASCADE,
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	reviewer_instance_name TEXT NOT NULL,
	reviewer_session_file TEXT,
	author_run_id TEXT,
	author_instance_name TEXT,
	independence_status TEXT NOT NULL CHECK (independence_status IN ('confirmed', 'unconfirmed')),
	freshness_status TEXT NOT NULL CHECK (freshness_status IN ('fresh', 'stale')),
	start_digest_json TEXT NOT NULL,
	end_digest_json TEXT,
	non_sandbox_notice TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
`;

function seedBuiltinProfiles(db: DatabaseSync): void {
	const now = new Date().toISOString();
	const stmt = db.prepare(`
		INSERT OR IGNORE INTO agent_profiles (
			id, name, description, scope, org_id, owner_user_id,
			tools_json, model_pin_json, skills_json, user_invocable,
			inherit_project_context, system_prompt, enabled, source,
			created_at, updated_at
		) VALUES (?, ?, ?, 'builtin', NULL, NULL, ?, NULL, ?, 0, ?, ?, 1, 'builtin', ?, ?)
	`);
	for (const preset of BUILTIN_AGENT_PROFILES) {
		stmt.run(
			`builtin:${preset.name}`,
			preset.name,
			preset.description,
			JSON.stringify(preset.tools),
			JSON.stringify(preset.skills),
			preset.inheritProjectContext ? 1 : 0,
			preset.systemPrompt,
			now,
			now,
		);
	}
}

/** Opens an isolated 0.10.x database (`:memory:` or file path) and seeds builtin profiles. */
export function openUnifiedDatabase(dbPath = ":memory:"): DatabaseSync {
	if (dbPath !== ":memory:") {
		mkdirSync(dirname(dbPath), { recursive: true });
	}
	const db = new DatabaseSync(dbPath);
	db.exec("PRAGMA foreign_keys = ON;");
	if (dbPath !== ":memory:") {
		db.exec("PRAGMA journal_mode = WAL;");
	}
	db.exec(`PRAGMA application_id = ${UNIFIED_DATABASE_APPLICATION_ID};`);
	db.exec(UNIFIED_STAGE2_SCHEMA_SQL);
	const taskRunColumns = db.prepare("PRAGMA table_info(task_runs)").all() as Array<{ name: string }>;
	if (!taskRunColumns.some((column) => column.name === "tool_cards_json")) {
		db.exec("ALTER TABLE task_runs ADD COLUMN tool_cards_json TEXT NOT NULL DEFAULT '[]'");
	}
	if (!taskRunColumns.some((column) => column.name === "prompt_text")) {
		db.exec("ALTER TABLE task_runs ADD COLUMN prompt_text TEXT NOT NULL DEFAULT ''");
	}
	if (!taskRunColumns.some((column) => column.name === "role_prompt")) {
		db.exec("ALTER TABLE task_runs ADD COLUMN role_prompt TEXT NOT NULL DEFAULT ''");
	}
	if (!taskRunColumns.some((column) => column.name === "role_description")) {
		db.exec("ALTER TABLE task_runs ADD COLUMN role_description TEXT NOT NULL DEFAULT ''");
	}
	ensureNullableBoardMemberProfileId(db);
	const chatColumns = db.prepare("PRAGMA table_info(chats)").all() as Array<{ name: string }>;
	if (!chatColumns.some((column) => column.name === "model_selection_json")) {
		db.exec("ALTER TABLE chats ADD COLUMN model_selection_json TEXT");
	}
	seedBuiltinProfiles(db);
	return db;
}
