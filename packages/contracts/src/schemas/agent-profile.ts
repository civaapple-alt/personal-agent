import * as v from "valibot";
import { AGENT_PROFILE_SCOPES, AGENT_PROFILE_SOURCES } from "../agent-profile.ts";
import { SPAWN_WORKSPACE_MODES } from "../task-run.ts";
import { ModelSelectionSchema, nonEmptyString, StringArraySchema } from "./common.ts";

export const AgentProfileScopeSchema = v.picklist(AGENT_PROFILE_SCOPES);
export const AgentProfileSourceSchema = v.picklist(AGENT_PROFILE_SOURCES);
export const SpawnWorkspaceModeSchema = v.picklist(SPAWN_WORKSPACE_MODES);

export const AgentProfileDtoSchema = v.pipe(
	v.object({
		id: nonEmptyString("profile id is required"),
		name: nonEmptyString("profile name is required"),
		description: v.string(),
		scope: AgentProfileScopeSchema,
		orgId: v.nullable(nonEmptyString("orgId must be non-empty when present")),
		ownerUserId: v.nullable(nonEmptyString("ownerUserId must be non-empty when present")),
		tools: StringArraySchema,
		modelPin: v.nullable(ModelSelectionSchema),
		skills: StringArraySchema,
		userInvocable: v.boolean(),
		inheritProjectContext: v.boolean(),
		systemPrompt: v.string(),
		enabled: v.boolean(),
		source: AgentProfileSourceSchema,
		catalogGroup: v.optional(v.string()),
		createdAt: nonEmptyString("createdAt is required"),
		updatedAt: nonEmptyString("updatedAt is required"),
	}),
	v.check(
		(profile) =>
			((profile.scope === "builtin" || profile.scope === "global") &&
				profile.orgId === null &&
				profile.ownerUserId === null) ||
			(profile.scope === "org" && profile.orgId !== null && profile.ownerUserId === null) ||
			(profile.scope === "personal" && profile.ownerUserId !== null),
		"agent profile scope binding invariant violated",
	),
);

export const AgentProfileSummaryDtoSchema = v.object({
	name: nonEmptyString("profile name is required"),
	description: v.string(),
	tools: StringArraySchema,
	modelPinLabel: v.nullable(v.string()),
});

export const OrgAgentProfileOverrideDtoSchema = v.object({
	orgId: nonEmptyString("orgId is required"),
	profileId: nonEmptyString("profileId is required"),
	enabled: v.nullable(v.boolean()),
	modelPinOverride: v.nullable(ModelSelectionSchema),
	updatedAt: nonEmptyString("updatedAt is required"),
});

export const SpawnAgentInstanceInputSchema = v.object({
	profileName: nonEmptyString("profileName is required"),
	instanceName: nonEmptyString("instanceName is required"),
	brief: nonEmptyString("brief is required"),
	model: v.optional(ModelSelectionSchema),
	workspace: v.optional(SpawnWorkspaceModeSchema),
});
