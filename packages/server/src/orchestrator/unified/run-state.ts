/** Isolated 0.10.0 Stage 2 SQLite state store for projects/chats, board posts/members, and TaskRuns (P-1004-B). */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
	type AgentProfileDto,
	type ChatDto,
	canProjectMemberExecute,
	type ModelSelection,
	type ProjectDto,
	type ProjectEventDto,
	type ProjectMemberRole,
	recoverTaskRunOnRestart,
	type TaskRunActualModel,
	type TaskRunArtifactDto,
	type TaskRunDto,
	type TaskRunStatus,
	type TaskRunToolCard,
	type TaskRunTriggerSource,
	transitionTaskRun,
} from "@pa/contracts";
import { agentBusAddress, ProjectEventBus } from "./project-event-bus.ts";

export { openUnifiedDatabase, UNIFIED_DATABASE_APPLICATION_ID } from "./run-state-db.ts";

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

export class UnifiedRunStore {
	readonly db: DatabaseSync;
	readonly events: ProjectEventBus;

	constructor(db: DatabaseSync) {
		this.db = db;
		this.events = new ProjectEventBus(db);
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
			workspaceIds: [],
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
			workspaceIds: (
				this.db
					.prepare(
						"SELECT workspace_id FROM project_workspaces WHERE project_id = ? ORDER BY added_at ASC, workspace_id ASC",
					)
					.all(projectId) as Array<{ workspace_id: string }>
			).map((entry) => String(entry.workspace_id)),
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
			modelSelection: null,
			createdAt: now,
			updatedAt: now,
		};
		this.db
			.prepare(
				`INSERT INTO chats (id, project_id, workspace_id, owner_user_id, chat_role, instance_name, profile_id, title, status, model_selection_json, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
				null,
				chat.createdAt,
				chat.updatedAt,
			);
		return chat;
	}

	getChat(chatId: string): ChatDto | null {
		const row = this.db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId) as
			| Record<string, unknown>
			| undefined;
		if (!row) return null;
		return {
			id: String(row.id),
			projectId: row.project_id == null ? null : String(row.project_id),
			workspaceId: row.workspace_id == null ? null : String(row.workspace_id),
			ownerUserId: String(row.owner_user_id),
			chatRole: row.chat_role as ChatDto["chatRole"],
			instanceName: row.instance_name == null ? null : String(row.instance_name),
			profileId: row.profile_id == null ? null : String(row.profile_id),
			title: String(row.title),
			status: row.status as ChatDto["status"],
			modelSelection: parseJson<ChatDto["modelSelection"]>(row.model_selection_json, null),
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		};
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
		title?: string;
		triggerSource?: TaskRunTriggerSource;
		artifacts?: TaskRunArtifactDto[];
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
			title: (input.title ?? "").trim(),
			triggerSource: input.triggerSource ?? "user_main",
			artifacts: input.artifacts ? [...input.artifacts] : [],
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
					initiator_user_id, trigger_post_no, title, trigger_source, artifacts_json,
					status, requested_model_json, actual_model_json,
					pi_session_file, error_message, output_text, started_at, ended_at, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
				run.title ?? "",
				run.triggerSource ?? "user_main",
				JSON.stringify(run.artifacts ?? []),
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

	/**
	 * Lightweight non-Project specialist: TaskRun on the parent Main chat with a distinct `instanceName`.
	 * No board member, no subagent Chat row, no project event bus.
	 */
	dispatchEphemeralSpecialist(input: {
		chatId: string;
		instanceName: string;
		profileId: string;
		tools: string[];
		assignedModel: ModelSelection | null;
		ownerUserId: string;
		piSessionFile: string | null;
		parentRunId: string | null;
		title: string;
		task: string;
	}): { run: UnifiedTaskRunRecord; task: string } {
		const run = this.createTaskRun({
			chatId: input.chatId,
			projectId: null,
			parentRunId: input.parentRunId,
			instanceName: input.instanceName,
			profileId: input.profileId,
			tools: input.tools,
			initiatorUserId: input.ownerUserId,
			title: input.title,
			triggerSource: "main_delegation",
			requestedModel: input.assignedModel,
			piSessionFile: input.piSessionFile,
		});
		return { run, task: input.task };
	}

	/** Creates or reuses a named subagent instance + Chat, creates its queued TaskRun, and publishes `task.dispatched` atomically. */
	dispatchSubagentTaskInTx(input: {
		projectId: string;
		instanceName: string;
		profileId: string;
		profileName: string;
		tools: string[];
		assignedModel: ModelSelection | null;
		ownerUserId: string;
		piSessionFile: string | null;
		parentRunId: string | null;
		title: string;
		task: string;
	}): { member: UnifiedBoardMemberRecord; chat: ChatDto; run: UnifiedTaskRunRecord; event: ProjectEventDto } {
		return this.runInImmediateTransaction(() => {
			const now = nowIso();
			let member = this.getBoardMember(input.projectId, input.instanceName);
			if (!member) {
				this.db
					.prepare(
						`INSERT INTO unified_board_members (
							project_id, instance_name, profile_id, profile_name, tools_json,
							assigned_model_json, last_read_post_no, pi_session_file, created_at, updated_at
						) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
					)
					.run(
						input.projectId,
						input.instanceName,
						input.profileId,
						input.profileName,
						JSON.stringify(input.tools),
						input.assignedModel ? JSON.stringify(input.assignedModel) : null,
						input.piSessionFile,
						now,
						now,
					);
				member = this.getBoardMember(input.projectId, input.instanceName)!;
			}
			const existingChat = this.db
				.prepare("SELECT * FROM chats WHERE project_id = ? AND instance_name = ? LIMIT 1")
				.get(input.projectId, input.instanceName) as Record<string, unknown> | undefined;
			let chat: ChatDto;
			if (existingChat) {
				chat = {
					id: String(existingChat.id),
					projectId: existingChat.project_id == null ? null : String(existingChat.project_id),
					workspaceId: existingChat.workspace_id == null ? null : String(existingChat.workspace_id),
					ownerUserId: String(existingChat.owner_user_id),
					chatRole: existingChat.chat_role as ChatDto["chatRole"],
					instanceName: existingChat.instance_name == null ? null : String(existingChat.instance_name),
					profileId: existingChat.profile_id == null ? null : String(existingChat.profile_id),
					title: String(existingChat.title),
					status: existingChat.status as ChatDto["status"],
					modelSelection: parseJson<ChatDto["modelSelection"]>(existingChat.model_selection_json, null),
					createdAt: String(existingChat.created_at),
					updatedAt: String(existingChat.updated_at),
				};
			} else {
				const chatId = `chat_${randomUUID()}`;
				this.db
					.prepare(
						`INSERT INTO chats (id, project_id, workspace_id, owner_user_id, chat_role, instance_name, profile_id, title, status, model_selection_json, created_at, updated_at)
						 VALUES (?, ?, NULL, ?, 'subagent', ?, ?, ?, 'open', NULL, ?, ?)`,
					)
					.run(
						chatId,
						input.projectId,
						input.ownerUserId,
						input.instanceName,
						input.profileId,
						`@${input.instanceName}`,
						now,
						now,
					);
				chat = {
					id: chatId,
					projectId: input.projectId,
					workspaceId: null,
					ownerUserId: input.ownerUserId,
					chatRole: "subagent",
					instanceName: input.instanceName,
					profileId: input.profileId,
					title: `@${input.instanceName}`,
					status: "open",
					modelSelection: null,
					createdAt: now,
					updatedAt: now,
				};
			}
			const run = this.createTaskRun({
				chatId: chat.id,
				projectId: input.projectId,
				parentRunId: input.parentRunId,
				instanceName: input.instanceName,
				profileId: member.profileId,
				tools: member.tools,
				initiatorUserId: input.ownerUserId,
				title: input.title,
				triggerSource: "main_delegation",
				requestedModel: member.assignedModel,
				piSessionFile: member.piSessionFile,
			});
			const event = this.events.publishInTx({
				projectId: input.projectId,
				eventType: "task.dispatched",
				producer: "main",
				consumer: agentBusAddress(input.instanceName),
				runId: run.id,
				payload: { runId: run.id, title: input.title, task: input.task },
			});
			return { member, chat, run, event };
		});
	}

	appendToolCard(runId: string, card: TaskRunToolCard): TaskRunToolCard | null {
		const current = this.getTaskRun(runId);
		if (!current || (current.toolCards ?? []).some((item) => item.toolCallId === card.toolCallId)) return null;
		const stored: TaskRunToolCard = { ...card, textOffset: card.textOffset ?? current.outputText.length };
		const next = [...(current.toolCards ?? []), stored].slice(-24);
		if (JSON.stringify(next).length > 100_000) return null;
		this.db.prepare("UPDATE task_runs SET tool_cards_json = ? WHERE id = ?").run(JSON.stringify(next), runId);
		return stored;
	}

	/** Appends self-reported artifacts onto an existing TaskRun. */
	appendTaskRunArtifacts(runId: string, artifacts: TaskRunArtifactDto[]): TaskRunArtifactDto[] {
		return this.runInImmediateTransaction(() => {
			const current = this.getTaskRun(runId);
			if (!current) throw new Error(`TaskRun 不存在：${runId}`);
			const merged: TaskRunArtifactDto[] = [...(current.artifacts ?? [])];
			for (const incoming of artifacts) {
				const existingIdx = merged.findIndex((item) => {
					if (incoming.docId && item.docId && incoming.docId === item.docId) return true;
					if (incoming.kind === item.kind) {
						if (incoming.path && item.path && incoming.path === item.path) return true;
						if (incoming.url && item.url && incoming.url === item.url) return true;
						if (!incoming.docId && !incoming.path && !incoming.url && incoming.label === item.label) return true;
					}
					return false;
				});
				if (existingIdx >= 0) {
					const prev = merged[existingIdx]!;
					merged[existingIdx] = {
						...prev,
						...incoming,
						path: incoming.path ?? prev.path,
						docId: incoming.docId ?? prev.docId,
						url: incoming.url ?? prev.url,
					};
				} else {
					merged.push(incoming);
				}
			}
			this.db.prepare("UPDATE task_runs SET artifacts_json = ? WHERE id = ?").run(JSON.stringify(merged), runId);
			return merged;
		});
	}

	/** Atomically transitions a TaskRun to a terminal state and publishes `task.settled` to Main when `triggerSource === "main_delegation"`. */
	settleTaskRunWithEvent(
		runId: string,
		to: "completed" | "failed" | "cancelled" | "interrupted",
		options?: {
			errorMessage?: string | null;
			actualModel?: TaskRunActualModel | null;
			piSessionFile?: string | null;
			outputText?: string;
			/** Main-facing summary source; defaults to `outputText`. */
			summaryText?: string;
			ackDispatchedSeq?: number;
		},
	): { run: UnifiedTaskRunRecord; settledEvent: ProjectEventDto | null } {
		return this.runInImmediateTransaction(() => {
			const run = this.transitionTaskRunStatus(runId, to, options);
			if (run.projectId && options?.ackDispatchedSeq) {
				this.events.ackConsumerOffsetInTx(
					run.projectId,
					agentBusAddress(run.instanceName),
					options.ackDispatchedSeq,
				);
			}
			let settledEvent: ProjectEventDto | null = null;
			if (run.projectId && run.instanceName !== "main" && run.triggerSource === "main_delegation") {
				settledEvent = this.events.publishInTx({
					projectId: run.projectId,
					eventType: "task.settled",
					producer: agentBusAddress(run.instanceName),
					consumer: "main",
					runId: run.id,
					payload: {
						runId: run.id,
						instanceName: run.instanceName,
						title: run.title ?? "",
						status: run.status,
						summary: (options?.summaryText ?? run.outputText).slice(0, 1200),
						errorMessage: run.errorMessage,
						artifacts: run.artifacts ?? [],
					},
				});
			}
			return { run, settledEvent };
		});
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
			// P-1010: keep unconsumed events inspectable on restart, but never auto-replay wakeups.
			this.db.prepare("UPDATE project_events SET wakeup_suppressed = 1 WHERE wakeup_suppressed = 0").run();
			return recovered;
		});
	}

	listTaskRunsByChat(chatId: string): UnifiedTaskRunRecord[] {
		const rows = this.db
			.prepare("SELECT * FROM task_runs WHERE chat_id = ? ORDER BY created_at ASC, rowid ASC")
			.all(chatId) as Record<string, unknown>[];
		return rows.map((row) => this.mapTaskRunRow(row));
	}

	/** Distinct Pi session files from recent TaskRuns (for Session Insights). */
	listRecentPiSessionFiles(options?: { chatId?: string; instanceName?: string; limit?: number }): Array<{
		sessionFile: string;
		projectId: string | null;
		chatId: string;
		instanceName: string;
		updatedAt: string;
	}> {
		const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 80)));
		const clauses: string[] = ["pi_session_file IS NOT NULL", "TRIM(pi_session_file) != ''"];
		const params: Array<string | number> = [];
		if (options?.chatId) {
			clauses.push("chat_id = ?");
			params.push(options.chatId);
		}
		if (options?.instanceName) {
			clauses.push("instance_name = ?");
			params.push(options.instanceName);
		}
		params.push(limit);
		const rows = this.db
			.prepare(
				`SELECT pi_session_file AS session_file,
				        project_id,
				        chat_id,
				        instance_name,
				        MAX(COALESCE(ended_at, started_at, created_at)) AS latest
				 FROM task_runs
				 WHERE ${clauses.join(" AND ")}
				 GROUP BY pi_session_file, project_id, chat_id, instance_name
				 ORDER BY latest DESC
				 LIMIT ?`,
			)
			.all(...params) as Array<Record<string, unknown>>;
		return rows.map((row) => ({
			sessionFile: String(row.session_file),
			projectId: row.project_id == null ? null : String(row.project_id),
			chatId: String(row.chat_id),
			instanceName: String(row.instance_name),
			updatedAt: String(row.latest),
		}));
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
			title: String(row.title ?? ""),
			triggerSource: (row.trigger_source as TaskRunTriggerSource | undefined) ?? "user_main",
			artifacts: parseJson<TaskRunArtifactDto[]>(row.artifacts_json, []),
			toolCards: parseJson<TaskRunToolCard[]>(row.tool_cards_json, []),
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
