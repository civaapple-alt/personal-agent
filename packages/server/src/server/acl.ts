import { existsSync, realpathSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { isAbsolute, relative, resolve } from "node:path";
import type { SpaceRecord } from "../storage/repos/space-repo.ts";
import type { PersonalAgentStore } from "../storage/repositories.ts";
import type { OrgMemberRole, PlatformSettings, WorkspaceLink } from "../storage/types.ts";
import { isSuperAdminActor, type RequestActor, requireActiveActor } from "./auth.ts";
import { sendError } from "./http.ts";

export function isTokenOrgAllowed(actor: RequestActor, orgId: string | null | undefined): boolean {
	if (!actor.tokenAllowedOrgIds || actor.tokenAllowedOrgIds.length === 0) return true;
	return Boolean(orgId && actor.tokenAllowedOrgIds.includes(orgId));
}

export function isTokenWorkspaceAllowed(actor: RequestActor, workspaceId: string | null | undefined): boolean {
	if (!actor.tokenAllowedWorkspaceIds || actor.tokenAllowedWorkspaceIds.length === 0) return true;
	return Boolean(workspaceId && actor.tokenAllowedWorkspaceIds.includes(workspaceId));
}

export function isGlobalUnscopedActor(actor: RequestActor): boolean {
	return actor.authKind === "loopback";
}

export function getActorOrgRole(
	store: PersonalAgentStore,
	actor: RequestActor,
	orgId: string | null | undefined,
): OrgMemberRole | null {
	if (!isTokenOrgAllowed(actor, orgId)) return null;
	if (!orgId) {
		return isGlobalUnscopedActor(actor) ? "org_owner" : null;
	}
	if (isGlobalUnscopedActor(actor)) return "org_owner";
	if (actor.user) {
		const membership = store.getOrgMembership(orgId, actor.user.id);
		if (membership) return membership.orgRole;
		return null;
	}
	return null;
}

export function canAccessOrganization(
	store: PersonalAgentStore,
	actor: RequestActor | null,
	orgId: string | null | undefined,
): boolean {
	if (!actor) return false;
	if (actor.user && actor.user.status !== "active") return false;
	if (!isTokenOrgAllowed(actor, orgId)) return false;
	if (isGlobalUnscopedActor(actor)) return true;
	if (!orgId) return false;
	return getActorOrgRole(store, actor, orgId) !== null;
}

export function canManageOrganization(
	store: PersonalAgentStore,
	actor: RequestActor | null,
	orgId: string | null | undefined,
): boolean {
	if (!actor) return false;
	if (actor.user && actor.user.status !== "active") return false;
	if (isGlobalUnscopedActor(actor)) return true;
	if (!orgId) return false;
	const role = getActorOrgRole(store, actor, orgId);
	return role === "org_owner" || role === "org_admin";
}

export function resolveActorAccessibleOrgIds(store: PersonalAgentStore, actor: RequestActor | null): Set<string> {
	const ids = new Set<string>();
	if (!actor) return ids;
	for (const org of store.listOrganizations()) {
		if (canAccessOrganization(store, actor, org.id)) ids.add(org.id);
	}
	return ids;
}

export function isViewerInAllOrgsOrTarget(
	store: PersonalAgentStore,
	actor: RequestActor,
	orgId?: string | null,
): boolean {
	if (actor.authKind === "loopback" || isSuperAdminActor(actor)) return false;
	if (!actor.user) return false;
	if (orgId) {
		return getActorOrgRole(store, actor, orgId) === "org_viewer";
	}
	const orgs = store.listUserOrganizations(actor.user.id);
	if (orgs.length === 0) return false;
	return orgs.every((org) => org.orgRole === "org_viewer");
}

export function canAccessWorkspace(
	store: PersonalAgentStore,
	actor: RequestActor | null,
	ws: WorkspaceLink | null | undefined,
): boolean {
	if (!actor || !ws) return false;
	if (actor.user && actor.user.status !== "active") return false;
	if (!isTokenWorkspaceAllowed(actor, ws.id)) return false;
	if (isGlobalUnscopedActor(actor)) return true;
	if (!canAccessOrganization(store, actor, ws.orgId)) return false;
	if (ws.visibility !== "restricted") return true;
	if (canManageOrganization(store, actor, ws.orgId)) return true;
	if (actor.user) {
		return store.isWorkspaceMember(ws.id, actor.user.id);
	}
	return false;
}

export function canDispatchAiInOrg(
	store: PersonalAgentStore,
	actor: RequestActor | null,
	orgId: string | null | undefined,
): boolean {
	if (!actor) return false;
	if (actor.user && actor.user.status !== "active") return false;
	if (isGlobalUnscopedActor(actor)) return true;
	if (actor.user && !actor.user.canDispatchAi) return false;
	if (!orgId) return false;
	const orgRole = getActorOrgRole(store, actor, orgId);
	return orgRole === "org_owner" || orgRole === "org_admin" || orgRole === "org_member";
}

export function requireOrgAccess(
	res: ServerResponse,
	store: PersonalAgentStore,
	actor: RequestActor | null,
	orgId: string | null | undefined,
): actor is RequestActor {
	if (!requireActiveActor(res, actor)) return false;
	if (!canAccessOrganization(store, actor, orgId)) {
		sendError(res, 403, "无权访问该组织");
		return false;
	}
	return true;
}

export function requireOrgAdmin(
	res: ServerResponse,
	store: PersonalAgentStore,
	actor: RequestActor | null,
	orgId: string | null | undefined,
): actor is RequestActor {
	if (!requireActiveActor(res, actor)) return false;
	if (!canManageOrganization(store, actor, orgId)) {
		sendError(res, 403, "仅该组织所有者或管理员可执行此操作");
		return false;
	}
	return true;
}

export function requireWorkspaceReadAccess(
	res: ServerResponse,
	store: PersonalAgentStore,
	actor: RequestActor | null,
	ws: WorkspaceLink,
): actor is RequestActor {
	if (!requireActiveActor(res, actor)) return false;
	if (!canAccessWorkspace(store, actor, ws)) {
		sendError(res, 403, "无权访问该项目仓库");
		return false;
	}
	return true;
}

export function canActorAccessUpload(store: PersonalAgentStore, actor: RequestActor | null, filename: string): boolean {
	if (!actor) return false;
	if (actor.user && actor.user.status !== "active") return false;
	if (isGlobalUnscopedActor(actor)) return true;
	const record = store.getUploadRecord(filename);
	if (!record) return false;
	if (record.orgId) {
		return canAccessOrganization(store, actor, record.orgId);
	}
	if (actor.user && record.uploaderUserId === actor.user.id) return true;
	return false;
}

function isInsideDir(parentDir: string, childPath: string): boolean {
	const rel = relative(parentDir, childPath);
	return rel === "" || (!rel.startsWith("..") && rel !== ".." && !isAbsolute(rel));
}

export function validateLocalWorkspaceBindingPath(input: {
	rawPath: string;
	settings: PlatformSettings;
	actor: RequestActor;
	dataDir?: string;
}): string {
	const trimmed = input.rawPath.trim();
	if (!trimmed) {
		throw new Error("repoPath is required");
	}
	const isAdmin = isSuperAdminActor(input.actor);
	if (!isAdmin && !input.settings.allowLocalWorkspacePath) {
		throw new Error("当前管理员已关闭直接绑定服务器本地目录，请填写 Git Clone 地址");
	}
	const resolved = resolve(trimmed);
	if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
		throw new Error(`本地目录不存在或不是目录: ${trimmed}`);
	}
	const realTarget = realpathSync(resolved);
	const dataRoot = resolve(input.dataDir ?? resolve(process.cwd(), ".data"));
	if (existsSync(dataRoot)) {
		const realData = realpathSync(dataRoot);
		const workspacesRoot = resolve(input.settings.workspacesRoot);
		const insideWorkspacesRoot = existsSync(workspacesRoot) && isInsideDir(realpathSync(workspacesRoot), realTarget);
		if (isInsideDir(realData, realTarget) && !insideWorkspacesRoot) {
			throw new Error("出于安全限制，不允许将系统 .data 运行目录直接绑定为项目仓库");
		}
	}
	if (!isAdmin && input.settings.localWorkspaceAllowlist.length > 0) {
		const allowed = input.settings.localWorkspaceAllowlist.some((prefix) => {
			if (!existsSync(prefix)) return false;
			return isInsideDir(realpathSync(resolve(prefix)), realTarget);
		});
		if (!allowed) {
			throw new Error("所选本地目录不在管理员允许的服务器目录白名单内");
		}
	}
	return realTarget;
}

export function canAccessSpace(
	store: PersonalAgentStore,
	actor: RequestActor | null,
	space: SpaceRecord | null | undefined,
): boolean {
	if (!actor || !space) return false;
	if (actor.user && actor.user.status !== "active") return false;

	// User personal spaces and private custom spaces are strictly scoped to their owner (even for super_admin).
	if (space.kind === "user") {
		if (actor.user) return space.ownerUserId === actor.user.id;
		if (actor.authKind === "loopback") return space.ownerUserId === "usr_local_owner";
		return false;
	}
	if (space.kind === "custom" && space.visibility === "private") {
		const linkedProject = store.unified.getProjectBySharedSpaceId(space.id);
		if (linkedProject) {
			const actorUserId = actor.user?.id ?? actor.collaborator.id;
			if (store.unified.getProjectMemberRole(linkedProject.id, actorUserId)) return true;
		}
		if (actor.user) return space.ownerUserId === actor.user.id || space.createdBy === actor.user.id;
		if (actor.authKind === "loopback") {
			return space.ownerUserId === "usr_local_owner" || space.createdBy === "usr_local_owner";
		}
		return false;
	}

	if (space.kind === "org" && !isTokenOrgAllowed(actor, space.orgId)) return false;
	if (space.kind === "workspace") {
		const workspace = space.workspaceId ? store.getWorkspace(space.workspaceId) : null;
		if (!isTokenWorkspaceAllowed(actor, space.workspaceId)) return false;
		if (!isTokenOrgAllowed(actor, workspace?.orgId ?? space.orgId)) return false;
	}
	if (space.orgId && !isTokenOrgAllowed(actor, space.orgId)) return false;

	if (isGlobalUnscopedActor(actor) || isSuperAdminActor(actor)) return true;

	if (space.kind === "org") {
		return canAccessOrganization(store, actor, space.orgId);
	}
	if (space.kind === "workspace") {
		const workspace = space.workspaceId ? store.getWorkspace(space.workspaceId) : null;
		return canAccessWorkspace(store, actor, workspace);
	}
	return space.orgId ? canAccessOrganization(store, actor, space.orgId) : true;
}

export function canWriteSpace(
	store: PersonalAgentStore,
	actor: RequestActor | null,
	space: SpaceRecord | null | undefined,
): boolean {
	if (!actor || !space) return false;
	if (!canAccessSpace(store, actor, space)) return false;

	const linkedProject = store.unified.getProjectBySharedSpaceId(space.id);
	if (linkedProject && !isGlobalUnscopedActor(actor) && !isSuperAdminActor(actor)) {
		const actorUserId = actor.user?.id ?? actor.collaborator.id;
		const projectRole = store.unified.getProjectMemberRole(linkedProject.id, actorUserId);
		if (projectRole === "viewer") return false;
	}

	if (space.kind === "user") {
		if (actor.user) return space.ownerUserId === actor.user.id;
		if (actor.authKind === "loopback") return space.ownerUserId === "usr_local_owner";
		return false;
	}
	if (space.kind === "custom" && space.visibility === "private") {
		if (linkedProject) {
			const actorUserId = actor.user?.id ?? actor.collaborator.id;
			const projectRole = store.unified.getProjectMemberRole(linkedProject.id, actorUserId);
			if (projectRole === "owner" || projectRole === "member") return true;
			if (projectRole === "viewer") return false;
		}
		if (actor.user) return space.ownerUserId === actor.user.id || space.createdBy === actor.user.id;
		if (actor.authKind === "loopback") {
			return space.ownerUserId === "usr_local_owner" || space.createdBy === "usr_local_owner";
		}
		return false;
	}

	if (space.kind === "org" && !isTokenOrgAllowed(actor, space.orgId)) return false;
	if (space.kind === "workspace") {
		const workspace = space.workspaceId ? store.getWorkspace(space.workspaceId) : null;
		if (!isTokenWorkspaceAllowed(actor, space.workspaceId)) return false;
		if (!isTokenOrgAllowed(actor, workspace?.orgId ?? space.orgId)) return false;
	}
	if (space.orgId && !isTokenOrgAllowed(actor, space.orgId)) return false;

	if (isGlobalUnscopedActor(actor) || isSuperAdminActor(actor)) return true;

	if (space.kind === "org") {
		return getActorOrgRole(store, actor, space.orgId) !== "org_viewer";
	}
	if (space.kind === "workspace") {
		const workspace = space.workspaceId ? store.getWorkspace(space.workspaceId) : null;
		return getActorOrgRole(store, actor, workspace?.orgId ?? space.orgId) !== "org_viewer";
	}
	return space.orgId
		? getActorOrgRole(store, actor, space.orgId) !== "org_viewer"
		: !isViewerInAllOrgsOrTarget(store, actor);
}
