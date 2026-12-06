/** 0.10.0 container model DTOs and invariants: projects + chats (P-1004-A). */

import type { ModelSelection } from "./model-selection.ts";

export const PROJECT_STATUSES = ["open", "archived"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_MEMBER_ROLES = ["owner", "member", "viewer"] as const;
export type ProjectMemberRole = (typeof PROJECT_MEMBER_ROLES)[number];

export const CHAT_ROLES = ["main", "subagent"] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

export const CHAT_STATUSES = ["open", "archived"] as const;
export type ChatStatus = (typeof CHAT_STATUSES)[number];

export interface ProjectDto {
	id: string;
	name: string;
	summary: string;
	groupName?: string | null;
	status: ProjectStatus;
	orgId: string | null;
	sharedSpaceId: string | null;
	/** Ordered workspace bindings from `project_workspaces` (first drives Main chat workspace). */
	workspaceIds: string[];
	createdByUserId: string;
	createdAt: string;
	updatedAt: string;
}

export interface ProjectWorkspaceDto {
	projectId: string;
	workspaceId: string;
	addedAt: string;
}

export interface ProjectMemberDto {
	projectId: string;
	userId: string;
	role: ProjectMemberRole;
	joinedAt: string;
}

export interface ChatDto {
	id: string;
	/** Null for personal lightweight chats under Repositories; non-null for Project chats. */
	projectId: string | null;
	workspaceId: string | null;
	ownerUserId: string;
	chatRole: ChatRole;
	instanceName: string | null;
	profileId: string | null;
	title: string;
	status: ChatStatus;
	/** Session-level Main model override; null inherits platform → Pi default. Only meaningful for main chats. */
	modelSelection: ModelSelection | null;
	createdAt: string;
	updatedAt: string;
	/** Newest TaskRun `createdAt` in this chat (falls back to `updatedAt`); set by the personal chat list. */
	lastActivityAt?: string;
}

export type ChatContainerValidationResult = { ok: true } | { ok: false; message: string };

/** True when the chat is a personal lightweight chat outside any Project. */
export function isPersonalChat(chat: Pick<ChatDto, "projectId">): boolean {
	return chat.projectId === null;
}

/** True when a project member role permits triggering agent execution (viewer is read-only). */
export function canProjectMemberExecute(role: ProjectMemberRole): boolean {
	return role === "owner" || role === "member";
}

/**
 * Validates the 0.10.0 container invariant for `chats`:
 * - Personal chats (`projectId === null`) must be `chatRole === "main"` with `instanceName === null`.
 * - Project `main` chats have `instanceName === null`.
 * - Project `subagent` chats must carry a non-empty `instanceName`.
 */
export function validateChatContainerInvariant(
	input: Pick<ChatDto, "projectId" | "chatRole" | "instanceName">,
): ChatContainerValidationResult {
	if (input.projectId === null) {
		if (input.chatRole !== "main") {
			return { ok: false, message: "个人轻量对话（projectId 为空）仅允许 chatRole 为 main" };
		}
		if (input.instanceName !== null) {
			return { ok: false, message: "个人轻量对话（projectId 为空）不允许设置 instanceName" };
		}
		return { ok: true };
	}

	if (input.chatRole === "main") {
		if (input.instanceName !== null) {
			return { ok: false, message: "Project 主对话（chatRole 为 main）不允许设置 instanceName" };
		}
		return { ok: true };
	}

	if (!input.instanceName || input.instanceName.trim().length === 0) {
		return { ok: false, message: "Project 子 Agent 对话（chatRole 为 subagent）必须指定非空 instanceName" };
	}
	return { ok: true };
}
