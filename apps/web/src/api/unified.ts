import type {
	AgentProfileDto,
	AgentProfileScope,
	BackgroundCommandDto,
	ChatDto,
	ModelSelection,
	OrgAgentProfileOverrideDto,
	PaExtensionSummary,
	ProjectDto,
	ProjectMemberDto,
	ProjectMemberRole,
	SpecDocumentDto,
	SpecGraphResponseDto,
	TaskRunDto,
} from "@pa/contracts";
import type { PendingDialogDto } from "@pa/contracts/matter";
import type { PiNativeSkillDto } from "@pa/contracts/skill-trust";
import { requestJson } from "./client.ts";

export type { PendingDialogDto };

export interface ComposerImageAttachment {
	id: string;
	name: string;
	mimeType: string;
	previewUrl: string;
	data: string;
	sizeBytes: number;
}

export interface ComposerFileAttachment {
	id: string;
	kind: "file" | "pasted_text";
	name: string;
	mimeType: string;
	content: string;
	sizeBytes: number;
	lineCount: number;
	charCount: number;
	previewText: string;
}

export interface UploadImagePayload {
	data: string;
	mimeType: string;
	name?: string;
}

export interface UploadFilePayload {
	kind: "file" | "pasted_text";
	name: string;
	mimeType: string;
	content: string;
}

export function respondToDialog(
	dialogId: string,
	payload: { confirmed?: boolean; value?: string; cancelled?: boolean; followUpInput?: string },
): Promise<{ ok: boolean }> {
	return requestJson<{ ok: boolean }>(`/api/dialogs/${encodeURIComponent(dialogId)}/respond`, {
		method: "POST",
		body: JSON.stringify(payload),
	});
}

export interface PiNativeCommandDto {
	name: string;
	description: string;
	source: string;
	scope: string;
	origin: string;
	filePath: string | null;
}

export interface UnifiedTaskRunDto extends TaskRunDto {
	outputText: string;
}

export interface UnifiedBoardMemberDto {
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

export interface UnifiedBoardPostDto {
	id: string;
	projectId: string;
	postNo: number;
	authorName: string;
	mentions: string[];
	message: string;
	createdAt: string;
}

export interface UnifiedProjectBoardPayload {
	project: ProjectDto;
	members: ProjectMemberDto[];
	pendingDialogs?: PendingDialogDto[];
	boardMembers: UnifiedBoardMemberDto[];
	posts: UnifiedBoardPostDto[];
}

export interface AgentProfileWithOverrideDto extends AgentProfileDto {
	orgOverride?: OrgAgentProfileOverrideDto | null;
}

export interface CustomizationsPayload {
	extensions: PaExtensionSummary[];
	skills: PiNativeSkillDto[];
	agents: AgentProfileWithOverrideDto[];
	mcpServers: Array<{ name: string; status: string }>;
}

export function fetchProjectSpecs(projectId: string, workspaceId?: string | null): Promise<SpecGraphResponseDto> {
	const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
	return requestJson<SpecGraphResponseDto>(`/api/projects/${encodeURIComponent(projectId)}/specs${qs}`);
}

export function fetchProjectSpecDocument(
	projectId: string,
	specId: string,
	workspaceId?: string | null,
): Promise<{ spec: SpecDocumentDto }> {
	const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
	return requestJson<{ spec: SpecDocumentDto }>(
		`/api/projects/${encodeURIComponent(projectId)}/specs/${encodeURIComponent(specId)}${qs}`,
	);
}

export function fetchWorkspaceSpecs(workspaceId: string): Promise<SpecGraphResponseDto> {
	return requestJson<SpecGraphResponseDto>(`/api/workspaces/${encodeURIComponent(workspaceId)}/specs`);
}

export function fetchWorkspaceSpecDocument(workspaceId: string, specId: string): Promise<{ spec: SpecDocumentDto }> {
	return requestJson<{ spec: SpecDocumentDto }>(
		`/api/workspaces/${encodeURIComponent(workspaceId)}/specs/${encodeURIComponent(specId)}`,
	);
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
	groupName?: string | null;
	workspaceIds?: string[];
	orgId?: string | null;
}): Promise<{ project: ProjectDto; mainChat: ChatDto }> {
	return requestJson<{ project: ProjectDto; mainChat: ChatDto }>("/api/projects", {
		method: "POST",
		body: JSON.stringify(input),
	});
}

export function updateProject(
	projectId: string,
	patch: {
		name?: string;
		summary?: string;
		groupName?: string | null;
		workspaceIds?: string[];
		status?: ProjectDto["status"];
	},
): Promise<{ project: ProjectDto }> {
	return requestJson<{ project: ProjectDto }>(`/api/projects/${encodeURIComponent(projectId)}`, {
		method: "PATCH",
		body: JSON.stringify(patch),
	});
}

export function updateChat(
	chatId: string,
	patch: {
		title?: string;
		status?: ChatDto["status"];
		modelSelection?: ModelSelection | null;
	},
): Promise<{ chat: ChatDto }> {
	return requestJson<{ chat: ChatDto }>(`/api/chats/${encodeURIComponent(chatId)}`, {
		method: "PATCH",
		body: JSON.stringify(patch),
	});
}

export function fetchProjectDetail(projectId: string): Promise<{
	project: ProjectDto;
	members: ProjectMemberDto[];
	chats: ChatDto[];
	myRole?: ProjectMemberRole;
	canExecute?: boolean;
}> {
	return requestJson<{
		project: ProjectDto;
		members: ProjectMemberDto[];
		chats: ChatDto[];
		myRole?: ProjectMemberRole;
		canExecute?: boolean;
	}>(`/api/projects/${encodeURIComponent(projectId)}`);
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
	modelSelection?: ModelSelection | null;
}): Promise<{ chat: ChatDto }> {
	return requestJson<{ chat: ChatDto }>("/api/chats", {
		method: "POST",
		body: JSON.stringify(input),
	});
}

export function sendUnifiedChatMessage(
	chatId: string,
	input: {
		prompt: string;
		images?: UploadImagePayload[];
		files?: UploadFilePayload[];
		workspaceId?: string | null;
		confirmFallbackToMain?: boolean;
	},
): Promise<{
	chatId: string;
	projectId: string | null;
	accepted: true;
	delivery?: "started" | "steered" | "direct" | "fallback_direct";
	notice?: string;
}> {
	return requestJson<{
		chatId: string;
		projectId: string | null;
		accepted: true;
		delivery?: "started" | "steered" | "direct" | "fallback_direct";
		notice?: string;
	}>(`/api/chats/${encodeURIComponent(chatId)}/messages`, {
		method: "POST",
		body: JSON.stringify(input),
	});
}

export function abortUnifiedChat(chatId: string): Promise<{ ok: true; aborted: boolean }> {
	return requestJson<{ ok: true; aborted: boolean }>(`/api/chats/${encodeURIComponent(chatId)}/abort`, {
		method: "POST",
	});
}

export function fetchProjectBoard(projectId: string): Promise<UnifiedProjectBoardPayload> {
	return requestJson<UnifiedProjectBoardPayload>(`/api/projects/${encodeURIComponent(projectId)}/board`);
}

export function fetchProjectRuns(projectId: string): Promise<{ runs: UnifiedTaskRunDto[] }> {
	return requestJson<{ runs: UnifiedTaskRunDto[] }>(`/api/projects/${encodeURIComponent(projectId)}/runs`);
}

export function resumeInterruptedProjectRun(
	projectId: string,
	runId: string,
	note?: string,
): Promise<{
	chatId: string;
	projectId: string | null;
	accepted: true;
	resumedFromRunId: string;
	delivery?: "started" | "steered" | "direct" | "fallback_direct";
	notice?: string;
}> {
	return requestJson(`/api/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/resume`, {
		method: "POST",
		body: JSON.stringify(note ? { note } : {}),
	});
}

export function fetchProjectBackgroundCommands(projectId: string): Promise<{ commands: BackgroundCommandDto[] }> {
	return requestJson<{ commands: BackgroundCommandDto[] }>(
		`/api/projects/${encodeURIComponent(projectId)}/background-commands`,
	);
}

export function fetchProjectBackgroundCommandOutput(
	projectId: string,
	cmdId: string,
	tailBytes?: number,
): Promise<{ command: BackgroundCommandDto; output: string }> {
	const qs = tailBytes ? `?tailBytes=${encodeURIComponent(String(tailBytes))}` : "";
	return requestJson<{ command: BackgroundCommandDto; output: string }>(
		`/api/projects/${encodeURIComponent(projectId)}/background-commands/${encodeURIComponent(cmdId)}/output${qs}`,
	);
}

export function stopProjectBackgroundCommand(
	projectId: string,
	cmdId: string,
): Promise<{ command: BackgroundCommandDto }> {
	return requestJson<{ command: BackgroundCommandDto }>(
		`/api/projects/${encodeURIComponent(projectId)}/background-commands/${encodeURIComponent(cmdId)}/stop`,
		{ method: "POST" },
	);
}

export function fetchChatRuns(chatId: string): Promise<{
	chat: ChatDto;
	runs: UnifiedTaskRunDto[];
	running: boolean;
	pendingDialogs?: PendingDialogDto[];
}> {
	return requestJson<{
		chat: ChatDto;
		runs: UnifiedTaskRunDto[];
		running: boolean;
		pendingDialogs?: PendingDialogDto[];
	}>(`/api/chats/${encodeURIComponent(chatId)}/runs`);
}

export function fetchPiCommands(
	refresh = false,
	workspaceId?: string | null,
): Promise<{ commands: PiNativeCommandDto[] }> {
	const params = new URLSearchParams();
	if (refresh) params.set("refresh", "1");
	if (workspaceId) params.set("workspaceId", workspaceId);
	const qs = params.size ? `?${params}` : "";
	return requestJson<{ commands: PiNativeCommandDto[] }>(`/api/pi/commands${qs}`);
}
