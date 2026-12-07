import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { BUILTIN_AGENT_PROFILES } from "@pa/contracts";
import {
	DATABASE_APPLICATION_ID,
	DATABASE_USER_VERSION,
	openPersonalAgentDatabase,
} from "../packages/server/src/storage/database.ts";

test("a fresh 0.10.1 database can be reopened with its data and clean single-track schema", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-baseline-"));
	const path = join(dir, "data.db");
	try {
		const db = openPersonalAgentDatabase(path);
		assert.equal(Number(db.prepare("PRAGMA application_id").get()?.application_id), DATABASE_APPLICATION_ID);
		assert.equal(Number(db.prepare("PRAGMA user_version").get()?.user_version), DATABASE_USER_VERSION);
		db.prepare("INSERT INTO platform_settings VALUES (?, ?, ?)").run("test", "true", "2026-01-01");
		db.prepare(
			"INSERT INTO skill_trust_policies (storage_scope, scope_id, skill_name, trust_level, updated_at) VALUES (?, ?, ?, ?, ?)",
		).run("global", "", "legacy", "disabled", "2026-01-01");
		assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
		const tables = db
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
			.all()
			.map((row) => String(row.name));
		for (const required of [
			"users",
			"organizations",
			"organization_members",
			"workspace_links",
			"spaces",
			"space_documents",
			"projects",
			"chats",
			"agent_profiles",
			"unified_board_posts",
			"task_runs",
			"review_evidence",
			"platform_settings",
		]) {
			assert.ok(tables.includes(required), `Missing required table: ${required}`);
		}
		for (const removed of [
			"matters",
			"matter_messages",
			"matter_execution_leases",
			"matter_events",
			"matter_board_posts",
			"matter_board_members",
			"team_members",
			"organization_ai_roles",
			"removed_role_templates",
			"worker_sessions",
		]) {
			assert.ok(!tables.includes(removed), `Legacy table must not exist in 0.10.1: ${removed}`);
		}
		db.close();
		const reopened = openPersonalAgentDatabase(path);
		assert.equal(
			reopened.prepare("SELECT value_json FROM platform_settings WHERE key = 'test'").get()?.value_json,
			"true",
		);
		assert.equal(
			reopened.prepare("SELECT trust_level FROM skill_trust_policies WHERE skill_name = 'legacy'").get()
				?.trust_level,
			"disabled",
		);
		reopened.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("an older 0.10.0 or unrelated database is rejected fail-closed without altering its contents", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-old-database-"));
	const unrelatedPath = join(dir, "unrelated.db");
	const v0100Path = join(dir, "v0100.db");
	try {
		const old = new DatabaseSync(unrelatedPath);
		old.exec(
			"CREATE TABLE original (value TEXT); INSERT INTO original VALUES ('preserved'); PRAGMA user_version = 11",
		);
		old.close();
		assert.throws(() => openPersonalAgentDatabase(unrelatedPath), /not a Personal Agent 0\.10\.1 database/);
		const check = new DatabaseSync(unrelatedPath);
		assert.equal(check.prepare("SELECT value FROM original").get()?.value, "preserved");
		assert.equal(check.prepare("PRAGMA user_version").get()?.user_version, 11);
		check.close();

		const prev0100 = new DatabaseSync(v0100Path);
		prev0100.exec(
			`CREATE TABLE projects (id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('p1'); PRAGMA application_id = ${DATABASE_APPLICATION_ID}; PRAGMA user_version = 1000;`,
		);
		prev0100.close();
		assert.throws(() => openPersonalAgentDatabase(v0100Path), /0\.10\.1/);
		const check0100 = new DatabaseSync(v0100Path);
		assert.equal(check0100.prepare("PRAGMA user_version").get()?.user_version, 1000);
		check0100.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("reopening refreshes builtin prompts while preserving custom profiles and builtin configuration", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-builtin-upgrade-"));
	const path = join(dir, "data.db");
	try {
		const db = openPersonalAgentDatabase(path);
		db.prepare("UPDATE agent_profiles SET description = ?, system_prompt = ?, tools_json = ? WHERE id = ?").run(
			"old description",
			"old prompt",
			'["read"]',
			"builtin:reviewer",
		);
		db.prepare(`INSERT INTO agent_profiles (id, name, scope, source, system_prompt, created_at, updated_at)
			VALUES ('custom:review', 'custom-review', 'global', 'custom', 'custom prompt', '2026-01-01', '2026-01-01')`).run();
		db.close();
		const reopened = openPersonalAgentDatabase(path);
		const reviewer = reopened
			.prepare("SELECT description, system_prompt, tools_json FROM agent_profiles WHERE id = ?")
			.get("builtin:reviewer");
		const reviewerPreset = BUILTIN_AGENT_PROFILES.find((profile) => profile.name === "reviewer");
		assert.equal(reviewer?.description, reviewerPreset?.description);
		assert.equal(reviewer?.system_prompt, reviewerPreset?.systemPrompt);
		assert.equal(reviewer?.tools_json, '["read"]');
		assert.equal(
			reopened.prepare("SELECT system_prompt FROM agent_profiles WHERE id = ?").get("custom:review")?.system_prompt,
			"custom prompt",
		);
		reopened.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("existing databases gain tool-card storage without losing run data", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-tool-cards-upgrade-"));
	const path = join(dir, "data.db");
	try {
		const db = openPersonalAgentDatabase(path);
		db.prepare("INSERT INTO platform_settings VALUES (?, ?, ?)").run("preserved", "true", "2026-01-01");
		db.exec("ALTER TABLE task_runs DROP COLUMN tool_cards_json");
		db.close();
		const reopened = openPersonalAgentDatabase(path);
		assert.ok(
			reopened
				.prepare("PRAGMA table_info(task_runs)")
				.all()
				.some((column) => column.name === "tool_cards_json"),
		);
		assert.equal(
			reopened.prepare("SELECT value_json FROM platform_settings WHERE key = 'preserved'").get()?.value_json,
			"true",
		);
		reopened.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
