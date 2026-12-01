import type {
	AgentProfileDto,
	AgentProfileScope,
	ChatDto,
	ModelSelection,
	OrgAgentProfileOverrideDto,
	PaExtensionSummary,
	ProjectDto,
	ProjectMemberDto,
	ProjectMemberRole,
} from "@pa/contracts";
import type { PiNativeSkillDto } from "@pa/contracts/skill-trust";
import { requestJson } from "./client.ts";

export interface AgentProfileWithOverrideDto extends AgentProfileDto {
	orgOverride?: OrgAgentProfileOverrideDto | null;
}

export interface CustomizationsPayload {
	extensions: PaExtensionSummary[];
	skills: PiNativeSkillDto[];
	agents: AgentProfileWithOverrideDto[];
	mcpServers: Array<{ name: string; status: string }>;
}

export function fetchCustomizations(orgId?: string | null): Promise<CustomizationsPayload> {
	const qs = orgId ? `?orgId=${encodeURIComponent(orgId)}` : "";
	return requestJson<CustomizationsPayload>(`/api/customizations${qs}`);
}

export function fetchAgentProfiles(orgId?: string | null): Promise<{ profiles: AgentProfileWithOverrideDto[] }> {
	const qs = orgId ? `?orgId=${encodeURIComponent(orgId)}` : "";
	return requestJson<{ profiles: AgentProfileWithOverrideDto[] }>(`/api/agent-profiles${qs}`);
}

export function createAgentProfile(input: {
	name: string;
	description?: string;
	scope: Exclude<AgentProfileScope, "builtin">;
	orgId?: string | null;
	tools?: string[];
	modelPin?: ModelSelection | null;
	skills?: string[];
	inheritProjectContext?: boolean;
	systemPrompt?: string;
}): Promise<{ profile: AgentProfileDto }> {
	return requestJson<{ profile: AgentProfileDto }>("/api/agent-profiles", {
		method: "POST",
		body: JSON.stringify(input),
	});
}

export function updateAgentProfile(
	id: string,
	patch: {
		orgId?: string | null;
		description?: string;
		tools?: string[];
		modelPin?: ModelSelection | null;
		modelPinOverride?: ModelSelection | null;
		skills?: string[];
		inheritProjectContext?: boolean;
		systemPrompt?: string;
		enabled?: boolean | null;
	},
): Promise<{ profile?: AgentProfileDto; override?: OrgAgentProfileOverrideDto }> {
	return requestJson<{ profile?: AgentProfileDto; override?: OrgAgentProfileOverrideDto }>(
		`/api/agent-profiles/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			body: JSON.stringify(patch),
		},
	);
}

export function deleteAgentProfile(id: string): Promise<{ ok: true }> {
	return requestJson<{ ok: true }>(`/api/agent-profiles/${encodeURIComponent(id)}`, {
		method: "DELETE",
	});
}

export function fetchProjects(orgId?: string | null): Promise<{ projects: ProjectDto[] }> {
	const qs = orgId ? `?orgId=${encodeURIComponent(orgId)}` : "";
	return requestJson<{ projects: ProjectDto[] }>(`/api/projects${qs}`);
}

export function createProject(input: {
	name: string;
	summary?: string;
	orgId?: string | null;
}): Promise<{ project: ProjectDto; mainChat: ChatDto }> {
	return requestJson<{ project: ProjectDto; mainChat: ChatDto }>("/api/projects", {
		method: "POST",
		body: JSON.stringify(input),
	});
}

export function fetchProjectDetail(
	projectId: string,
): Promise<{ project: ProjectDto; members: ProjectMemberDto[]; chats: ChatDto[] }> {
	return requestJson<{ project: ProjectDto; members: ProjectMemberDto[]; chats: ChatDto[] }>(
		`/api/projects/${encodeURIComponent(projectId)}`,
	);
}

export function inviteProjectMember(
	projectId: string,
	userId: string,
	role: ProjectMemberRole,
): Promise<{ member: ProjectMemberDto }> {
	return requestJson<{ member: ProjectMemberDto }>(`/api/projects/${encodeURIComponent(projectId)}/members`, {
		method: "POST",
		body: JSON.stringify({ userId, role }),
	});
}

export function fetchChats(projectId?: string | null): Promise<{ chats: ChatDto[] }> {
	const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
	return requestJson<{ chats: ChatDto[] }>(`/api/chats${qs}`);
}

export function createChat(input: {
	projectId?: string | null;
	workspaceId?: string | null;
	title?: string;
}): Promise<{ chat: ChatDto }> {
	return requestJson<{ chat: ChatDto }>("/api/chats", {
		method: "POST",
		body: JSON.stringify(input),
	});
}
