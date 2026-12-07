import { randomUUID } from "node:crypto";
import {
	type AgentProfileDto,
	type AgentProfileScope,
	canProjectMemberExecute,
	type ProjectMemberRole,
	parseModelSelection,
	type SpecDocumentDto,
	type SpecGraphNodeDto,
	type SpecGraphResponseDto,
} from "@pa/contracts";
import { DialogRespondSchema } from "@pa/contracts/schemas";
import type { RpcExtensionUIResponsePayload } from "@pa/pi-rpc";
import type { Hono } from "hono";
import {
	getSpecIndex,
	projectHasSpecs,
	type SpecNode,
	validateSpecs,
} from "../../../../../pi-extensions/spec-graph/core/index.ts";
import { listServerExtensionSummaries } from "../../extensions/registry.ts";
import {
	assembleFileAgentProfiles,
	visibleFileAgentProfiles,
} from "../../orchestrator/runtime/workspace-agent-files.ts";
import { resolveTrustedProjectResources } from "../../rpc/pi-resources.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import { canAccessWorkspace, canManageOrganization } from "../acl.ts";
import { isSuperAdminActor, type RequestActor, requireActiveActor } from "../auth.ts";
import { HttpRequestError } from "../http.ts";
import { type ApiRouterEnv, parseJsonBody } from "../router.ts";
import { parseIncomingFiles, parseIncomingImages } from "../uploads.ts";
import { validateModelSelection } from "./model-settings.ts";

function workspaceFileProfiles(
	store: PersonalAgentStore,
	actor: RequestActor | null,
	packageRoot: string,
): AgentProfileDto[] {
	const workspaces = store
		.listWorkspaces()
		.filter((workspace) => !actor || canAccessWorkspace(store, actor, workspace))
		.map((workspace) => ({ id: workspace.id, name: workspace.name, repoPath: workspace.repoPath }));
	return visibleFileAgentProfiles(
		store.unified.listAgentProfiles(),
		assembleFileAgentProfiles({ packageRoot, workspaces }),
	);
}

function resolveActorUserId(actor: RequestActor | null): string {
	return actor?.user?.id ?? actor?.collaborator.id ?? "local-owner";
}

function resolveActorOrgId(actor: RequestActor | null): string | null {
	return actor?.tokenAllowedOrgIds?.[0] ?? null;
}

function parseWorkspaceIds(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	const ids: string[] = [];
	const seen = new Set<string>();
	for (const entry of raw) {
		if (typeof entry !== "string") continue;
		const id = entry.trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		ids.push(id);
	}
	return ids;
}

function toSpecNodeDto(node: SpecNode): SpecGraphNodeDto {
	return {
		id: node.id,
		type: node.type,
		status: node.status,
		title: node.title,
		path: node.path,
		parent: node.parent ?? null,
		dependsOn: [...node["depends-on"]],
		references: [...node.references],
		implements: [...node.implements],
		covers: [...node.covers],
		tags: [...node.tags],
	};
}

/** Registers 0.10.0 Stage 5.1 routes: `/api/agent-profiles`, `/api/customizations`, `/api/projects`, `/api/chats`. */
export function registerUnifiedRoutes(app: Hono<ApiRouterEnv>): void {
	// ---- Agent Profiles ----
	app.get("/api/agent-profiles", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const orgId = c.req.query("orgId") || resolveActorOrgId(actor);
		const userId = resolveActorUserId(actor);
		const profiles = [
			...store.unified.listAgentProfiles({ orgId, userId }),
			...workspaceFileProfiles(store, actor, c.var.routeCtx.defaultCwd),
		];
		return c.json({ profiles });
	});

	app.post("/api/agent-profiles", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const body = await parseJsonBody(c);
		const scope = (typeof body.scope === "string" ? body.scope : "personal") as AgentProfileScope;
		const userId = resolveActorUserId(actor);
		const orgId = typeof body.orgId === "string" ? body.orgId : resolveActorOrgId(actor);

		if (scope === "builtin") {
			throw new HttpRequestError(403, "不可通过 API 创建 builtin AgentProfile");
		}
		if (scope === "global" && (!actor || !isSuperAdminActor(actor))) {
			throw new HttpRequestError(403, "仅超级管理员可创建 global AgentProfile");
		}
		if (scope === "org") {
			if (!orgId) throw new HttpRequestError(400, "创建 org AgentProfile 需要指定 orgId");
			if (!actor || (!isSuperAdminActor(actor) && !canManageOrganization(store, actor, orgId))) {
				throw new HttpRequestError(403, "仅组织管理员可创建组织级 AgentProfile");
			}
		}

		const modelPin = body.modelPin !== undefined ? parseModelSelection(body.modelPin) : null;
		const profile = store.unified.createAgentProfile({
			name: typeof body.name === "string" ? body.name : "",
			description: typeof body.description === "string" ? body.description : "",
			scope,
			orgId: scope === "org" ? orgId : null,
			ownerUserId: scope === "personal" ? userId : null,
			tools: Array.isArray(body.tools) ? body.tools.map(String) : undefined,
			modelPin,
			skills: Array.isArray(body.skills) ? body.skills.map(String) : undefined,
			userInvocable: typeof body.userInvocable === "boolean" ? body.userInvocable : undefined,
			inheritProjectContext:
				typeof body.inheritProjectContext === "boolean" ? body.inheritProjectContext : undefined,
			systemPrompt: typeof body.systemPrompt === "string" ? body.systemPrompt : "",
			enabled: typeof body.enabled === "boolean" ? body.enabled : true,
			source: "custom",
		});
		return c.json({ profile }, 201);
	});

	app.patch("/api/agent-profiles/:id", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const id = c.req.param("id");
		const existing = store.unified.getAgentProfileById(id);
		if (!existing) throw new HttpRequestError(404, `未找到 AgentProfile：${id}`);
		const body = await parseJsonBody(c);
		const userId = resolveActorUserId(actor);

		// For builtin/global profiles, PATCH with orgId updates org_agent_profile_overrides.
		if (existing.scope === "builtin" || existing.scope === "global") {
			const orgId = typeof body.orgId === "string" ? body.orgId : resolveActorOrgId(actor);
			if (!orgId) throw new HttpRequestError(400, "覆盖内置/全局 AgentProfile 需要指定 orgId");
			if (!actor || (!isSuperAdminActor(actor) && !canManageOrganization(store, actor, orgId))) {
				throw new HttpRequestError(403, "仅组织管理员可覆盖内置/全局 AgentProfile");
			}
			const override = store.unified.upsertOrgAgentProfileOverride({
				orgId,
				profileId: id,
				enabled: typeof body.enabled === "boolean" ? body.enabled : null,
				modelPinOverride: body.modelPinOverride !== undefined ? parseModelSelection(body.modelPinOverride) : null,
			});
			return c.json({ override });
		}

		if (existing.scope === "personal" && existing.ownerUserId !== userId) {
			throw new HttpRequestError(403, "无权修改其他用户的个人 AgentProfile");
		}
		if (
			existing.scope === "org" &&
			(!actor || (!isSuperAdminActor(actor) && !canManageOrganization(store, actor, existing.orgId)))
		) {
			throw new HttpRequestError(403, "仅组织管理员可修改组织级 AgentProfile");
		}

		const profile = store.unified.updateAgentProfile(id, {
			description: typeof body.description === "string" ? body.description : undefined,
			tools: Array.isArray(body.tools) ? body.tools.map(String) : undefined,
			modelPin: body.modelPin !== undefined ? parseModelSelection(body.modelPin) : undefined,
			skills: Array.isArray(body.skills) ? body.skills.map(String) : undefined,
			userInvocable: typeof body.userInvocable === "boolean" ? body.userInvocable : undefined,
			inheritProjectContext:
				typeof body.inheritProjectContext === "boolean" ? body.inheritProjectContext : undefined,
			systemPrompt: typeof body.systemPrompt === "string" ? body.systemPrompt : undefined,
			enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
		});
		return c.json({ profile });
	});

	app.delete("/api/agent-profiles/:id", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const id = c.req.param("id");
		const existing = store.unified.getAgentProfileById(id);
		if (!existing) throw new HttpRequestError(404, `未找到 AgentProfile：${id}`);
		const userId = resolveActorUserId(actor);
		if (existing.scope === "personal" && existing.ownerUserId !== userId) {
			throw new HttpRequestError(403, "无权删除其他用户的个人 AgentProfile");
		}
		if (
			existing.scope === "org" &&
			(!actor || (!isSuperAdminActor(actor) && !canManageOrganization(store, actor, existing.orgId)))
		) {
			throw new HttpRequestError(403, "仅组织管理员可删除组织级 AgentProfile");
		}
		store.unified.deleteAgentProfile(id);
		return c.json({ ok: true });
	});

	// ---- Customizations aggregation (4 groups: extensions, skills, agents, mcpServers) ----
	app.get("/api/customizations", async (c) => {
		const { store, readPiNativeSkills, getServerRuntimeConfig } = c.var.routeCtx;
		const actor = c.var.actor;
		const orgId = c.req.query("orgId") || resolveActorOrgId(actor);
		const userId = resolveActorUserId(actor);
		const runtimeConfig = getServerRuntimeConfig?.();
		const inheritLocalPiResources = Boolean(runtimeConfig?.inheritLocalPiResources);

		const extensions = listServerExtensionSummaries();
		const agents = [
			...store.unified.listAgentProfiles({ orgId, userId }),
			...workspaceFileProfiles(store, actor, c.var.routeCtx.defaultCwd),
		];
		const skills = readPiNativeSkills ? await readPiNativeSkills({ inheritLocalPiResources }).catch(() => []) : [];
		const mcpServers: Array<{ name: string; status: string }> = [];

		return c.json({
			extensions,
			skills,
			agents,
			mcpServers,
		});
	});

	// ---- Projects & Chats (0.10.0 container model) ----
	app.get("/api/projects", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const orgId = c.req.query("orgId") || resolveActorOrgId(actor);
		const projects = store.unified.listProjectsForUser(userId, orgId);
		return c.json({ projects });
	});

	app.post("/api/projects", async (c) => {
		const { store, broadcast } = c.var.routeCtx;
		const actor = c.var.actor;
		const body = await parseJsonBody(c);
		const userId = resolveActorUserId(actor);
		const orgId = typeof body.orgId === "string" ? body.orgId : resolveActorOrgId(actor);
		const rawName = typeof body.name === "string" ? body.name.trim() : "";
		if (!rawName) throw new HttpRequestError(400, "Project 名称不能为空");
		const groupName = typeof body.groupName === "string" ? body.groupName.trim() || null : null;
		const workspaceIds = parseWorkspaceIds(body.workspaceIds);
		for (const workspaceId of workspaceIds) {
			const workspace = store.getWorkspace(workspaceId);
			if (!workspace) throw new HttpRequestError(404, `工作区不存在：${workspaceId}`);
			if (!canAccessWorkspace(store, actor, workspace)) throw new HttpRequestError(403, "无权绑定该工作区");
		}
		const projectId = `proj_${randomUUID()}`;
		const sharedSpace = store.spaces.ensureProjectSpace({
			id: projectId,
			name: rawName.slice(0, 80),
			orgId,
			ownerUserId: orgId ? null : userId,
			createdBy: userId,
		});
		const created = store.unified.createProject({
			id: projectId,
			name: rawName,
			summary: typeof body.summary === "string" ? body.summary : "",
			groupName,
			orgId,
			sharedSpaceId: sharedSpace.id,
			workspaceIds,
			createdByUserId: userId,
		});
		broadcast("space_updated", { spaceId: sharedSpace.id });
		return c.json(created, 201);
	});

	app.get("/api/projects/:id", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		const project = store.unified.getProject(projectId);
		if (!project) throw new HttpRequestError(404, "Project 不存在");
		const members = store.unified.listProjectMembers(projectId);
		const chats = store.unified.listChatsForUser(userId, projectId);
		return c.json({ project, members, chats, myRole: role, canExecute: canProjectMemberExecute(role) });
	});

	app.patch("/api/projects/:id", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role || !canProjectMemberExecute(role)) {
			throw new HttpRequestError(403, "当前成员无权修改该 Project");
		}
		const body = await parseJsonBody(c);
		const workspaceIds = body.workspaceIds !== undefined ? parseWorkspaceIds(body.workspaceIds) : undefined;
		if (workspaceIds) {
			for (const workspaceId of workspaceIds) {
				const workspace = store.getWorkspace(workspaceId);
				if (!workspace) throw new HttpRequestError(404, `工作区不存在：${workspaceId}`);
				if (!canAccessWorkspace(store, actor, workspace)) throw new HttpRequestError(403, "无权绑定该工作区");
			}
		}
		const status =
			body.status === "open" || body.status === "archived" ? (body.status as "open" | "archived") : undefined;
		const updated = store.unified.updateProject(projectId, {
			...(typeof body.name === "string" ? { name: body.name } : {}),
			...(typeof body.summary === "string" ? { summary: body.summary } : {}),
			...(body.groupName !== undefined
				? { groupName: typeof body.groupName === "string" ? body.groupName : null }
				: {}),
			...(workspaceIds !== undefined ? { workspaceIds } : {}),
			...(status !== undefined ? { status } : {}),
		});
		if (!updated) throw new HttpRequestError(404, "Project 不存在");
		return c.json({ project: updated });
	});

	app.get("/api/projects/:id/workspaces", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		if (!store.unified.getProject(projectId)) throw new HttpRequestError(404, "Project 不存在");
		return c.json({ workspaces: store.unified.listProjectWorkspaces(projectId) });
	});

	// ---- Read-only Project Specs Graph (P-1008 S3: zero disk write routes) ----
	app.get("/api/projects/:id/specs", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		const project = store.unified.getProject(projectId);
		if (!project) throw new HttpRequestError(404, "Project 不存在");

		const requestedWsId = c.req.query("workspaceId")?.trim() || null;
		const chats = store.unified.listChatsForUser(userId, projectId);
		const fallbackWsId =
			chats.find((chat) => chat.chatRole === "main" && chat.workspaceId)?.workspaceId ??
			chats.find((chat) => chat.workspaceId)?.workspaceId ??
			project.workspaceIds[0] ??
			null;
		const targetWsId = requestedWsId ?? fallbackWsId;

		if (!targetWsId) {
			const empty: SpecGraphResponseDto = {
				projectId,
				workspaceId: null,
				workspaceName: null,
				hasDurableSpecs: false,
				nodes: [],
				validationIssues: [],
			};
			return c.json(empty);
		}

		const ws = store.getWorkspace(targetWsId);
		if (!ws) throw new HttpRequestError(404, `工作区不存在：${targetWsId}`);
		if (actor && !canAccessWorkspace(store, actor, ws)) {
			throw new HttpRequestError(403, "无权访问该工作区的规格图谱");
		}
		if (!ws.repoPath) {
			const empty: SpecGraphResponseDto = {
				projectId,
				workspaceId: ws.id,
				workspaceName: ws.name,
				hasDurableSpecs: false,
				nodes: [],
				validationIssues: [],
			};
			return c.json(empty);
		}

		const graph = getSpecIndex(ws.repoPath).getGraph();
		const validation = validateSpecs(graph);
		const response: SpecGraphResponseDto = {
			projectId,
			workspaceId: ws.id,
			workspaceName: ws.name,
			hasDurableSpecs: projectHasSpecs(ws.repoPath),
			nodes: graph.nodes.map(toSpecNodeDto),
			validationIssues: validation.issues,
		};
		return c.json(response);
	});

	app.get("/api/projects/:id/specs/:specId", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const specId = c.req.param("specId");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		const project = store.unified.getProject(projectId);
		if (!project) throw new HttpRequestError(404, "Project 不存在");

		const requestedWsId = c.req.query("workspaceId")?.trim() || null;
		const chats = store.unified.listChatsForUser(userId, projectId);
		const fallbackWsId =
			chats.find((chat) => chat.chatRole === "main" && chat.workspaceId)?.workspaceId ??
			chats.find((chat) => chat.workspaceId)?.workspaceId ??
			project.workspaceIds[0] ??
			null;
		const targetWsId = requestedWsId ?? fallbackWsId;
		if (!targetWsId) throw new HttpRequestError(404, "当前 Project 未绑定代码工作区");

		const ws = store.getWorkspace(targetWsId);
		if (!ws) throw new HttpRequestError(404, `工作区不存在：${targetWsId}`);
		if (actor && !canAccessWorkspace(store, actor, ws)) {
			throw new HttpRequestError(403, "无权访问该工作区的规格文档");
		}
		if (!ws.repoPath) throw new HttpRequestError(404, "目标工作区未绑定本地代码路径");

		const graph = getSpecIndex(ws.repoPath).getGraph();
		const node = graph.byId.get(specId);
		if (!node) throw new HttpRequestError(404, `未找到 Spec 节点：${specId}`);

		const doc: SpecDocumentDto = {
			...toSpecNodeDto(node),
			children: [...(graph.childrenById.get(node.id) ?? [])],
			dependents: [...(graph.dependentsById.get(node.id) ?? [])],
			referencedBy: [...(graph.referencedById.get(node.id) ?? [])],
			implementedBy: [...(graph.implementedById.get(node.id) ?? [])],
			body: node.body,
		};
		return c.json({ spec: doc });
	});

	app.post("/api/projects/:id/members", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const callerRole = store.unified.getProjectMemberRole(projectId, userId);
		if (callerRole !== "owner") {
			throw new HttpRequestError(403, "仅 Project 负责人可邀请或调整成员");
		}
		const body = await parseJsonBody(c);
		const targetUserId = typeof body.userId === "string" ? body.userId.trim() : "";
		const role = (typeof body.role === "string" ? body.role : "member") as ProjectMemberRole;
		if (!targetUserId) throw new HttpRequestError(400, "userId 不能为空");
		if (role !== "owner" && role !== "member" && role !== "viewer") {
			throw new HttpRequestError(400, "无效的 Project 成员角色");
		}
		const member = store.unified.upsertProjectMember(projectId, targetUserId, role);
		return c.json({ member }, 201);
	});

	app.delete("/api/projects/:id/members/:userId", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const callerUserId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const targetUserId = c.req.param("userId");
		const callerRole = store.unified.getProjectMemberRole(projectId, callerUserId);
		if (callerRole !== "owner") {
			throw new HttpRequestError(403, "仅 Project 负责人可移除成员");
		}
		store.unified.removeProjectMember(projectId, targetUserId);
		return c.json({ ok: true });
	});

	app.get("/api/chats", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.query("projectId") || null;
		const chats = store.unified.listChatsForUser(userId, projectId);
		return c.json({ chats });
	});

	app.post("/api/chats", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const body = await parseJsonBody(c);
		if (typeof body.workspaceId === "string") {
			const workspace = store.getWorkspace(body.workspaceId);
			if (!workspace) throw new HttpRequestError(404, "工作区不存在");
			if (!canAccessWorkspace(store, actor, workspace)) throw new HttpRequestError(403, "无权访问该工作区");
		}
		const chatRole = body.chatRole === "subagent" ? "subagent" : "main";
		const modelSelection =
			body.modelSelection !== undefined && chatRole === "main"
				? await validateModelSelection(c.var.routeCtx, body.modelSelection)
				: undefined;
		const chat = store.unified.createChat({
			projectId: typeof body.projectId === "string" ? body.projectId : null,
			workspaceId: typeof body.workspaceId === "string" ? body.workspaceId : null,
			ownerUserId: userId,
			chatRole,
			instanceName: typeof body.instanceName === "string" ? body.instanceName : null,
			profileId: typeof body.profileId === "string" ? body.profileId : null,
			title: typeof body.title === "string" ? body.title : "",
			...(modelSelection !== undefined ? { modelSelection } : {}),
		});
		return c.json({ chat }, 201);
	});

	app.patch("/api/chats/:chatId", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const chatId = c.req.param("chatId");
		const chat = store.unified.getChat(chatId);
		if (!chat) throw new HttpRequestError(404, "对话不存在");
		if (chat.projectId) {
			const role = store.unified.getProjectMemberRole(chat.projectId, userId);
			if (!role || !canProjectMemberExecute(role)) {
				throw new HttpRequestError(403, "无权修改该 Project 对话");
			}
		} else if (chat.ownerUserId !== userId) {
			throw new HttpRequestError(403, "无权修改其他用户的个人对话");
		}
		const body = await parseJsonBody(c);
		const status =
			body.status === "open" || body.status === "archived" ? (body.status as "open" | "archived") : undefined;
		const modelSelection =
			body.modelSelection !== undefined
				? await validateModelSelection(c.var.routeCtx, body.modelSelection)
				: undefined;
		const updated = store.unified.updateChat(chatId, {
			...(typeof body.title === "string" ? { title: body.title } : {}),
			...(status !== undefined ? { status } : {}),
			...(modelSelection !== undefined ? { modelSelection } : {}),
		});
		if (!updated) throw new HttpRequestError(404, "对话不存在");
		return c.json({ chat: updated });
	});

	// ---- F2: Live unified execution, board/run observation, and Pi native slash commands ----
	app.post("/api/chats/:chatId/messages", async (c) => {
		const { unifiedRuntime, store } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const orgId = resolveActorOrgId(actor);
		const chatId = c.req.param("chatId");
		const body = await parseJsonBody(c);
		const prompt =
			typeof body.prompt === "string" ? body.prompt : typeof body.content === "string" ? body.content : "";
		const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : null;
		const chat = store.unified.getChat(chatId);
		const targetWorkspaceId = workspaceId ?? chat?.workspaceId;
		if (targetWorkspaceId) {
			const workspace = store.getWorkspace(targetWorkspaceId);
			if (!workspace) throw new HttpRequestError(404, "工作区不存在");
			if (!canAccessWorkspace(store, actor, workspace)) throw new HttpRequestError(403, "无权访问该工作区");
		}
		const confirmFallbackToMain = body.confirmFallbackToMain === true;
		const parsedImages = parseIncomingImages(body.images);
		const parsedFiles = parseIncomingFiles(body.files);
		const started = await unifiedRuntime.startTurn({
			chatId,
			userId,
			orgId,
			prompt,
			images:
				parsedImages.length > 0
					? parsedImages.map((img) => ({ type: "image" as const, data: img.data, mimeType: img.mimeType }))
					: undefined,
			files:
				parsedFiles.length > 0
					? parsedFiles.map((f) => ({ kind: f.kind, name: f.name, content: f.content }))
					: undefined,
			workspaceId,
			confirmFallbackToMain,
		});
		return c.json(started, 202);
	});

	app.post("/api/chats/:chatId/abort", (c) => {
		const { store, unifiedRuntime } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const chatId = c.req.param("chatId");
		const chat = store.unified.getChat(chatId);
		if (!chat) throw new HttpRequestError(404, `未找到对话：${chatId}`);
		if (chat.projectId) {
			const role = store.unified.getProjectMemberRole(chat.projectId, userId);
			if (!role || !canProjectMemberExecute(role)) throw new HttpRequestError(403, "无权中止该 Project 的运行");
		} else if (chat.ownerUserId !== userId) {
			throw new HttpRequestError(403, "无权中止其他用户的个人对话");
		}
		const aborted = unifiedRuntime.abortTurn(chatId);
		return c.json({ ok: true, aborted });
	});

	app.get("/api/chats/:chatId/runs", (c) => {
		const { store, unifiedRuntime, dialogBroker } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const chatId = c.req.param("chatId");
		const chat = store.unified.getChat(chatId);
		if (!chat) throw new HttpRequestError(404, `未找到对话：${chatId}`);
		if (chat.projectId) {
			const role = store.unified.getProjectMemberRole(chat.projectId, userId);
			if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		} else if (chat.ownerUserId !== userId) {
			throw new HttpRequestError(403, "无权访问其他用户的个人对话");
		}
		const runs = unifiedRuntime.listChatRuns(chatId);
		const pendingDialogs = dialogBroker.listPending(chatId);
		return c.json({ chat, runs, running: unifiedRuntime.isRunning(chatId), pendingDialogs });
	});

	app.get("/api/projects/:id/board", (c) => {
		const { store, unifiedRuntime, dialogBroker } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		const project = store.unified.getProject(projectId);
		if (!project) throw new HttpRequestError(404, "Project 不存在");
		const members = store.unified.listProjectMembers(projectId);
		const chats = store.unified.listChatsForUser(userId, projectId);
		const chatIds = new Set(chats.map((ch) => ch.id));
		const pendingDialogs = dialogBroker.listPending().filter((dlg) => chatIds.has(dlg.matterId));
		const board = unifiedRuntime.getProjectBoard(projectId);
		return c.json({ project, members, pendingDialogs, ...board });
	});

	app.get("/api/projects/:id/runs", (c) => {
		const { store, unifiedRuntime } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		const runs = unifiedRuntime.listProjectRuns(projectId);
		return c.json({ runs });
	});

	app.post("/api/projects/:id/runs/:runId/resume", async (c) => {
		const { store, unifiedRuntime } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const runId = c.req.param("runId");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role || !canProjectMemberExecute(role)) {
			throw new HttpRequestError(403, "当前成员无权续接该 Project 中的任务");
		}
		let note: string | undefined;
		try {
			const body = await parseJsonBody(c);
			if (typeof body.note === "string") note = body.note;
		} catch {
			// Optional JSON body.
		}
		const resumed = await unifiedRuntime.resumeInterruptedRun({
			projectId,
			runId,
			userId,
			orgId: store.unified.getProject(projectId)?.orgId ?? null,
			note,
		});
		return c.json(resumed, 202);
	});

	app.get("/api/projects/:id/background-commands", (c) => {
		const { store, unifiedRuntime } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		const commands = unifiedRuntime.listProjectBackgroundCommands(projectId);
		return c.json({ commands });
	});

	app.get("/api/projects/:id/background-commands/:cmdId/output", (c) => {
		const { store, unifiedRuntime } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const cmdId = c.req.param("cmdId");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role) throw new HttpRequestError(403, "无权访问该 Project");
		const tailRaw = c.req.query("tailBytes");
		const tailBytes = tailRaw ? Number(tailRaw) : undefined;
		const res = unifiedRuntime.getProjectBackgroundCommandOutput(
			projectId,
			cmdId,
			Number.isFinite(tailBytes) ? tailBytes : undefined,
		);
		return c.json(res);
	});

	app.post("/api/projects/:id/background-commands/:cmdId/stop", async (c) => {
		const { store, unifiedRuntime } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const projectId = c.req.param("id");
		const cmdId = c.req.param("cmdId");
		const role = store.unified.getProjectMemberRole(projectId, userId);
		if (!role || !canProjectMemberExecute(role)) {
			throw new HttpRequestError(403, "当前成员无权停止该 Project 中的后台命令");
		}
		const command = await unifiedRuntime.stopProjectBackgroundCommand(projectId, cmdId);
		return c.json({ command });
	});

	app.get("/api/pi/commands", async (c) => {
		const { store, readPiNativeCommands, getServerRuntimeConfig } = c.var.routeCtx;
		const inheritLocalPiResources = Boolean(getServerRuntimeConfig?.()?.inheritLocalPiResources);
		const workspaceId = c.req.query("workspaceId")?.trim();
		const workspace = workspaceId ? store.getWorkspace(workspaceId) : null;
		if (workspaceId && !workspace) throw new HttpRequestError(404, "工作区不存在");
		if (workspace && !canAccessWorkspace(store, c.var.actor, workspace))
			throw new HttpRequestError(403, "无权访问该工作区");
		const resources = resolveTrustedProjectResources(workspace);
		const commands = readPiNativeCommands
			? await readPiNativeCommands({
					inheritLocalPiResources,
					refresh: c.req.query("refresh") === "1",
					cwd: workspace?.repoPath,
					extraSkillPaths: !inheritLocalPiResources ? resources.skillDirs : [],
					approveProjectResources: inheritLocalPiResources && resources.trusted,
				}).catch(() => [])
			: [];
		return c.json({ commands });
	});

	app.post("/api/dialogs/:dialogId/respond", async (c) => {
		const { store, dialogBroker } = c.var.routeCtx;
		const res = c.var.nodeRes!;
		const actor = c.var.actor;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const dialogId = c.req.param("dialogId");
		const pending = dialogBroker.listPending().find((d) => d.id === dialogId);
		const unifiedChat = pending ? store.unified.getChat(pending.matterId) : null;
		const actorUserId = resolveActorUserId(actor);
		const canRespondUnified = Boolean(
			unifiedChat &&
				(unifiedChat.projectId
					? (() => {
							const role = store.unified.getProjectMemberRole(unifiedChat.projectId, actorUserId);
							return Boolean(role && canProjectMemberExecute(role));
						})()
					: unifiedChat.ownerUserId === actorUserId),
		);
		if (!isSuperAdminActor(actor) && !canRespondUnified) {
			throw new HttpRequestError(403, "无权确认该交互弹窗");
		}
		const body = await parseJsonBody(c, DialogRespondSchema);
		let payload: RpcExtensionUIResponsePayload;
		if (body.cancelled === true) {
			payload = { cancelled: true };
		} else if (typeof body.confirmed === "boolean") {
			payload = { confirmed: body.confirmed };
		} else if (typeof body.value === "string") {
			payload = { value: body.value };
		} else {
			throw new HttpRequestError(400, "Expected confirmed, value, or cancelled");
		}

		const followUpInput = "value" in payload ? body.followUpInput?.trim() || undefined : undefined;
		const matched = dialogBroker.respond(dialogId, payload, followUpInput);
		if (!matched) {
			throw new HttpRequestError(404, `Pending dialog not found: ${dialogId}`);
		}
		return c.json({ ok: true, dialogId });
	});
}
