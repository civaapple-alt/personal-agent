import {
	type AgentProfileScope,
	canProjectMemberExecute,
	type ProjectMemberRole,
	parseModelSelection,
} from "@pa/contracts";
import { DialogRespondSchema } from "@pa/contracts/schemas";
import type { RpcExtensionUIResponsePayload } from "@pa/pi-rpc";
import type { Hono } from "hono";
import { listServerExtensionSummaries } from "../../extensions/registry.ts";
import { canManageOrganization } from "../acl.ts";
import { isSuperAdminActor, type RequestActor, requireActiveActor } from "../auth.ts";
import { HttpRequestError } from "../http.ts";
import { type ApiRouterEnv, parseJsonBody } from "../router.ts";
import { parseIncomingFiles, parseIncomingImages } from "../uploads.ts";

function resolveActorUserId(actor: RequestActor | null): string {
	return actor?.user?.id ?? actor?.collaborator.id ?? "local-owner";
}

function resolveActorOrgId(actor: RequestActor | null): string | null {
	return actor?.tokenAllowedOrgIds?.[0] ?? null;
}

/** Registers 0.10.0 Stage 5.1 routes: `/api/agent-profiles`, `/api/customizations`, `/api/projects`, `/api/chats`. */
export function registerUnifiedRoutes(app: Hono<ApiRouterEnv>): void {
	// ---- Agent Profiles ----
	app.get("/api/agent-profiles", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const orgId = c.req.query("orgId") || resolveActorOrgId(actor);
		const userId = resolveActorUserId(actor);
		const profiles = store.unified.listAgentProfiles({ orgId, userId });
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
		const agents = store.unified.listAgentProfiles({ orgId, userId });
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
		const sharedSpace = store.spaces.createCustomSpace({
			name: `${rawName.slice(0, 80)} · 资料空间`,
			description: `Project「${rawName}」共享资料空间`,
			orgId,
			ownerUserId: orgId ? null : userId,
			visibility: orgId ? "org" : "private",
			createdBy: userId,
		});
		const created = store.unified.createProject({
			name: rawName,
			summary: typeof body.summary === "string" ? body.summary : "",
			orgId,
			sharedSpaceId: sharedSpace.id,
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
		return c.json({ project, members, chats });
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
		const chat = store.unified.createChat({
			projectId: typeof body.projectId === "string" ? body.projectId : null,
			workspaceId: typeof body.workspaceId === "string" ? body.workspaceId : null,
			ownerUserId: userId,
			chatRole: body.chatRole === "subagent" ? "subagent" : "main",
			instanceName: typeof body.instanceName === "string" ? body.instanceName : null,
			profileId: typeof body.profileId === "string" ? body.profileId : null,
			title: typeof body.title === "string" ? body.title : "",
		});
		return c.json({ chat }, 201);
	});

	// ---- F2: Live unified execution, board/run observation, and Pi native slash commands ----
	app.post("/api/chats/:chatId/messages", async (c) => {
		const { unifiedRuntime } = c.var.routeCtx;
		if (!unifiedRuntime) throw new HttpRequestError(503, "统一执行引擎未初始化");
		const actor = c.var.actor;
		const userId = resolveActorUserId(actor);
		const orgId = resolveActorOrgId(actor);
		const chatId = c.req.param("chatId");
		const body = await parseJsonBody(c);
		const prompt =
			typeof body.prompt === "string" ? body.prompt : typeof body.content === "string" ? body.content : "";
		const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : null;
		const confirmFallbackToMain = body.confirmFallbackToMain === true;
		const parsedImages = parseIncomingImages(body.images);
		const parsedFiles = parseIncomingFiles(body.files);
		const started = unifiedRuntime.startTurn({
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
			if (!role || role === "viewer") throw new HttpRequestError(403, "无权中止该 Project 的运行");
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

	app.get("/api/pi/commands", async (c) => {
		const { readPiNativeCommands, getServerRuntimeConfig } = c.var.routeCtx;
		const runtimeConfig = getServerRuntimeConfig?.();
		const inheritLocalPiResources = Boolean(runtimeConfig?.inheritLocalPiResources);
		const refresh = c.req.query("refresh") === "1";
		const commands = readPiNativeCommands
			? await readPiNativeCommands({ inheritLocalPiResources, refresh }).catch(() => [])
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

		const matched = dialogBroker.respond(dialogId, payload);
		if (!matched) {
			throw new HttpRequestError(404, `Pending dialog not found: ${dialogId}`);
		}
		return c.json({ ok: true, dialogId });
	});
}
