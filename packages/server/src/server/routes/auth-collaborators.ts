import { resolve } from "node:path";
import { JoinOrgSchema } from "@pa/contracts/schemas";
import type { Hono } from "hono";
import { buildRuntimeOverview } from "../../orchestrator/runtime/runtime-info.ts";
import {
	buildSessionInsightsReport,
	discoverPiSessionFiles,
	type SessionInsightSource,
} from "../../orchestrator/runtime/session-insights.ts";
import { toPublicUser } from "../../storage/repositories.ts";
import type { OrgMemberRole } from "../../storage/types.ts";
import {
	canAccessOrganization,
	canAccessWorkspace,
	canManageOrganization,
	getActorOrgRole,
	requireOrgAccess,
	requireOrgAdmin,
} from "../acl.ts";
import { isSuperAdminActor, type RequestActor, requireActiveActor } from "../auth.ts";
import { HttpRequestError } from "../http.ts";
import { type ApiRouterEnv, parseJsonBody } from "../router.ts";
import { auditActorAction, formatWorkspaceForActor } from "./context.ts";

function resolveInsightsActorUserId(actor: RequestActor): string {
	return actor.user?.id ?? actor.collaborator.id;
}

function parseOrgMemberRole(raw: unknown): OrgMemberRole | null {
	if (raw === "org_owner" || raw === "org_admin" || raw === "org_member" || raw === "org_viewer") {
		return raw;
	}
	return null;
}

/** Register `/api/bootstrap`, `/api/runtime`, and per-org member/invite routes. */
export function registerBootstrapAndCollaboratorRoutes(app: Hono<ApiRouterEnv>): void {
	app.get("/api/bootstrap", (c) => {
		const ctx = c.var.routeCtx;
		const { store, dialogBroker, previewManager } = ctx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const settings = store.getPlatformSettings(ctx.defaultWorkspacesRoot);
		const scopedOrgs = store
			.listOrganizations()
			.filter((org) => canAccessOrganization(store, actor, org.id))
			.map((org) => ({
				...org,
				orgRole: getActorOrgRole(store, actor, org.id) ?? "org_member",
			}));
		const scopedWorkspaces = store
			.listWorkspaces()
			.filter((ws) => canAccessWorkspace(store, actor, ws))
			.map((ws) => formatWorkspaceForActor(store, ws, actor));
		const isAdmin = isSuperAdminActor(actor);
		const scopedPendingDialogs = dialogBroker.listPending().filter((d) => {
			if (isAdmin) return true;
			const chat = store.unified.getChat(d.matterId);
			const project = chat?.projectId
				? store.unified.getProject(chat.projectId)
				: store.unified.getProject(d.matterId);
			return project ? canAccessOrganization(store, actor, project.orgId) : false;
		});
		const scopedPreviews = previewManager.listPreviews().filter(() => isAdmin);

		const orgMembersByOrgId: Record<string, ReturnType<typeof store.listOrgMembers>> = {};
		for (const org of scopedOrgs) {
			orgMembersByOrgId[org.id] = store.listOrgMembers(org.id);
		}

		return c.json({
			unifiedConversation: true,
			authKind: actor.authKind,
			currentUser: actor.collaborator,
			accountUser: actor.user ? toPublicUser(actor.user) : null,
			platformPolicy: {
				requireAuth: Boolean(ctx.requireAuth),
				registrationMode: settings.registrationMode,
				allowLocalWorkspacePath: settings.allowLocalWorkspacePath || isAdmin,
				allowCommandPreviews: settings.allowCommandPreviews || isAdmin,
			},
			workspaces: scopedWorkspaces,
			organizations: scopedOrgs,
			orgMembersByOrgId,
			pendingDialogs: scopedPendingDialogs,
			previews: scopedPreviews,
		});
	});

	app.get("/api/runtime", async (c) => {
		const ctx = c.var.routeCtx;
		const { store } = ctx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const settings = store.getPlatformSettings(ctx.defaultWorkspacesRoot);
		const rawExtensions = (process.env.PA_PI_EXTENSIONS ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		const overview = await buildRuntimeOverview({
			config: {
				defaultCwd: ctx.defaultCwd,
				sessionDir: ctx.dataDir ? `${ctx.dataDir}/unified-sessions` : null,
				noSession: false,
				extensions: rawExtensions,
				webSearchProvider: settings.webSearchProvider,
				systemOneEnabled: false,
			},
			serverConfig: ctx.getServerRuntimeConfig?.(),
			activeProfileNames: store.unified.listAgentProfiles().map((p) => p.name),
			isOwner: isSuperAdminActor(actor),
			probePiCli: ctx.probePiCli,
		});
		return c.json(overview);
	});

	app.get("/api/runtime/insights", (c) => {
		const ctx = c.var.routeCtx;
		const { store } = ctx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);

		const chatIdParam = c.req.query("matterId")?.trim() || c.req.query("chatId")?.trim() || undefined;
		const instanceParam = c.req.query("memberId")?.trim() || undefined;
		const limitParam = Number(c.req.query("limit") ?? "40");
		const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(100, Math.floor(limitParam))) : 40;
		const userId = resolveInsightsActorUserId(actor);
		const isAdmin = isSuperAdminActor(actor);

		if (chatIdParam) {
			const chat = store.unified.getChat(chatIdParam);
			if (!chat) throw new HttpRequestError(404, `Chat not found: ${chatIdParam}`);
			if (chat.projectId) {
				const role = store.unified.getProjectMemberRole(chat.projectId, userId);
				if (!role && !isAdmin && actor.authKind !== "loopback") {
					throw new HttpRequestError(403, "无权访问该对话的会话洞察");
				}
			}
		}

		const runStore = ctx.unifiedRuntime?.getRunStore();
		const rawSessions =
			runStore?.listRecentPiSessionFiles({
				chatId: chatIdParam,
				instanceName: instanceParam,
				limit: limit * 2,
			}) ?? [];

		const projectAccess = new Map<string, boolean>();
		const sources: SessionInsightSource[] = [];
		for (const session of rawSessions) {
			if (session.projectId) {
				let allowed = projectAccess.get(session.projectId);
				if (allowed === undefined) {
					allowed =
						isAdmin ||
						actor.authKind === "loopback" ||
						Boolean(store.unified.getProjectMemberRole(session.projectId, userId));
					projectAccess.set(session.projectId, allowed);
				}
				if (!allowed) continue;
			}
			sources.push({
				sessionFile: session.sessionFile,
				sessionId: undefined,
				// matterId = Project id for `#/projects/:id`; chatId for repo/personal `#/repo-chats/:id`.
				matterId: session.projectId,
				chatId: session.chatId,
				memberId: session.instanceName,
				memberName: session.instanceName,
				updatedAt: session.updatedAt,
			});
			if (sources.length >= limit) break;
		}

		// Solo fallback: scan on-disk unified-sessions when TaskRuns have not recorded paths yet.
		if (sources.length === 0 && !chatIdParam && (isAdmin || actor.authKind === "loopback") && ctx.dataDir) {
			for (const disk of discoverPiSessionFiles(resolve(ctx.dataDir, "unified-sessions"), limit)) {
				sources.push(disk);
			}
		}

		const report = buildSessionInsightsReport(sources, {
			matterId: chatIdParam ?? null,
			memberId: instanceParam ?? null,
		});
		return c.json(report);
	});

	// Register `/api/organizations/join` before parameterized `/api/organizations/:orgId/*` routes.
	app.post("/api/organizations/join", async (c) => {
		const ctx = c.var.routeCtx;
		const { store, broadcast } = ctx;
		const actor = c.var.actor;
		const req = c.var.nodeReq!;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		if (!actor.user) {
			throw new HttpRequestError(400, "请先使用个人账号登录后再加入组织");
		}
		const { inviteToken } = await parseJsonBody(c, JoinOrgSchema);
		let result: ReturnType<typeof store.consumeOrgInviteByToken>;
		try {
			result = store.consumeOrgInviteByToken(inviteToken, actor.user.id);
		} catch (err) {
			throw new HttpRequestError(400, err instanceof Error ? err.message : String(err));
		}
		const org = store.getOrganization(result.invite.orgId);
		auditActorAction(ctx, req, actor, {
			action: "org.join_invite",
			targetType: "organization",
			targetId: result.invite.orgId,
			orgId: result.invite.orgId,
			detail: { orgRole: result.membership.orgRole },
		});
		if (org) {
			broadcast("organization_updated", { organization: org }, { orgId: org.id });
		}
		return c.json({ ok: true, organization: org, membership: result.membership });
	});

	app.get("/api/organizations/:orgId/members", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		const orgId = c.req.param("orgId");
		if (!store.getOrganization(orgId)) {
			throw new HttpRequestError(404, `Organization not found: ${orgId}`);
		}
		if (!requireOrgAccess(res, store, actor, orgId)) return c.body(null);
		const canAdminOrg = canManageOrganization(store, actor, orgId);
		return c.json({
			members: store.listOrgMembers(orgId),
			invites: canAdminOrg ? store.listOrgInvites(orgId) : [],
		});
	});

	app.post("/api/organizations/:orgId/members", async (c) => {
		const ctx = c.var.routeCtx;
		const { store, broadcast } = ctx;
		const actor = c.var.actor;
		const req = c.var.nodeReq!;
		const res = c.var.nodeRes!;
		const orgId = c.req.param("orgId");
		if (!store.getOrganization(orgId)) {
			throw new HttpRequestError(404, `Organization not found: ${orgId}`);
		}
		if (!requireOrgAdmin(res, store, actor, orgId)) return c.body(null);
		const body = await parseJsonBody(c);
		const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
		const userId = typeof body.userId === "string" ? body.userId.trim() : "";
		const targetUser = email ? store.getUserByEmail(email) : userId ? store.getUserById(userId) : null;
		if (!targetUser) {
			throw new HttpRequestError(404, "未找到该注册账号，请确认对方已完成邮箱注册或改用组织邀请链接");
		}
		if (targetUser.status === "disabled") {
			throw new HttpRequestError(400, "该用户账号已被停用");
		}
		const orgRole = parseOrgMemberRole(body.orgRole) ?? "org_member";
		const actorRole = getActorOrgRole(store, actor, orgId);
		if (orgRole === "org_owner" && actorRole !== "org_owner" && !isSuperAdminActor(actor)) {
			throw new HttpRequestError(403, "仅组织所有者或超级管理员可授予 org_owner 角色");
		}
		const membership = store.upsertOrgMember({
			orgId,
			userId: targetUser.id,
			orgRole,
			roleTitle: typeof body.roleTitle === "string" ? body.roleTitle : undefined,
		});
		auditActorAction(ctx, req, actor, {
			action: "org.add_member",
			targetType: "user",
			targetId: targetUser.id,
			orgId,
			detail: { orgRole, email: targetUser.email },
		});
		const org = store.getOrganization(orgId)!;
		broadcast("organization_updated", { organization: org }, { orgId });
		return c.json({ member: membership }, 201);
	});

	app.patch("/api/organizations/:orgId/members/:targetUserId", async (c) => {
		const ctx = c.var.routeCtx;
		const { store, broadcast } = ctx;
		const actor = c.var.actor;
		const req = c.var.nodeReq!;
		const res = c.var.nodeRes!;
		const orgId = c.req.param("orgId");
		const targetUserId = c.req.param("targetUserId");
		if (!store.getOrganization(orgId)) {
			throw new HttpRequestError(404, `Organization not found: ${orgId}`);
		}
		if (!requireOrgAdmin(res, store, actor, orgId)) return c.body(null);
		const existing = store.getOrgMembership(orgId, targetUserId);
		if (!existing) {
			throw new HttpRequestError(404, "成员不属于当前组织");
		}
		const body = await parseJsonBody(c);
		const nextRole = body.orgRole !== undefined ? parseOrgMemberRole(body.orgRole) : existing.orgRole;
		if (!nextRole) {
			throw new HttpRequestError(400, "无效的 orgRole");
		}
		const actorRole = getActorOrgRole(store, actor, orgId);
		if (
			(existing.orgRole === "org_owner" || nextRole === "org_owner") &&
			actorRole !== "org_owner" &&
			!isSuperAdminActor(actor)
		) {
			throw new HttpRequestError(403, "仅组织所有者或超级管理员可变更 org_owner 权限");
		}
		const updated = store.upsertOrgMember({
			orgId,
			userId: targetUserId,
			orgRole: nextRole,
			roleTitle: typeof body.roleTitle === "string" ? body.roleTitle : existing.roleTitle,
		});
		auditActorAction(ctx, req, actor, {
			action: "org.update_member",
			targetType: "user",
			targetId: targetUserId,
			orgId,
			detail: { orgRole: updated.orgRole },
		});
		broadcast("organization_updated", { organization: store.getOrganization(orgId)! }, { orgId });
		return c.json({ member: updated });
	});

	app.delete("/api/organizations/:orgId/members/:targetUserId", (c) => {
		const ctx = c.var.routeCtx;
		const { store, broadcast } = ctx;
		const actor = c.var.actor;
		const req = c.var.nodeReq!;
		const res = c.var.nodeRes!;
		const orgId = c.req.param("orgId");
		const targetUserId = c.req.param("targetUserId");
		if (!store.getOrganization(orgId)) {
			throw new HttpRequestError(404, `Organization not found: ${orgId}`);
		}
		if (!requireActiveActor(res, actor)) return c.body(null);
		const isSelf = actor.user?.id === targetUserId;
		if (!isSelf && !canManageOrganization(store, actor, orgId)) {
			throw new HttpRequestError(403, "无权移出组织成员");
		}
		const existing = store.getOrgMembership(orgId, targetUserId);
		if (!existing) {
			throw new HttpRequestError(404, "成员不属于当前组织");
		}
		const actorRole = getActorOrgRole(store, actor, orgId);
		if (!isSelf && existing.orgRole === "org_owner" && actorRole !== "org_owner" && !isSuperAdminActor(actor)) {
			throw new HttpRequestError(403, "仅组织所有者或超级管理员可移出组织所有者");
		}
		store.removeOrgMember(orgId, targetUserId);
		auditActorAction(ctx, req, actor, {
			action: "org.remove_member",
			targetType: "user",
			targetId: targetUserId,
			orgId,
		});
		broadcast("organization_updated", { organization: store.getOrganization(orgId)! }, { orgId });
		return c.json({ ok: true, removedUserId: targetUserId });
	});

	app.get("/api/organizations/:orgId/invites", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		const orgId = c.req.param("orgId");
		if (!store.getOrganization(orgId)) {
			throw new HttpRequestError(404, `Organization not found: ${orgId}`);
		}
		if (!requireOrgAdmin(res, store, actor, orgId)) return c.body(null);
		return c.json({ invites: store.listOrgInvites(orgId) });
	});

	app.post("/api/organizations/:orgId/invites", async (c) => {
		const ctx = c.var.routeCtx;
		const { store } = ctx;
		const actor = c.var.actor;
		const req = c.var.nodeReq!;
		const res = c.var.nodeRes!;
		const orgId = c.req.param("orgId");
		if (!store.getOrganization(orgId)) {
			throw new HttpRequestError(404, `Organization not found: ${orgId}`);
		}
		if (!requireOrgAdmin(res, store, actor, orgId)) return c.body(null);
		const body = await parseJsonBody(c);
		const orgRole = parseOrgMemberRole(body.orgRole) ?? "org_member";
		const actorRole = getActorOrgRole(store, actor, orgId);
		if (orgRole === "org_owner" && actorRole !== "org_owner" && !isSuperAdminActor(actor)) {
			throw new HttpRequestError(403, "仅组织所有者或超级管理员可生成 org_owner 邀请");
		}
		const { rawToken, invite } = store.createOrgInvite({
			orgId,
			orgRole,
			createdByUserId: actor.user?.id ?? actor.collaborator.id,
			maxUses: typeof body.maxUses === "number" ? body.maxUses : 20,
			expiresInHours: typeof body.expiresInHours === "number" ? body.expiresInHours : 168,
		});
		auditActorAction(ctx, req, actor, {
			action: "org.create_invite",
			targetType: "org_invite",
			targetId: invite.id,
			orgId,
			detail: { orgRole, maxUses: invite.maxUses },
		});
		return c.json({ invite, rawToken }, 201);
	});

	app.post("/api/organizations/:orgId/invites/:inviteId/revoke", (c) => {
		const ctx = c.var.routeCtx;
		const { store } = ctx;
		const actor = c.var.actor;
		const req = c.var.nodeReq!;
		const res = c.var.nodeRes!;
		const orgId = c.req.param("orgId");
		const inviteId = c.req.param("inviteId");
		if (!requireOrgAdmin(res, store, actor, orgId)) return c.body(null);
		const revoked = store.revokeOrgInvite(orgId, inviteId);
		if (!revoked) {
			throw new HttpRequestError(404, "邀请链接不存在或已失效");
		}
		auditActorAction(ctx, req, actor, {
			action: "org.revoke_invite",
			targetType: "org_invite",
			targetId: inviteId,
			orgId,
		});
		return c.json({ ok: true, inviteId });
	});
}
