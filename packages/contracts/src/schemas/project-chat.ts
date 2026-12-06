import * as v from "valibot";
import { CHAT_ROLES, CHAT_STATUSES, PROJECT_MEMBER_ROLES, PROJECT_STATUSES } from "../project-chat.ts";
import { ModelSelectionSchema, nonEmptyString, TrimmedStringSchema } from "./common.ts";

export const ProjectStatusSchema = v.picklist(PROJECT_STATUSES);
export const ProjectMemberRoleSchema = v.picklist(PROJECT_MEMBER_ROLES);
export const ChatRoleSchema = v.picklist(CHAT_ROLES);
export const ChatStatusSchema = v.picklist(CHAT_STATUSES);

export const ProjectDtoSchema = v.object({
	id: nonEmptyString("project id is required"),
	name: nonEmptyString("project name is required"),
	summary: v.string(),
	groupName: v.optional(v.nullable(v.string()), null),
	status: ProjectStatusSchema,
	orgId: v.nullable(nonEmptyString("orgId must be non-empty when present")),
	sharedSpaceId: v.nullable(nonEmptyString("sharedSpaceId must be non-empty when present")),
	workspaceIds: v.array(nonEmptyString("workspace id is required")),
	createdByUserId: nonEmptyString("createdByUserId is required"),
	createdAt: nonEmptyString("createdAt is required"),
	updatedAt: nonEmptyString("updatedAt is required"),
});

export const UpdateProjectSchema = v.object({
	name: v.optional(nonEmptyString("project name cannot be empty")),
	summary: v.optional(v.string()),
	groupName: v.optional(v.nullable(v.string())),
	workspaceIds: v.optional(v.array(nonEmptyString("workspace id is required"))),
	status: v.optional(ProjectStatusSchema),
});

export const UpdateChatSchema = v.object({
	title: v.optional(v.string()),
	status: v.optional(ChatStatusSchema),
	modelSelection: v.optional(v.nullable(ModelSelectionSchema)),
});

export const ProjectWorkspaceDtoSchema = v.object({
	projectId: nonEmptyString("projectId is required"),
	workspaceId: nonEmptyString("workspaceId is required"),
	addedAt: nonEmptyString("addedAt is required"),
});

export const ProjectMemberDtoSchema = v.object({
	projectId: nonEmptyString("projectId is required"),
	userId: nonEmptyString("userId is required"),
	role: ProjectMemberRoleSchema,
	joinedAt: nonEmptyString("joinedAt is required"),
});

export const ChatDtoSchema = v.pipe(
	v.object({
		id: nonEmptyString("chat id is required"),
		projectId: v.nullable(nonEmptyString("projectId must be non-empty when present")),
		workspaceId: v.nullable(nonEmptyString("workspaceId must be non-empty when present")),
		ownerUserId: nonEmptyString("ownerUserId is required"),
		chatRole: ChatRoleSchema,
		instanceName: v.nullable(nonEmptyString("instanceName must be non-empty when present")),
		profileId: v.nullable(nonEmptyString("profileId must be non-empty when present")),
		title: TrimmedStringSchema,
		status: ChatStatusSchema,
		modelSelection: v.nullable(ModelSelectionSchema),
		createdAt: nonEmptyString("createdAt is required"),
		updatedAt: nonEmptyString("updatedAt is required"),
		lastActivityAt: v.optional(nonEmptyString("lastActivityAt must be non-empty when present")),
	}),
	v.check(
		(chat) =>
			(chat.projectId === null && chat.chatRole === "main" && chat.instanceName === null) ||
			(chat.projectId !== null &&
				((chat.chatRole === "main" && chat.instanceName === null) ||
					(chat.chatRole === "subagent" && chat.instanceName !== null))),
		"chat container invariant violated: personal chats must be main with null instanceName; project subagent chats require instanceName",
	),
);
