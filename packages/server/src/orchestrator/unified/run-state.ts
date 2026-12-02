/** Isolated 0.10.0 Stage 2 SQLite state store for projects/chats, board posts/members, and TaskRuns (P-1004-B). */

import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	type AgentProfileDto,
	BUILTIN_AGENT_PROFILES,
	type ChatDto,
	canProjectMemberExecute,
	type ModelSelection,
	type ProjectDto,
	type ProjectMemberRole,
	recoverTaskRunOnRestart,
	type TaskRunActualModel,
	type TaskRunDto,
	type TaskRunStatus,
	transitionTaskRun,
} from "@pa/contracts";
import {
	REVIEWER_NON_SANDBOX_NOTICE,
	type ReviewEvidenceRecord,
	type ReviewFreshnessStatus,
	type ReviewIndependenceStatus,
	type WorkspaceTargetDigest,
} from "./review-evidence.ts";

/** 0.10.0 isolated database application_id ("PA10"), distinct from 0.9.x PA70. */
export const UNIFIED_DATABASE_APPLICATION_ID = 0x50413130;

export interface UnifiedBoardMemberRecord {
	projectId: string;
	instanceName: string;
	profileId: string;
	profileName: string;
	tools: string[];
	assignedModel: ModelSelection | null;
	lastReadPostNo: number;
	piSessionFile: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface UnifiedBoardPostRecord {
	id: string;
	projectId: string;
	postNo: number;
	authorName: string;
	mentions: string[];
	message: string;
	createdAt: string;
}

export interface UnifiedTaskRunRecord extends TaskRunDto {
	/** Preserved assistant text produced before completion or cancellation (P-0915). */
	outputText: string;
}

const UNIFIED_STAGE2_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS projects (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	summary TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'archived')),
	org_id TEXT,
	shared_space_id TEXT,
	created_by_user_id TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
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
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS unified_board_members (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	instance_name TEXT NOT NULL,
	profile_id TEXT NOT NULL REFERENCES agent_profiles(id) ON DELETE RESTRICT,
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

function parseJson<T>(raw: unknown, fallback: T): T {
	if (typeof raw !== "string" || !raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function nowIso(): string {
	return new Date().toISOString();
}

export function openUnifiedDatabase(dbPath: string): DatabaseSync {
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
	seedBuiltinProfiles(db);
	return db;
}

function seedBuiltinProfiles(db: DatabaseSync): void {
	const now = nowIso();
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

export class UnifiedRunStore {
	readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	private runInImmediateTransaction<T>(fn: () => T): T {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const result = fn();
			this.db.exec("COMMIT");
			return result;
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	createProject(input: {
		id?: string;
		name: string;
		summary?: string;
		orgId?: string | null;
		createdByUserId: string;
	}): ProjectDto {
		const id = input.id ?? `proj_${randomUUID()}`;
		const now = nowIso();
		const project: ProjectDto = {
			id,
			name: input.name,
			summary: input.summary ?? "",
			status: "open",
			orgId: input.orgId ?? null,
			sharedSpaceId: null,
			createdByUserId: input.createdByUserId,
			createdAt: now,
			updatedAt: now,
		};
		this.runInImmediateTransaction(() => {
			this.db
				.prepare(
					`INSERT INTO projects (id, name, summary, status, org_id, shared_space_id, created_by_user_id, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.run(
					project.id,
					project.name,
					project.summary,
					project.status,
					project.orgId,
					project.sharedSpaceId,
					project.createdByUserId,
					project.createdAt,
					project.updatedAt,
				);
			this.db
				.prepare(`INSERT INTO project_members (project_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`)
				.run(project.id, project.createdByUserId, now);
		});
		return project;
	}

	getProject(projectId: string): ProjectDto | null {
		const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as
			| Record<string, unknown>
			| undefined;
		if (!row) return null;
		return {
			id: String(row.id),
			name: String(row.name),
			summary: String(row.summary),
			status: row.status as ProjectDto["status"],
			orgId: row.org_id == null ? null : String(row.org_id),
			sharedSpaceId: row.shared_space_id == null ? null : String(row.shared_space_id),
			createdByUserId: String(row.created_by_user_id),
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		};
	}

	setProjectMember(projectId: string, userId: string, role: ProjectMemberRole): void {
		const now = nowIso();
		this.db
			.prepare(
				`INSERT INTO project_members (project_id, user_id, role, joined_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`,
			)
			.run(projectId, userId, role, now);
	}

	removeProjectMember(projectId: string, userId: string): void {
		this.db.prepare("DELETE FROM project_members WHERE project_id = ? AND user_id = ?").run(projectId, userId);
	}

	/** Live ACL check for PA API / bridge / transcript access (enforces org isolation and member roles). */
	checkProjectAccess(input: {
		projectId: string;
		userId: string;
		orgId?: string | null;
		mode: "read" | "execute";
	}): { allowed: true; role: ProjectMemberRole } | { allowed: false; reason: string } {
		const project = this.getProject(input.projectId);
		if (!project) return { allowed: false, reason: "项目不存在" };
		if (project.orgId !== null && input.orgId !== undefined && project.orgId !== input.orgId) {
			return { allowed: false, reason: "跨组织访问被拒绝" };
		}
		const member = this.db
			.prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
			.get(input.projectId, input.userId) as { role?: string } | undefined;
		if (!member?.role) {
			return { allowed: false, reason: "当前用户无权访问此项目" };
		}
		const role = member.role as ProjectMemberRole;
		if (input.mode === "execute" && !canProjectMemberExecute(role)) {
			return { allowed: false, reason: `项目角色 ${role} 仅允许只读访问，不可发起执行` };
		}
		return { allowed: true, role };
	}

	createChat(input: {
		id?: string;
		projectId: string | null;
		ownerUserId: string;
		chatRole?: "main" | "subagent";
		instanceName?: string | null;
		profileId?: string | null;
		title?: string;
	}): ChatDto {
		const now = nowIso();
		const chat: ChatDto = {
			id: input.id ?? `chat_${randomUUID()}`,
			projectId: input.projectId,
			workspaceId: null,
			ownerUserId: input.ownerUserId,
			chatRole: input.chatRole ?? "main",
			instanceName: input.instanceName ?? null,
			profileId: input.profileId ?? null,
			title: input.title ?? "",
			status: "open",
			createdAt: now,
			updatedAt: now,
		};
		this.db
			.prepare(
				`INSERT INTO chats (id, project_id, workspace_id, owner_user_id, chat_role, instance_name, profile_id, title, status, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				chat.id,
				chat.projectId,
				chat.workspaceId,
				chat.ownerUserId,
				chat.chatRole,
				chat.instanceName,
				chat.profileId,
				chat.title,
				chat.status,
				chat.createdAt,
				chat.updatedAt,
			);
		return chat;
	}

	listAgentProfiles(): AgentProfileDto[] {
		const rows = this.db.prepare("SELECT * FROM agent_profiles ORDER BY name ASC").all() as Record<string, unknown>[];
		return rows.map((row) => this.mapProfileRow(row));
	}

	getAgentProfileByName(name: string): AgentProfileDto | null {
		const row = this.db.prepare("SELECT * FROM agent_profiles WHERE name = ?").get(name) as
			| Record<string, unknown>
			| undefined;
		return row ? this.mapProfileRow(row) : null;
	}

	private mapProfileRow(row: Record<string, unknown>): AgentProfileDto {
		return {
			id: String(row.id),
			name: String(row.name),
			description: String(row.description),
			scope: row.scope as AgentProfileDto["scope"],
			orgId: row.org_id == null ? null : String(row.org_id),
			ownerUserId: row.owner_user_id == null ? null : String(row.owner_user_id),
			tools: parseJson<string[]>(row.tools_json, []),
			modelPin: parseJson<ModelSelection | null>(row.model_pin_json, null),
			skills: parseJson<string[]>(row.skills_json, []),
			userInvocable: Number(row.user_invocable) === 1,
			inheritProjectContext: Number(row.inherit_project_context) === 1,
			systemPrompt: String(row.system_prompt),
			enabled: Number(row.enabled) === 1,
			source: row.source as AgentProfileDto["source"],
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		};
	}

	addBoardMemberWithInitialPost(input: {
		projectId: string;
		instanceName: string;
		profile: AgentProfileDto;
		authorName: string;
		brief: string;
		assignedModel?: ModelSelection | null;
		piSessionFile?: string | null;
	}): { member: UnifiedBoardMemberRecord; post: UnifiedBoardPostRecord } {
		return this.runInImmediateTransaction(() => {
			const existing = this.getBoardMember(input.projectId, input.instanceName);
			if (existing) {
				throw new Error(`公告板成员 ${input.instanceName} 已存在`);
			}
			const now = nowIso();
			const assignedModel = input.assignedModel ?? null;
			this.db
				.prepare(
					`INSERT INTO unified_board_members (project_id, instance_name, profile_id, profile_name, tools_json, assigned_model_json, last_read_post_no, pi_session_file, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
				)
				.run(
					input.projectId,
					input.instanceName,
					input.profile.id,
					input.profile.name,
					JSON.stringify(input.profile.tools),
					assignedModel ? JSON.stringify(assignedModel) : null,
					input.piSessionFile ?? null,
					now,
					now,
				);
			const post = this.insertBoardPostInTx({
				projectId: input.projectId,
				authorName: input.authorName,
				mentions: [input.instanceName],
				message: input.brief,
				now,
			});
			const member: UnifiedBoardMemberRecord = {
				projectId: input.projectId,
				instanceName: input.instanceName,
				profileId: input.profile.id,
				profileName: input.profile.name,
				tools: [...input.profile.tools],
				assignedModel,
				lastReadPostNo: 0,
				piSessionFile: input.piSessionFile ?? null,
				createdAt: now,
				updatedAt: now,
			};
			return { member, post };
		});
	}

	appendBoardPost(input: {
		projectId: string;
		authorName: string;
		mentions: string[];
		message: string;
	}): UnifiedBoardPostRecord {
		return this.runInImmediateTransaction(() => this.insertBoardPostInTx({ ...input, now: nowIso() }));
	}

	private insertBoardPostInTx(input: {
		projectId: string;
		authorName: string;
		mentions: string[];
		message: string;
		now: string;
	}): UnifiedBoardPostRecord {
		const row = this.db
			.prepare("SELECT COALESCE(MAX(post_no), 0) AS max_no FROM unified_board_posts WHERE project_id = ?")
			.get(input.projectId) as { max_no?: number };
		const postNo = Number(row.max_no ?? 0) + 1;
		const id = `post_${randomUUID()}`;
		this.db
			.prepare(
				`INSERT INTO unified_board_posts (id, project_id, post_no, author_name, mentions_json, message, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(id, input.projectId, postNo, input.authorName, JSON.stringify(input.mentions), input.message, input.now);
		return {
			id,
			projectId: input.projectId,
			postNo,
			authorName: input.authorName,
			mentions: [...input.mentions],
			message: input.message,
			createdAt: input.now,
		};
	}

	getBoardMember(projectId: string, instanceName: string): UnifiedBoardMemberRecord | null {
		const row = this.db
			.prepare("SELECT * FROM unified_board_members WHERE project_id = ? AND instance_name = ?")
			.get(projectId, instanceName) as Record<string, unknown> | undefined;
		return row ? this.mapBoardMemberRow(row) : null;
	}

	listBoardMembers(projectId: string): UnifiedBoardMemberRecord[] {
		const rows = this.db
			.prepare("SELECT * FROM unified_board_members WHERE project_id = ? ORDER BY created_at ASC, instance_name ASC")
			.all(projectId) as Record<string, unknown>[];
		return rows.map((row) => this.mapBoardMemberRow(row));
	}

	/** Advances a member's read cursor monotonically (only call after TaskRun completes). */
	advanceMemberCursor(projectId: string, instanceName: string, postNo: number): void {
		this.db
			.prepare(
				`UPDATE unified_board_members
				 SET last_read_post_no = MAX(last_read_post_no, ?), updated_at = ?
				 WHERE project_id = ? AND instance_name = ?`,
			)
			.run(postNo, nowIso(), projectId, instanceName);
	}

	updateMemberSessionFile(projectId: string, instanceName: string, piSessionFile: string): void {
		this.db
			.prepare(
				`UPDATE unified_board_members
				 SET pi_session_file = ?, updated_at = ?
				 WHERE project_id = ? AND instance_name = ?`,
			)
			.run(piSessionFile, nowIso(), projectId, instanceName);
	}

	listBoardPosts(projectId: string, afterPostNo = 0): UnifiedBoardPostRecord[] {
		const rows = this.db
			.prepare("SELECT * FROM unified_board_posts WHERE project_id = ? AND post_no > ? ORDER BY post_no ASC")
			.all(projectId, afterPostNo) as Record<string, unknown>[];
		return rows.map((row) => ({
			id: String(row.id),
			projectId: String(row.project_id),
			postNo: Number(row.post_no),
			authorName: String(row.author_name),
			mentions: parseJson<string[]>(row.mentions_json, []),
			message: String(row.message),
			createdAt: String(row.created_at),
		}));
	}

	createTaskRun(input: {
		id?: string;
		chatId: string;
		projectId: string | null;
		parentRunId?: string | null;
		instanceName: string;
		profileId?: string | null;
		tools: string[];
		initiatorUserId?: string | null;
		triggerPostNo?: number | null;
		requestedModel?: ModelSelection | null;
		piSessionFile?: string | null;
	}): UnifiedTaskRunRecord {
		const now = nowIso();
		const run: UnifiedTaskRunRecord = {
			id: input.id ?? `run_${randomUUID()}`,
			chatId: input.chatId,
			projectId: input.projectId,
			parentRunId: input.parentRunId ?? null,
			instanceName: input.instanceName,
			profileId: input.profileId ?? null,
			tools: [...input.tools],
			initiatorUserId: input.initiatorUserId ?? null,
			triggerPostNo: input.triggerPostNo ?? null,
			status: "queued",
			requestedModel: input.requestedModel ?? null,
			actualModel: null,
			piSessionFile: input.piSessionFile ?? null,
			errorMessage: null,
			outputText: "",
			startedAt: null,
			endedAt: null,
			createdAt: now,
		};
		this.db
			.prepare(
				`INSERT INTO task_runs (
					id, chat_id, project_id, parent_run_id, instance_name, profile_id, tools_json,
					initiator_user_id, trigger_post_no, status, requested_model_json, actual_model_json,
					pi_session_file, error_message, output_text, started_at, ended_at, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				run.id,
				run.chatId,
				run.projectId,
				run.parentRunId,
				run.instanceName,
				run.profileId,
				JSON.stringify(run.tools),
				run.initiatorUserId,
				run.triggerPostNo,
				run.status,
				run.requestedModel ? JSON.stringify(run.requestedModel) : null,
				null,
				run.piSessionFile,
				run.errorMessage,
				run.outputText,
				run.startedAt,
				run.endedAt,
				run.createdAt,
			);
		return run;
	}

	getTaskRun(runId: string): UnifiedTaskRunRecord | null {
		const row = this.db.prepare("SELECT * FROM task_runs WHERE id = ?").get(runId) as
			| Record<string, unknown>
			| undefined;
		return row ? this.mapTaskRunRow(row) : null;
	}

	listTaskRuns(projectId: string): UnifiedTaskRunRecord[] {
		const rows = this.db
			.prepare("SELECT * FROM task_runs WHERE project_id = ? ORDER BY created_at ASC, rowid ASC")
			.all(projectId) as Record<string, unknown>[];
		return rows.map((row) => this.mapTaskRunRow(row));
	}

	transitionTaskRunStatus(
		runId: string,
		to: TaskRunStatus,
		options?: {
			errorMessage?: string | null;
			actualModel?: TaskRunActualModel | null;
			piSessionFile?: string | null;
			outputText?: string;
		},
	): UnifiedTaskRunRecord {
		const current = this.getTaskRun(runId);
		if (!current) throw new Error(`TaskRun 不存在：${runId}`);
		const nextDto = transitionTaskRun(current, to, {
			now: nowIso(),
			errorMessage: options?.errorMessage,
			actualModel: options?.actualModel,
			piSessionFile: options?.piSessionFile,
		});
		const nextOutput = options?.outputText !== undefined ? options.outputText : current.outputText;
		this.db
			.prepare(
				`UPDATE task_runs
				 SET status = ?, actual_model_json = ?, pi_session_file = ?, error_message = ?,
				     output_text = ?, started_at = ?, ended_at = ?
				 WHERE id = ?`,
			)
			.run(
				nextDto.status,
				nextDto.actualModel ? JSON.stringify(nextDto.actualModel) : null,
				nextDto.piSessionFile,
				nextDto.errorMessage,
				nextOutput,
				nextDto.startedAt,
				nextDto.endedAt,
				runId,
			);
		return { ...nextDto, outputText: nextOutput };
	}

	appendTaskRunOutputText(runId: string, delta: string): void {
		if (!delta) return;
		this.db.prepare("UPDATE task_runs SET output_text = output_text || ? WHERE id = ?").run(delta, runId);
	}

	/**
	 * Restart recovery (P-1004-B §5): transitions all non-terminal TaskRuns (`queued` / `running` / `waiting_human`)
	 * to `interrupted` while preserving `piSessionFile` and `outputText`. Never auto-restarts child processes.
	 */
	recoverInterruptedRunsOnRestart(now = nowIso()): UnifiedTaskRunRecord[] {
		return this.runInImmediateTransaction(() => {
			const rows = this.db
				.prepare("SELECT * FROM task_runs WHERE status IN ('queued', 'running', 'waiting_human')")
				.all() as Record<string, unknown>[];
			const recovered: UnifiedTaskRunRecord[] = [];
			const updateStmt = this.db.prepare("UPDATE task_runs SET status = ?, ended_at = ? WHERE id = ?");
			for (const row of rows) {
				const run = this.mapTaskRunRow(row);
				const next = recoverTaskRunOnRestart(run, now);
				updateStmt.run(next.status, next.endedAt, run.id);
				recovered.push({ ...next, outputText: run.outputText });
			}
			return recovered;
		});
	}

	recordReviewEvidence(input: {
		taskRunId: string;
		projectId: string;
		reviewerInstanceName: string;
		reviewerSessionFile: string | null;
		authorRunId: string | null;
		authorInstanceName: string | null;
		independenceStatus: ReviewIndependenceStatus;
		startDigest: WorkspaceTargetDigest;
	}): ReviewEvidenceRecord {
		const now = nowIso();
		const record: ReviewEvidenceRecord = {
			id: `rev_${randomUUID()}`,
			taskRunId: input.taskRunId,
			projectId: input.projectId,
			reviewerInstanceName: input.reviewerInstanceName,
			reviewerSessionFile: input.reviewerSessionFile,
			authorRunId: input.authorRunId,
			authorInstanceName: input.authorInstanceName,
			independenceStatus: input.independenceStatus,
			freshnessStatus: "fresh",
			startDigest: input.startDigest,
			endDigest: null,
			nonSandboxNotice: REVIEWER_NON_SANDBOX_NOTICE,
			createdAt: now,
			updatedAt: now,
		};
		this.db
			.prepare(
				`INSERT INTO review_evidence (
					id, task_run_id, project_id, reviewer_instance_name, reviewer_session_file,
					author_run_id, author_instance_name, independence_status, freshness_status,
					start_digest_json, end_digest_json, non_sandbox_notice, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				record.id,
				record.taskRunId,
				record.projectId,
				record.reviewerInstanceName,
				record.reviewerSessionFile,
				record.authorRunId,
				record.authorInstanceName,
				record.independenceStatus,
				record.freshnessStatus,
				JSON.stringify(record.startDigest),
				null,
				record.nonSandboxNotice,
				record.createdAt,
				record.updatedAt,
			);
		return record;
	}

	finalizeReviewEvidence(
		taskRunId: string,
		endDigest: WorkspaceTargetDigest,
		freshnessStatus: ReviewFreshnessStatus,
	): ReviewEvidenceRecord | null {
		const now = nowIso();
		this.db
			.prepare(
				`UPDATE review_evidence
				 SET end_digest_json = ?, freshness_status = ?, updated_at = ?
				 WHERE task_run_id = ?`,
			)
			.run(JSON.stringify(endDigest), freshnessStatus, now, taskRunId);
		return this.getReviewEvidenceByRunId(taskRunId);
	}

	getReviewEvidenceByRunId(taskRunId: string): ReviewEvidenceRecord | null {
		const row = this.db.prepare("SELECT * FROM review_evidence WHERE task_run_id = ?").get(taskRunId) as
			| Record<string, unknown>
			| undefined;
		return row ? this.mapReviewEvidenceRow(row) : null;
	}

	listReviewEvidence(projectId: string): ReviewEvidenceRecord[] {
		const rows = this.db
			.prepare("SELECT * FROM review_evidence WHERE project_id = ? ORDER BY created_at ASC, rowid ASC")
			.all(projectId) as Record<string, unknown>[];
		return rows.map((row) => this.mapReviewEvidenceRow(row));
	}

	listTaskRunsByChat(chatId: string): UnifiedTaskRunRecord[] {
		const rows = this.db
			.prepare("SELECT * FROM task_runs WHERE chat_id = ? ORDER BY created_at ASC, rowid ASC")
			.all(chatId) as Record<string, unknown>[];
		return rows.map((row) => this.mapTaskRunRow(row));
	}

	private mapReviewEvidenceRow(row: Record<string, unknown>): ReviewEvidenceRecord {
		return {
			id: String(row.id),
			taskRunId: String(row.task_run_id),
			projectId: String(row.project_id),
			reviewerInstanceName: String(row.reviewer_instance_name),
			reviewerSessionFile: row.reviewer_session_file == null ? null : String(row.reviewer_session_file),
			authorRunId: row.author_run_id == null ? null : String(row.author_run_id),
			authorInstanceName: row.author_instance_name == null ? null : String(row.author_instance_name),
			independenceStatus: row.independence_status as ReviewIndependenceStatus,
			freshnessStatus: row.freshness_status as ReviewFreshnessStatus,
			startDigest: parseJson<WorkspaceTargetDigest>(row.start_digest_json, {
				headCommit: null,
				dirtyDigest: "",
			}),
			endDigest: parseJson<WorkspaceTargetDigest | null>(row.end_digest_json, null),
			nonSandboxNotice: String(row.non_sandbox_notice),
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		};
	}

	private mapBoardMemberRow(row: Record<string, unknown>): UnifiedBoardMemberRecord {
		return {
			projectId: String(row.project_id),
			instanceName: String(row.instance_name),
			profileId: String(row.profile_id),
			profileName: String(row.profile_name),
			tools: parseJson<string[]>(row.tools_json, []),
			assignedModel: parseJson<ModelSelection | null>(row.assigned_model_json, null),
			lastReadPostNo: Number(row.last_read_post_no),
			piSessionFile: row.pi_session_file == null ? null : String(row.pi_session_file),
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		};
	}

	private mapTaskRunRow(row: Record<string, unknown>): UnifiedTaskRunRecord {
		return {
			id: String(row.id),
			chatId: String(row.chat_id),
			projectId: row.project_id == null ? null : String(row.project_id),
			parentRunId: row.parent_run_id == null ? null : String(row.parent_run_id),
			instanceName: String(row.instance_name),
			profileId: row.profile_id == null ? null : String(row.profile_id),
			tools: parseJson<string[]>(row.tools_json, []),
			initiatorUserId: row.initiator_user_id == null ? null : String(row.initiator_user_id),
			triggerPostNo: row.trigger_post_no == null ? null : Number(row.trigger_post_no),
			status: row.status as TaskRunStatus,
			requestedModel: parseJson<ModelSelection | null>(row.requested_model_json, null),
			actualModel: parseJson<TaskRunActualModel | null>(row.actual_model_json, null),
			piSessionFile: row.pi_session_file == null ? null : String(row.pi_session_file),
			errorMessage: row.error_message == null ? null : String(row.error_message),
			outputText: String(row.output_text ?? ""),
			startedAt: row.started_at == null ? null : String(row.started_at),
			endedAt: row.ended_at == null ? null : String(row.ended_at),
			createdAt: String(row.created_at),
		};
	}
}
