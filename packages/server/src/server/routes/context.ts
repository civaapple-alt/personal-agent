import { execFileSync } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename } from "node:path";
import type { ModelSelection, PiModelCatalog } from "@pa/contracts/model-selection";
import type { PiNativeSkillDto } from "@pa/contracts/skill-trust";
import type { PiNativeCommandDto } from "@pa/pi-rpc";
import type { InstalledPiWebAccess } from "../../extensions/web-access/package.ts";
import type { PiCliProbeResult, ServerRuntimeConfig } from "../../orchestrator/runtime/runtime-info.ts";
import type { UnifiedChatRuntime } from "../../orchestrator/unified/unified-runtime.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { WorkspaceLink } from "../../storage/types.ts";
import { canManageOrganization } from "../acl.ts";
import { extractClientIp, isSuperAdminActor, type RequestActor } from "../auth.ts";
import type { DialogBroker } from "../dialog-broker.ts";
import type { PreviewManager } from "../preview-manager.ts";
import type { SseBroadcastFn } from "../sse.ts";

export interface ServerRouteContext {
	store: PersonalAgentStore;
	previewManager: PreviewManager;
	dialogBroker: DialogBroker;
	probePiCli?: () => Promise<PiCliProbeResult>;
	readPiNativeSkills?: (options: {
		inheritLocalPiResources: boolean;
		refresh?: boolean;
	}) => Promise<PiNativeSkillDto[]>;
	readPiNativeCommands?: (options: {
		inheritLocalPiResources: boolean;
		cwd?: string;
		extraSkillPaths?: string[];
		approveProjectResources?: boolean;
		refresh?: boolean;
	}) => Promise<PiNativeCommandDto[]>;
	getPiModels: (selection?: ModelSelection) => Promise<PiModelCatalog>;
	defaultCwd: string;
	unifiedRuntime?: UnifiedChatRuntime;
	installWebAccess: () => Promise<InstalledPiWebAccess>;
	getServerRuntimeConfig?: () => ServerRuntimeConfig;
	skillsDir?: string;
	uploadsDir?: string;
	memoryUploads: Map<string, { buffer: Buffer; mimeType: string }>;
	broadcast: SseBroadcastFn;
	revokeTokenSessions: (collaboratorId: string, reason: string) => void;
	closeAccountSession: (sessionHash: string) => void;
	requireAuth?: boolean;
	defaultWorkspacesRoot?: string;
	dataDir?: string;
}

export interface RouteRequest {
	req: IncomingMessage;
	res: ServerResponse;
	method: string;
	pathname: string;
	actor: RequestActor | null;
}

/** Reads effective `git config user.name` and `user.email` for a repository directory (best-effort). */
export function resolveRepoGitUserIdentity(cwd?: string | null): { name: string; email: string } | null {
	if (!cwd) return null;
	try {
		const name = execFileSync("git", ["config", "user.name"], { cwd, encoding: "utf8", timeout: 1500 }).trim();
		const email = execFileSync("git", ["config", "user.email"], { cwd, encoding: "utf8", timeout: 1500 }).trim();
		if (!name && !email) return null;
		return { name, email };
	} catch {
		return null;
	}
}

export function enrichWorkspace(ws: WorkspaceLink): WorkspaceLink {
	return {
		...ws,
		repoGitUser: resolveRepoGitUserIdentity(ws.repoPath),
	};
}

export function formatWorkspaceForActor(
	store: PersonalAgentStore,
	ws: WorkspaceLink,
	actor: RequestActor,
): WorkspaceLink {
	const allowedUserIds = ws.visibility === "restricted" ? store.listWorkspaceMemberIds(ws.id) : undefined;
	if (isSuperAdminActor(actor) || canManageOrganization(store, actor, ws.orgId)) {
		return {
			...enrichWorkspace(ws),
			...(allowedUserIds ? { allowedUserIds } : {}),
		};
	}
	return {
		...ws,
		repoPath: ws.sourceType === "cloned" ? `托管仓库/${basename(ws.repoPath)}` : basename(ws.repoPath) || ws.name,
		repoGitUser: null,
		...(allowedUserIds ? { allowedUserIds } : {}),
	};
}

export function auditActorAction(
	ctx: ServerRouteContext,
	req: IncomingMessage,
	actor: RequestActor | null,
	input: {
		action: string;
		targetType?: string;
		targetId?: string;
		orgId?: string | null;
		detail?: Record<string, unknown> | null;
	},
): void {
	ctx.store.recordAuditLog({
		actorUserId: actor?.user?.id ?? null,
		actorEmail: actor?.user?.email ?? "",
		actorName: actor?.user?.displayName ?? actor?.collaborator.name ?? "system",
		action: input.action,
		targetType: input.targetType ?? "",
		targetId: input.targetId ?? "",
		orgId: input.orgId ?? null,
		detail: input.detail ?? null,
		ip: extractClientIp(req),
	});
}
