import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
	type AgentProfileDto,
	type AgentProfileScope,
	type AgentProfileSource,
	type ChatDto,
	type ChatRole,
	canProjectMemberExecute,
	canScopeDefineAgentProfileName,
	type ModelSelection,
	normalizePiTools,
	type OrgAgentProfileOverrideDto,
	type ProjectDto,
	type ProjectMemberDto,
	type ProjectMemberRole,
	type ProjectWorkspaceDto,
	validateAgentProfileScopeBinding,
	validateChatContainerInvariant,
} from "@pa/contracts";
import { runInImmediateTransaction } from "./helpers.ts";

function nowIso(): string {
	return new Date().toISOString();
}

function parseJson<T>(raw: unknown, fallback: T): T {
	if (typeof raw !== "string" || !raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

export class UnifiedRepoError extends Error {
	readonly statusCode: number;

	constructor(statusCode: number, message: string) {
		super(message);
		this.name = "UnifiedRepoError";
		this.statusCode = statusCode;
	}
}

/** 0.10.0 domain repository for `agent_profiles`, `org_agent_profile_overrides`, `projects`, `project_members`, and `chats`. */
export class UnifiedRepo {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	private mapProfileRow(row: Record<string, unknown>): AgentProfileDto {
		return {
			id: String(row.id),
			name: String(row.name),
			description: String(row.description),
			scope: row.scope as AgentProfileScope,
			orgId: row.org_id == null ? null : String(row.org_id),
			ownerUserId: row.owner_user_id == null ? null : String(row.owner_user_id),
			tools: parseJson<string[]>(row.tools_json, []),
			modelPin: parseJson<ModelSelection | null>(row.model_pin_json, null),
			skills: parseJson<string[]>(row.skills_json, []),
			userInvocable: Number(row.user_invocable) === 1,
			inheritProjectContext: Number(row.inherit_project_context) === 1,
			systemPrompt: String(row.system_prompt),
			enabled: Number(row.enabled) === 1,
			source: row.source as AgentProfileSource,
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		};
	}

	listAgentProfiles(filter?: {
		orgId?: string | null;
		userId?: string | null;
	}): Array<AgentProfileDto & { orgOverride?: OrgAgentProfileOverrideDto | null }> {
		const rows = this.db.prepare("SELECT * FROM agent_profiles ORDER BY name ASC, id ASC").all() as Record<
			string,
			unknown
		>[];
		const overrides = new Map<string, OrgAgentProfileOverrideDto>();
		if (filter?.orgId) {
			const overrideRows = this.db
				.prepare("SELECT * FROM org_agent_profile_overrides WHERE org_id = ?")
				.all(filter.orgId) as Record<string, unknown>[];
			for (const row of overrideRows) {
				overrides.set(String(row.profile_id), {
					orgId: String(row.org_id),
					profileId: String(row.profile_id),
					enabled: row.enabled == null ? null : Number(row.enabled) === 1,
					modelPinOverride: parseJson<ModelSelection | null>(row.model_pin_override_json, null),
					updatedAt: String(row.updated_at),
				});
			}
		}

		const result: Array<AgentProfileDto & { orgOverride?: OrgAgentProfileOverrideDto | null }> = [];
		for (const row of rows) {
			const profile = this.mapProfileRow(row);
			if (profile.scope === "org" && filter?.orgId && profile.orgId !== filter.orgId) continue;
			if (profile.scope === "personal" && filter?.userId && profile.ownerUserId !== filter.userId) continue;
			const orgOverride = overrides.get(profile.id) ?? null;
			result.push({
				...profile,
				enabled: orgOverride?.enabled ?? profile.enabled,
				modelPin: orgOverride?.modelPinOverride ?? profile.modelPin,
				orgOverride,
			});
		}
		return result;
	}

	getAgentProfileById(id: string): AgentProfileDto | null {
		const row = this.db.prepare("SELECT * FROM agent_profiles WHERE id = ?").get(id) as
			| Record<string, unknown>
			| undefined;
		return row ? this.mapProfileRow(row) : null;
	}

	createAgentProfile(input: {
		name: string;
		description?: string;
		scope: AgentProfileScope;
		orgId?: string | null;
		ownerUserId?: string | null;
		tools?: string[];
		modelPin?: ModelSelection | null;
		skills?: string[];
		userInvocable?: boolean;
		inheritProjectContext?: boolean;
		systemPrompt?: string;
		enabled?: boolean;
		source?: AgentProfileSource;
	}): AgentProfileDto {
		const name = input.name.trim();
		if (!name) throw new UnifiedRepoError(400, "AgentProfile 名称不能为空");
		if (!canScopeDefineAgentProfileName(input.scope, name)) {
			throw new UnifiedRepoError(
				400,
				`保留内置名 ${name} 不可在 ${input.scope} 作用域重建，请使用组织覆盖或更换名称`,
			);
		}
		const orgId = input.orgId ?? null;
		const ownerUserId = input.ownerUserId ?? null;
		const scopeCheck = validateAgentProfileScopeBinding({ scope: input.scope, orgId, ownerUserId });
		if (!scopeCheck.ok) {
			throw new UnifiedRepoError(400, scopeCheck.message);
		}

		const now = nowIso();
		const id = `prof_${randomUUID()}`;
		const tools = normalizePiTools(input.tools ?? ["read", "grep", "find", "ls"]);
		const skills = [...new Set((input.skills ?? []).map((s) => s.trim()).filter(Boolean))];
		const profile: AgentProfileDto = {
			id,
			name,
			description: (input.description ?? "").trim(),
			scope: input.scope,
			orgId,
			ownerUserId,
			tools,
			modelPin: input.modelPin ?? null,
			skills,
			userInvocable: input.userInvocable ?? false,
			inheritProjectContext: input.inheritProjectContext ?? false,
			systemPrompt: input.systemPrompt ?? "",
			enabled: input.enabled ?? true,
			source: input.source ?? "custom",
			createdAt: now,
			updatedAt: now,
		};

		try {
			this.db
				.prepare(
					`INSERT INTO agent_profiles (
						id, name, description, scope, org_id, owner_user_id,
						tools_json, model_pin_json, skills_json, user_invocable,
						inherit_project_context, system_prompt, enabled, source, created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.run(
					profile.id,
					profile.name,
					profile.description,
					profile.scope,
					profile.orgId,
					profile.ownerUserId,
					JSON.stringify(profile.tools),
					profile.modelPin ? JSON.stringify(profile.modelPin) : null,
					JSON.stringify(profile.skills),
					profile.userInvocable ? 1 : 0,
					profile.inheritProjectContext ? 1 : 0,
					profile.systemPrompt,
					profile.enabled ? 1 : 0,
					profile.source,
					profile.createdAt,
					profile.updatedAt,
				);
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			if (msg.includes("UNIQUE constraint")) {
				throw new UnifiedRepoError(409, `同作用域下已存在名为 ${name} 的 AgentProfile`);
			}
			throw error;
		}
		return profile;
	}

	updateAgentProfile(
		id: string,
		patch: Partial<
			Pick<
				AgentProfileDto,
				| "description"
				| "tools"
				| "modelPin"
				| "skills"
				| "userInvocable"
				| "inheritProjectContext"
				| "systemPrompt"
				| "enabled"
			>
		>,
	): AgentProfileDto {
		const current = this.getAgentProfileById(id);
		if (!current) throw new UnifiedRepoError(404, `未找到 AgentProfile：${id}`);
		if (current.scope === "builtin") {
			throw new UnifiedRepoError(400, "内置 AgentProfile 不可直接修改定义，请使用组织覆盖接口");
		}
		const updated: AgentProfileDto = {
			...current,
			description: patch.description !== undefined ? patch.description.trim() : current.description,
			tools: patch.tools !== undefined ? normalizePiTools(patch.tools) : current.tools,
			modelPin: patch.modelPin !== undefined ? patch.modelPin : current.modelPin,
			skills:
				patch.skills !== undefined
					? [...new Set(patch.skills.map((s) => s.trim()).filter(Boolean))]
					: current.skills,
			userInvocable: patch.userInvocable !== undefined ? patch.userInvocable : current.userInvocable,
			inheritProjectContext:
				patch.inheritProjectContext !== undefined ? patch.inheritProjectContext : current.inheritProjectContext,
			systemPrompt: patch.systemPrompt !== undefined ? patch.systemPrompt : current.systemPrompt,
			enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
			updatedAt: nowIso(),
		};
		this.db
			.prepare(
				`UPDATE agent_profiles
				 SET description = ?, tools_json = ?, model_pin_json = ?, skills_json = ?,
				     user_invocable = ?, inherit_project_context = ?, system_prompt = ?, enabled = ?, updated_at = ?
				 WHERE id = ?`,
			)
			.run(
				updated.description,
				JSON.stringify(updated.tools),
				updated.modelPin ? JSON.stringify(updated.modelPin) : null,
				JSON.stringify(updated.skills),
				updated.userInvocable ? 1 : 0,
				updated.inheritProjectContext ? 1 : 0,
				updated.systemPrompt,
				updated.enabled ? 1 : 0,
				updated.updatedAt,
				id,
			);
		return updated;
	}

	upsertOrgAgentProfileOverride(input: {
		orgId: string;
		profileId: string;
		enabled: boolean | null;
		modelPinOverride: ModelSelection | null;
	}): OrgAgentProfileOverrideDto {
		const profile = this.getAgentProfileById(input.profileId);
		if (!profile) throw new UnifiedRepoError(404, `未找到 AgentProfile：${input.profileId}`);
		const now = nowIso();
		this.db
			.prepare(
				`INSERT INTO org_agent_profile_overrides (org_id, profile_id, enabled, model_pin_override_json, updated_at)
				 VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(org_id, profile_id) DO UPDATE SET
				   enabled = excluded.enabled,
				   model_pin_override_json = excluded.model_pin_override_json,
				   updated_at = excluded.updated_at`,
			)
			.run(
				input.orgId,
				input.profileId,
				input.enabled === null ? null : input.enabled ? 1 : 0,
				input.modelPinOverride ? JSON.stringify(input.modelPinOverride) : null,
				now,
			);
		return {
			orgId: input.orgId,
			profileId: input.profileId,
			enabled: input.enabled,
			modelPinOverride: input.modelPinOverride,
			updatedAt: now,
		};
	}

	deleteAgentProfile(id: string): void {
		const current = this.getAgentProfileById(id);
		if (!current) throw new UnifiedRepoError(404, `未找到 AgentProfile：${id}`);
		if (current.scope === "builtin") {
			throw new UnifiedRepoError(400, "内置 AgentProfile 不可删除");
		}
		this.db.prepare("DELETE FROM agent_profiles WHERE id = ?").run(id);
	}

	private mapProjectRow(row: Record<string, unknown>): ProjectDto {
		const id = String(row.id);
		return {
			id,
			name: String(row.name),
			summary: String(row.summary),
			groupName: row.group_name == null ? null : String(row.group_name),
			status: row.status as ProjectDto["status"],
			orgId: row.org_id == null ? null : String(row.org_id),
			sharedSpaceId: row.shared_space_id == null ? null : String(row.shared_space_id),
			workspaceIds: this.listProjectWorkspaceIds(id),
			createdByUserId: String(row.created_by_user_id),
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		};
	}

	listProjectWorkspaceIds(projectId: string): string[] {
		const rows = this.db
			.prepare(
				"SELECT workspace_id FROM project_workspaces WHERE project_id = ? ORDER BY added_at ASC, workspace_id ASC",
			)
			.all(projectId) as Array<{ workspace_id: string }>;
		return rows.map((row) => String(row.workspace_id));
	}

	listProjectWorkspaces(projectId: string): ProjectWorkspaceDto[] {
		const rows = this.db
			.prepare(
				"SELECT project_id, workspace_id, added_at FROM project_workspaces WHERE project_id = ? ORDER BY added_at ASC, workspace_id ASC",
			)
			.all(projectId) as Array<{ project_id: string; workspace_id: string; added_at: string }>;
		return rows.map((row) => ({
			projectId: String(row.project_id),
			workspaceId: String(row.workspace_id),
			addedAt: String(row.added_at),
		}));
	}

	/** Replace-all project workspace bindings and sync Main chat.workspaceId to the first id (or null). */
	setProjectWorkspaces(projectId: string, workspaceIds: string[], now = nowIso()): string[] {
		const uniqueIds: string[] = [];
		const seen = new Set<string>();
		for (const raw of workspaceIds) {
			const id = raw.trim();
			if (!id || seen.has(id)) continue;
			seen.add(id);
			uniqueIds.push(id);
		}
		this.db.prepare("DELETE FROM project_workspaces WHERE project_id = ?").run(projectId);
		const insert = this.db.prepare(
			"INSERT INTO project_workspaces (project_id, workspace_id, added_at) VALUES (?, ?, ?)",
		);
		for (const workspaceId of uniqueIds) {
			insert.run(projectId, workspaceId, now);
		}
		this.db
			.prepare(
				`UPDATE chats
				 SET workspace_id = ?, updated_at = ?
				 WHERE project_id = ? AND chat_role = 'main'`,
			)
			.run(uniqueIds[0] ?? null, now, projectId);
		return uniqueIds;
	}

	createProject(input: {
		id?: string;
		name: string;
		summary?: string;
		groupName?: string | null;
		orgId?: string | null;
		sharedSpaceId?: string | null;
		workspaceIds?: string[];
		createdByUserId: string;
	}): {
		project: ProjectDto;
		mainChat: ChatDto;
	} {
		const name = input.name.trim();
		if (!name) throw new UnifiedRepoError(400, "Project 名称不能为空");
		const groupName = input.groupName?.trim() || null;
		return runInImmediateTransaction(this.db, () => {
			const now = nowIso();
			const projectId = input.id?.trim() || `proj_${randomUUID()}`;
			this.db
				.prepare(
					`INSERT INTO projects (id, name, summary, group_name, status, org_id, shared_space_id, created_by_user_id, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.run(
					projectId,
					name,
					(input.summary ?? "").trim(),
					groupName,
					"open",
					input.orgId ?? null,
					input.sharedSpaceId ?? null,
					input.createdByUserId,
					now,
					now,
				);
			this.db
				.prepare(`INSERT INTO project_members (project_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`)
				.run(projectId, input.createdByUserId, now);

			const workspaceIds = this.setProjectWorkspaces(projectId, input.workspaceIds ?? [], now);
			const mainChat = this.insertChat({
				projectId,
				workspaceId: workspaceIds[0] ?? null,
				ownerUserId: input.createdByUserId,
				chatRole: "main",
				instanceName: null,
				profileId: null,
				title: "Main",
				now,
			});
			const project = this.getProject(projectId);
			if (!project) throw new UnifiedRepoError(500, "创建 Project 后读取失败");
			return { project, mainChat };
		});
	}

	updateProject(
		projectId: string,
		patch: {
			name?: string;
			summary?: string;
			groupName?: string | null;
			workspaceIds?: string[];
			status?: ProjectDto["status"];
		},
	): ProjectDto | null {
		const current = this.getProject(projectId);
		if (!current) return null;
		const name = patch.name !== undefined ? patch.name.trim() : current.name;
		if (!name) throw new UnifiedRepoError(400, "Project 名称不能为空");
		const summary = patch.summary !== undefined ? patch.summary.trim() : current.summary;
		const groupName = patch.groupName !== undefined ? patch.groupName?.trim() || null : (current.groupName ?? null);
		const status = patch.status !== undefined ? patch.status : current.status;
		if (status !== "open" && status !== "archived") {
			throw new UnifiedRepoError(400, "Project 状态仅支持 open 或 archived");
		}
		const now = nowIso();
		return runInImmediateTransaction(this.db, () => {
			this.db
				.prepare(
					"UPDATE projects SET name = ?, summary = ?, group_name = ?, status = ?, updated_at = ? WHERE id = ?",
				)
				.run(name, summary, groupName, status, now, projectId);
			if (patch.workspaceIds !== undefined) {
				this.setProjectWorkspaces(projectId, patch.workspaceIds, now);
			}
			return this.getProject(projectId);
		});
	}

	getProjectBySharedSpaceId(spaceId: string): ProjectDto | null {
		const row = this.db.prepare("SELECT * FROM projects WHERE shared_space_id = ? LIMIT 1").get(spaceId) as
			| Record<string, unknown>
			| undefined;
		return row ? this.mapProjectRow(row) : null;
	}

	listAllProjects(): ProjectDto[] {
		const rows = this.db.prepare("SELECT * FROM projects ORDER BY updated_at DESC").all() as Record<
			string,
			unknown
		>[];
		return rows.map((row) => this.mapProjectRow(row));
	}

	listProjectsForUser(userId: string, orgId?: string | null): ProjectDto[] {
		const rows = this.db
			.prepare(
				`SELECT p.* FROM projects p
				 INNER JOIN project_members pm ON pm.project_id = p.id
				 WHERE pm.user_id = ?
				 ORDER BY p.updated_at DESC`,
			)
			.all(userId) as Record<string, unknown>[];
		return rows
			.map((row) => this.mapProjectRow(row))
			.filter((project) => !orgId || project.orgId === null || project.orgId === orgId);
	}

	getProject(projectId: string): ProjectDto | null {
		const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as
			| Record<string, unknown>
			| undefined;
		return row ? this.mapProjectRow(row) : null;
	}

	listProjectMembers(projectId: string): ProjectMemberDto[] {
		const rows = this.db
			.prepare("SELECT * FROM project_members WHERE project_id = ? ORDER BY joined_at ASC")
			.all(projectId) as Record<string, unknown>[];
		return rows.map((row) => ({
			projectId: String(row.project_id),
			userId: String(row.user_id),
			role: row.role as ProjectMemberRole,
			joinedAt: String(row.joined_at),
		}));
	}

	getProjectMemberRole(projectId: string, userId: string): ProjectMemberRole | null {
		const row = this.db
			.prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
			.get(projectId, userId) as { role?: string } | undefined;
		return row?.role ? (row.role as ProjectMemberRole) : null;
	}

	upsertProjectMember(projectId: string, userId: string, role: ProjectMemberRole): ProjectMemberDto {
		const now = nowIso();
		this.db
			.prepare(
				`INSERT INTO project_members (project_id, user_id, role, joined_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`,
			)
			.run(projectId, userId, role, now);
		return { projectId, userId, role, joinedAt: now };
	}

	removeProjectMember(projectId: string, userId: string): void {
		this.db.prepare("DELETE FROM project_members WHERE project_id = ? AND user_id = ?").run(projectId, userId);
	}

	private mapChatRow(row: Record<string, unknown>): ChatDto {
		return {
			id: String(row.id),
			projectId: row.project_id == null ? null : String(row.project_id),
			workspaceId: row.workspace_id == null ? null : String(row.workspace_id),
			ownerUserId: String(row.owner_user_id),
			chatRole: row.chat_role as ChatRole,
			instanceName: row.instance_name == null ? null : String(row.instance_name),
			profileId: row.profile_id == null ? null : String(row.profile_id),
			title: String(row.title),
			status: row.status as ChatDto["status"],
			modelSelection: parseJson<ChatDto["modelSelection"]>(row.model_selection_json, null),
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
			...(row.last_activity_at == null ? {} : { lastActivityAt: String(row.last_activity_at) }),
		};
	}

	private insertChat(input: {
		projectId: string | null;
		workspaceId: string | null;
		ownerUserId: string;
		chatRole: ChatRole;
		instanceName: string | null;
		profileId: string | null;
		title: string;
		modelSelection?: ChatDto["modelSelection"];
		now: string;
	}): ChatDto {
		const invariant = validateChatContainerInvariant({
			projectId: input.projectId,
			chatRole: input.chatRole,
			instanceName: input.instanceName,
		});
		if (!invariant.ok) {
			throw new UnifiedRepoError(400, invariant.message);
		}
		const modelSelection = input.chatRole === "main" ? (input.modelSelection ?? null) : null;
		const chat: ChatDto = {
			id: `chat_${randomUUID()}`,
			projectId: input.projectId,
			workspaceId: input.workspaceId,
			ownerUserId: input.ownerUserId,
			chatRole: input.chatRole,
			instanceName: input.instanceName,
			profileId: input.profileId,
			title: input.title,
			status: "open",
			modelSelection,
			createdAt: input.now,
			updatedAt: input.now,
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
				chat.modelSelection ? JSON.stringify(chat.modelSelection) : null,
				chat.createdAt,
				chat.updatedAt,
			);
		return chat;
	}

	createChat(input: {
		projectId?: string | null;
		workspaceId?: string | null;
		ownerUserId: string;
		chatRole?: ChatRole;
		instanceName?: string | null;
		profileId?: string | null;
		title?: string;
		modelSelection?: ChatDto["modelSelection"];
	}): ChatDto {
		const projectId = input.projectId ?? null;
		if (projectId !== null) {
			const role = this.getProjectMemberRole(projectId, input.ownerUserId);
			if (!role || !canProjectMemberExecute(role)) {
				throw new UnifiedRepoError(403, "当前用户无权在该 Project 下创建对话");
			}
		}
		return this.insertChat({
			projectId,
			workspaceId: input.workspaceId ?? null,
			ownerUserId: input.ownerUserId,
			chatRole: input.chatRole ?? "main",
			instanceName: input.instanceName ?? null,
			profileId: input.profileId ?? null,
			title: (input.title ?? "").trim(),
			modelSelection: input.modelSelection ?? null,
			now: nowIso(),
		});
	}

	getChat(chatId: string): ChatDto | null {
		const row = this.db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId) as
			| Record<string, unknown>
			| undefined;
		return row ? this.mapChatRow(row) : null;
	}

	updateChat(
		chatId: string,
		patch: { title?: string; status?: ChatDto["status"]; modelSelection?: ChatDto["modelSelection"] },
	): ChatDto | null {
		const current = this.getChat(chatId);
		if (!current) return null;
		const title = patch.title !== undefined ? patch.title.trim() : current.title;
		const status = patch.status !== undefined ? patch.status : current.status;
		if (status !== "open" && status !== "archived") {
			throw new UnifiedRepoError(400, "Chat 状态仅支持 open 或 archived");
		}
		if (patch.modelSelection !== undefined && current.chatRole !== "main") {
			throw new UnifiedRepoError(400, "仅 Main 对话可设置会话模型");
		}
		const modelSelection = patch.modelSelection !== undefined ? patch.modelSelection : current.modelSelection;
		const now = nowIso();
		this.db
			.prepare("UPDATE chats SET title = ?, status = ?, model_selection_json = ?, updated_at = ? WHERE id = ?")
			.run(title, status, modelSelection ? JSON.stringify(modelSelection) : null, now, chatId);
		return this.getChat(chatId);
	}

	listChatsForUser(userId: string, projectId?: string | null): ChatDto[] {
		if (projectId) {
			const role = this.getProjectMemberRole(projectId, userId);
			if (!role) throw new UnifiedRepoError(403, "当前用户无权访问该 Project");
			const rows = this.db
				.prepare("SELECT * FROM chats WHERE project_id = ? ORDER BY created_at ASC")
				.all(projectId) as Record<string, unknown>[];
			return rows.map((row) => this.mapChatRow(row));
		}
		// Personal lightweight chats strictly private to ownerUserId
		const rows = this.db
			.prepare(
				`SELECT c.*, COALESCE((SELECT MAX(r.created_at) FROM task_runs r WHERE r.chat_id = c.id), c.updated_at) AS last_activity_at
				FROM chats c WHERE c.project_id IS NULL AND c.owner_user_id = ? ORDER BY c.updated_at DESC`,
			)
			.all(userId) as Record<string, unknown>[];
		return rows.map((row) => this.mapChatRow(row));
	}
}
