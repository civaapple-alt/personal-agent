import type { IncomingMessage, ServerResponse } from "node:http";
import { basename } from "node:path";
import type { PiNativeSkillDto } from "@pa/contracts/skill-trust";
import type { PiNativeCommandDto } from "@pa/pi-rpc";
import type { InstalledPiWebAccess } from "../../extensions/web-access/package.ts";
import { resolveRepoGitUserIdentity } from "../../orchestrator/execution/execution-context.ts";
import type { PiCliProbeResult, ServerRuntimeConfig } from "../../orchestrator/runtime/runtime-info.ts";
import type { TeamOrchestrator } from "../../orchestrator/team-orchestrator.ts";
import type { UnifiedChatRuntime } from "../../orchestrator/unified/unified-runtime.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { WorkspaceLink } from "../../storage/types.ts";
import { canManageOrganization } from "../acl.ts";
import { extractClientIp, isSuperAdminActor, type RequestActor } from "../auth.ts";
import type { DialogBroker } from "../dialog-broker.ts";
import type { ActiveRunState, BackgroundDispatchInput } from "../dispatch-runner.ts";
import type { PreviewManager } from "../preview-manager.ts";
import type { SseBroadcastFn } from "../sse.ts";

export interface ServerRouteContext {
	store: PersonalAgentStore;
	orchestrator: TeamOrchestrator;
	previewManager: PreviewManager;
	dialogBroker: DialogBroker;
	probePiCli?: () => Promise<PiCliProbeResult>;
	readPiNativeSkills?: (options: {
		inheritLocalPiResources: boolean;
		refresh?: boolean;
	}) => Promise<PiNativeSkillDto[]>;
	readPiNativeCommands?: (options: {
		inheritLocalPiResources: boolean;
		refresh?: boolean;
	}) => Promise<PiNativeCommandDto[]>;
	unifiedRuntime?: UnifiedChatRuntime;
	installWebAccess: () => Promise<InstalledPiWebAccess>;
	getServerRuntimeConfig?: () => ServerRuntimeConfig;
	rolesDir?: string;
	skillsDir?: string;
	withRoleMutation: <T>(action: () => Promise<T>) => Promise<T>;
	uploadsDir?: string;
	memoryUploads: Map<string, { buffer: Buffer; mimeType: string }>;
	activeRuns: Map<string, ActiveRunState>;
	broadcast: SseBroadcastFn;
	revokeTokenSessions: (collaboratorId: string, reason: string) => void;
	closeAccountSession: (sessionHash: string) => void;
	runDispatchInBackground: (input: BackgroundDispatchInput, actor: RequestActor) => void;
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

export function parseObserverMemberIds(raw: unknown, store: PersonalAgentStore): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const seen = new Set<string>();
	const ids: string[] = [];
	for (const item of raw) {
		if (typeof item !== "string") continue;
		const trimmed = item.trim();
		if (!trimmed || seen.has(trimmed) || !store.getMember(trimmed)) continue;
		seen.add(trimmed);
		ids.push(trimmed);
	}
	return ids;
}

export function parseCollaboratorIds(raw: unknown, store: PersonalAgentStore): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const seen = new Set<string>();
	const ids: string[] = [];
	for (const item of raw) {
		if (typeof item !== "string") continue;
		const trimmed = item.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		if (!store.getUserById(trimmed)) continue;
		seen.add(trimmed);
		ids.push(trimmed);
	}
	return ids;
}
