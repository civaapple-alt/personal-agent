/** Record shapes, SQLite row mappers, and pure merge/query helpers backing `UnifiedRunStore`. */

import type { DatabaseSync } from "node:sqlite";
import type {
	AgentProfileDto,
	ChatDto,
	ModelSelection,
	TaskRunActualModel,
	TaskRunArtifactDto,
	TaskRunDto,
	TaskRunStatus,
	TaskRunToolCard,
	TaskRunTriggerSource,
} from "@pa/contracts";

export interface UnifiedBoardMemberRecord {
	projectId: string;
	instanceName: string;
	/** Null when the member is a plugin role with no AgentProfile row. */
	profileId: string | null;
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
	/** Plugin-agent body for this run. Saved profiles leave this empty. */
	rolePrompt?: string;
}

export function parseJson<T>(raw: unknown, fallback: T): T {
	if (typeof raw !== "string" || !raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

export function nowIso(): string {
	return new Date().toISOString();
}

type Row = Record<string, unknown>;

export function mapChatRow(row: Row): ChatDto {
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

export function mapAgentProfileRow(row: Row): AgentProfileDto {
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

export function mapBoardMemberRow(row: Row): UnifiedBoardMemberRecord {
	return {
		projectId: String(row.project_id),
		instanceName: String(row.instance_name),
		profileId: row.profile_id == null ? null : String(row.profile_id),
		profileName: String(row.profile_name),
		tools: parseJson<string[]>(row.tools_json, []),
		assignedModel: parseJson<ModelSelection | null>(row.assigned_model_json, null),
		lastReadPostNo: Number(row.last_read_post_no),
		piSessionFile: row.pi_session_file == null ? null : String(row.pi_session_file),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	};
}

export function mapBoardPostRow(row: Row): UnifiedBoardPostRecord {
	return {
		id: String(row.id),
		projectId: String(row.project_id),
		postNo: Number(row.post_no),
		authorName: String(row.author_name),
		mentions: parseJson<string[]>(row.mentions_json, []),
		message: String(row.message),
		createdAt: String(row.created_at),
	};
}

export function mapTaskRunRow(row: Row): UnifiedTaskRunRecord {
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
		...(row.prompt_text ? { promptText: String(row.prompt_text) } : {}),
		...(row.role_prompt ? { rolePrompt: String(row.role_prompt) } : {}),
		...(row.role_description ? { roleDescription: String(row.role_description) } : {}),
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

/** Merges self-reported artifacts: same `docId`, or same kind with same path / url / bare label, updates in place. */
export function mergeTaskRunArtifacts(
	current: readonly TaskRunArtifactDto[],
	artifacts: readonly TaskRunArtifactDto[],
): TaskRunArtifactDto[] {
	const merged: TaskRunArtifactDto[] = [...current];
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
	return merged;
}

export interface RecentPiSessionFile {
	sessionFile: string;
	projectId: string | null;
	chatId: string;
	instanceName: string;
	updatedAt: string;
}

/** Distinct Pi session files from recent TaskRuns (for Session Insights). */
export function queryRecentPiSessionFiles(
	db: DatabaseSync,
	options?: { chatId?: string; instanceName?: string; limit?: number },
): RecentPiSessionFile[] {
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
	const rows = db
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
