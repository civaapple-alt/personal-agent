import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runInImmediateTransaction } from "./repos/helpers.ts";
import { SCHEMA_SQL } from "./schema.ts";
import {
	ensureNullableBoardMemberProfileId,
	seedBuiltinAgentProfiles,
	UNIFIED_010_SCHEMA_SQL,
} from "./unified-schema.ts";

/** Legacy 0.7.x-0.9.x database application_id ("PA70"), rejected fail-closed with zero writes. */
export const LEGACY_09X_APPLICATION_ID = 0x50413730;
/** 0.10.x database application_id ("PA10"). */
export const DATABASE_APPLICATION_ID = 0x50413130;
/** 0.10.1 single-track user_version (rejects 0.10.0 dual-table user_version 1000 fail-closed). */
export const DATABASE_USER_VERSION = 1001;

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
	const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
	if (cols.some((c) => c.name === column)) return;
	db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/**
 * Open a Personal Agent 0.10.1 single-track database.
 * Fail-closed zero-write guard: detects legacy 0.9.x (PA70), transitional 0.10.0 (user_version 1000),
 * or unrelated databases BEFORE any write transaction or journal_mode change.
 */
export function openPersonalAgentDatabase(dbPath = ":memory:"): DatabaseSync {
	if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
	const db = new DatabaseSync(dbPath);
	try {
		// Read header metadata strictly BEFORE any write transaction or PRAGMA journal_mode mutation.
		const applicationId = Number(db.prepare("PRAGMA application_id").get()?.application_id ?? 0);
		const version = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
		if (applicationId === LEGACY_09X_APPLICATION_ID) {
			throw new Error(
				"Personal Agent 0.10.1 不兼容 0.9.x 数据库（application_id = PA70）。请保留现有 .data/ 目录，并指定全新的 .data/ 目录启动 0.10.1。",
			);
		}
		if (applicationId === DATABASE_APPLICATION_ID && version < DATABASE_USER_VERSION) {
			throw new Error(
				`Personal Agent 0.10.1 不兼容 0.10.0 过渡双表数据库（user_version = ${version}）。请备份或保留现有 .data/ 目录，并指定全新的 .data/ 目录启动 0.10.1。`,
			);
		}
		if (applicationId !== DATABASE_APPLICATION_ID) {
			const existing = db.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get();
			if (applicationId !== 0 || version !== 0 || existing) {
				throw new Error("This database is not a Personal Agent 0.10.1 database. Select a new data directory.");
			}
		}

		db.exec("PRAGMA foreign_keys = ON");
		runInImmediateTransaction(db, () => {
			if (applicationId !== DATABASE_APPLICATION_ID) {
				db.exec(SCHEMA_SQL);
				db.exec(UNIFIED_010_SCHEMA_SQL);
				seedBuiltinAgentProfiles(db);
				db.exec(`PRAGMA application_id = ${DATABASE_APPLICATION_ID}`);
				db.exec(`PRAGMA user_version = ${DATABASE_USER_VERSION}`);
			} else {
				db.exec(UNIFIED_010_SCHEMA_SQL);
				ensureColumn(db, "projects", "group_name", "TEXT");
				ensureColumn(db, "space_documents", "owner_dir", "TEXT NOT NULL DEFAULT 'main'");
				ensureColumn(db, "task_runs", "title", "TEXT NOT NULL DEFAULT ''");
				ensureColumn(db, "task_runs", "trigger_source", "TEXT NOT NULL DEFAULT 'user_main'");
				ensureColumn(db, "task_runs", "artifacts_json", "TEXT NOT NULL DEFAULT '[]'");
				ensureColumn(db, "task_runs", "tool_cards_json", "TEXT NOT NULL DEFAULT '[]'");
				ensureColumn(db, "task_runs", "prompt_text", "TEXT NOT NULL DEFAULT ''");
				ensureColumn(db, "task_runs", "role_prompt", "TEXT NOT NULL DEFAULT ''");
				ensureColumn(db, "task_runs", "role_description", "TEXT NOT NULL DEFAULT ''");
				ensureNullableBoardMemberProfileId(db);
				ensureColumn(db, "chats", "model_selection_json", "TEXT");
				seedBuiltinAgentProfiles(db);
			}
		});
		if (dbPath !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}
