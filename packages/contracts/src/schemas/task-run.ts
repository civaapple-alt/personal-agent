import * as v from "valibot";
import { TASK_RUN_STATUSES } from "../task-run.ts";
import { ModelSelectionSchema, nonEmptyString, StringArraySchema } from "./common.ts";

export const TaskRunStatusSchema = v.picklist(TASK_RUN_STATUSES);

export const TaskRunActualModelSchema = v.object({
	provider: nonEmptyString("provider is required"),
	model: nonEmptyString("model is required"),
	thinkingLevel: v.optional(v.string()),
});

export const TaskRunDtoSchema = v.object({
	id: nonEmptyString("task run id is required"),
	chatId: nonEmptyString("chatId is required"),
	projectId: v.nullable(nonEmptyString("projectId must be non-empty when present")),
	parentRunId: v.nullable(nonEmptyString("parentRunId must be non-empty when present")),
	instanceName: nonEmptyString("instanceName is required"),
	profileId: v.nullable(nonEmptyString("profileId must be non-empty when present")),
	tools: StringArraySchema,
	initiatorUserId: v.nullable(nonEmptyString("initiatorUserId must be non-empty when present")),
	triggerPostNo: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
	status: TaskRunStatusSchema,
	requestedModel: v.nullable(ModelSelectionSchema),
	actualModel: v.nullable(TaskRunActualModelSchema),
	piSessionFile: v.nullable(v.string()),
	errorMessage: v.nullable(v.string()),
	startedAt: v.nullable(v.string()),
	endedAt: v.nullable(v.string()),
	createdAt: nonEmptyString("createdAt is required"),
});
