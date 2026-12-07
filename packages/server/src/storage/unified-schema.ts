import type { DatabaseSync } from "node:sqlite";
import { BUILTIN_AGENT_PROFILES } from "@pa/contracts";

/**
 * 0.10.0 unified container, AgentProfile, board, TaskRun, and review evidence tables (P-1004-A / P-1004-E).
 * Installed alongside existing tables during Stage 5.1-5.2; legacy tables are removed in Stage 5.3.
 */
export const UNIFIED_010_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS projects (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	summary TEXT NOT NULL DEFAULT '',
	group_name TEXT,
	status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'archived')),
	org_id TEXT REFERENCES organizations(id) ON DELETE RESTRICT,
	shared_space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
	created_by_user_id TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_workspaces (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	workspace_id TEXT NOT NULL REFERENCES workspace_links(id) ON DELETE CASCADE,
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
	name TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	scope TEXT NOT NULL CHECK (scope IN ('builtin', 'global', 'org', 'personal')),
	org_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
	owner_user_id TEXT,
	tools_json TEXT NOT NULL DEFAULT '["read","grep","find","ls"]',
	model_pin_json TEXT,
	skills_json TEXT NOT NULL DEFAULT '[]',
	user_invocable INTEGER NOT NULL DEFAULT 0 CHECK (user_invocable IN (0, 1)),
	inherit_project_context INTEGER NOT NULL DEFAULT 0 CHECK (inherit_project_context IN (0, 1)),
	system_prompt TEXT NOT NULL DEFAULT '',
	enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
	source TEXT NOT NULL DEFAULT 'custom' CHECK (source IN ('builtin', 'file', 'custom')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	CHECK (
		(scope IN ('builtin', 'global') AND org_id IS NULL AND owner_user_id IS NULL) OR
		(scope = 'org' AND org_id IS NOT NULL AND owner_user_id IS NULL) OR
		(scope = 'personal' AND owner_user_id IS NOT NULL)
	),
	CHECK (model_pin_json IS NULL OR json_valid(model_pin_json)),
	CHECK (json_valid(tools_json) AND json_valid(skills_json))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_profiles_global_name
	ON agent_profiles(name) WHERE scope IN ('builtin', 'global');
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_profiles_org_name
	ON agent_profiles(org_id, name) WHERE scope = 'org';
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_profiles_personal_name
	ON agent_profiles(owner_user_id, name) WHERE scope = 'personal';

CREATE TABLE IF NOT EXISTS org_agent_profile_overrides (
	org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	profile_id TEXT NOT NULL REFERENCES agent_profiles(id) ON DELETE CASCADE,
	enabled INTEGER CHECK (enabled IS NULL OR enabled IN (0, 1)),
	model_pin_override_json TEXT CHECK (
		model_pin_override_json IS NULL OR json_valid(model_pin_override_json)
	),
	updated_at TEXT NOT NULL,
	PRIMARY KEY (org_id, profile_id)
);

CREATE TABLE IF NOT EXISTS chats (
	id TEXT PRIMARY KEY,
	project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
	workspace_id TEXT REFERENCES workspace_links(id) ON DELETE SET NULL,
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
	updated_at TEXT NOT NULL,
	CHECK (
		(project_id IS NULL AND chat_role = 'main' AND instance_name IS NULL) OR
		(project_id IS NOT NULL)
	)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_project_single_main
	ON chats(project_id) WHERE project_id IS NOT NULL AND chat_role = 'main';
CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_project_instance_name
	ON chats(project_id, instance_name) WHERE project_id IS NOT NULL AND instance_name IS NOT NULL;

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

CREATE INDEX IF NOT EXISTS idx_task_runs_chat_created
	ON task_runs(chat_id, created_at);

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

/** Idempotently seeds the 4 model-agnostic builtin subagent profiles (`scout`, `planner`, `worker`, `reviewer`). */
export function seedBuiltinAgentProfiles(db: DatabaseSync): void {
	const now = new Date().toISOString();
	const stmt = db.prepare(`
		INSERT OR IGNORE INTO agent_profiles (
			id, name, description, scope, org_id, owner_user_id,
			tools_json, model_pin_json, skills_json, user_invocable,
			inherit_project_context, system_prompt, enabled, source,
			created_at, updated_at
		) VALUES (?, ?, ?, 'builtin', NULL, NULL, ?, NULL, ?, 0, ?, ?, 1, 'builtin', ?, ?)
	`);
	const refreshPrompt = db.prepare(
		"UPDATE agent_profiles SET description = ?, system_prompt = ? WHERE id = ? AND name = ? AND scope = 'builtin' AND source = 'builtin'",
	);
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
		refreshPrompt.run(preset.description, preset.systemPrompt, `builtin:${preset.name}`, preset.name);
	}
}

/**
 * Plugin-agent dispatches have no AgentProfile row. Existing databases keep
 * `profile_id NOT NULL` until this rebuild. New databases are created nullable.
 */
export function ensureNullableBoardMemberProfileId(db: DatabaseSync): void {
	const cols = db.prepare("PRAGMA table_info(unified_board_members)").all() as Array<{
		name: string;
		notnull: number;
	}>;
	const profile = cols.find((column) => column.name === "profile_id");
	if (!profile || profile.notnull === 0) return;
	db.exec(`
		CREATE TABLE unified_board_members_plugin_role (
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
		INSERT INTO unified_board_members_plugin_role SELECT * FROM unified_board_members;
		DROP TABLE unified_board_members;
		ALTER TABLE unified_board_members_plugin_role RENAME TO unified_board_members;
	`);
}
