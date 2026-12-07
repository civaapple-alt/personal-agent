/** 0.10.0 runtime spawn input and unified TaskRun state machine (P-1004-A). */

import type { ModelSelection } from "./model-selection.ts";

export const SPAWN_WORKSPACE_MODES = ["inherit", "worktree"] as const;
export type SpawnWorkspaceMode = (typeof SPAWN_WORKSPACE_MODES)[number];

/** Parameters passed by Main Agent when spawning a named collaborator onto the board. */
export interface SpawnAgentInstanceInput {
	/** 静态 Profile 的 name（如 "scout" / "planner" / "worker" / "reviewer" 或自定义名） */
	profileName: string;
	/** 本次实例在公告板上的具名标识，用于 @mention，如 "worker-1" / "reviewer-1" */
	instanceName: string;
	/** 明确的任务指令、契约文档路径与完成标准 */
	brief: string;
	/** 可选指定模型（非空模型池时须在池内；省略时沿用 Main 模型） */
	model?: ModelSelection;
	/** 0.10.0 首批仅允许 "inherit"，预留 "worktree" 给后续独立切片 */
	workspace?: SpawnWorkspaceMode;
}

export const TASK_RUN_STATUSES = [
	"queued",
	"running",
	"waiting_human",
	"completed",
	"failed",
	"cancelled",
	"interrupted",
] as const;
export type TaskRunStatus = (typeof TASK_RUN_STATUSES)[number];

export const TERMINAL_TASK_RUN_STATUSES = ["completed", "failed", "cancelled", "interrupted"] as const;
export type TerminalTaskRunStatus = (typeof TERMINAL_TASK_RUN_STATUSES)[number];

export const NON_TERMINAL_TASK_RUN_STATUSES = ["queued", "running", "waiting_human"] as const;
export type NonTerminalTaskRunStatus = (typeof NON_TERMINAL_TASK_RUN_STATUSES)[number];

export const TASK_RUN_TRIGGER_SOURCES = ["user_main", "main_delegation", "user_direct_subagent"] as const;
export type TaskRunTriggerSource = (typeof TASK_RUN_TRIGGER_SOURCES)[number];

export const TASK_RUN_ARTIFACT_KINDS = ["space_doc", "workspace_file", "url", "review_evidence", "note"] as const;
export type TaskRunArtifactKind = (typeof TASK_RUN_ARTIFACT_KINDS)[number];

/** Structured deliverable self-reported by an agent upon TaskRun settlement (P-1010). */
export interface TaskRunArtifactDto {
	kind: TaskRunArtifactKind;
	label: string;
	path?: string | null;
	docId?: string | null;
	url?: string | null;
}

export const PROJECT_EVENT_TYPES = ["task.dispatched", "task.steered", "task.settled", "command.settled"] as const;
export type ProjectEventType = (typeof PROJECT_EVENT_TYPES)[number];

export const BACKGROUND_COMMAND_STATUSES = ["running", "completed", "failed", "stopped"] as const;
export type BackgroundCommandStatus = (typeof BACKGROUND_COMMAND_STATUSES)[number];

/** Lightweight session-scoped background command summary (P-1010 S4; in-memory bounded output, expires on restart). */
export interface BackgroundCommandDto {
	id: string;
	projectId: string | null;
	chatId: string;
	ownerInstanceName: string;
	command: string;
	cwd: string;
	status: BackgroundCommandStatus;
	exitCode: number | null;
	signal: string | null;
	outputTruncated: boolean;
	outputBytes: number;
	startedAt: string;
	endedAt: string | null;
}

/** Immutable SQLite pub-sub event record (strict star topology, never rendered as a board post feed). */
export interface ProjectEventDto {
	seq: number;
	id: string;
	projectId: string;
	eventType: ProjectEventType;
	producer: string;
	consumer: string;
	runId: string | null;
	payload: Record<string, unknown>;
	wakeupSuppressed: boolean;
	createdAt: string;
}

/** Actual execution model evidence reported by Pi `runtime_ready`. */
export interface TaskRunActualModel {
	provider: string;
	model: string;
	thinkingLevel?: string;
}

export interface TaskRunToolCard {
	toolCallId: string;
	toolName: "visualize" | "suggest_next_steps" | "web_search" | "ask_user_question";
	args: Record<string, unknown>;
	/** `outputText` length when the card was recorded; lets the transcript place it inline. */
	textOffset?: number;
}

export interface TaskRunDto {
	id: string;
	chatId: string;
	/** 个人轻量 Chat 为 null；Project 内执行指向所属 projectId */
	projectId: string | null;
	/** 主回合为 null；子成员唤醒指向发起/触发的父 TaskRun */
	parentRunId: string | null;
	/** "main" 或子代理实例名（如 "worker-1"） */
	instanceName: string;
	/** 主 Agent 为 null；子成员为对应 AgentProfile.id */
	profileId: string | null;
	tools: string[];
	initiatorUserId: string | null;
	triggerPostNo: number | null;
	/** 派工简短标题或用户追问摘要（P-1010） */
	title?: string;
	/** 用户触发回合的完整提示词，或派工回合的完整任务。`title` 只是短摘要。更早的派工记录可能省略 */
	promptText?: string;
	/** 派工时的一行角色简介。已保存 Profile 用其 description；插件角色用 frontmatter description */
	roleDescription?: string;
	/** 触发来源：user_main | main_delegation | user_direct_subagent（P-1010） */
	triggerSource?: TaskRunTriggerSource;
	/** 子代理自报的结构化成果列表（P-1010） */
	artifacts?: TaskRunArtifactDto[];
	toolCards?: TaskRunToolCard[];
	status: TaskRunStatus;
	requestedModel: ModelSelection | null;
	/** 来自 Pi runtime_ready 的实际执行证据；未启动时为 null */
	actualModel: TaskRunActualModel | null;
	piSessionFile: string | null;
	errorMessage: string | null;
	startedAt: string | null;
	endedAt: string | null;
	createdAt: string;
}

/** Allowed directed transitions of the unified TaskRun state machine (P-1004-A §2.2). */
export const TASK_RUN_TRANSITIONS: Readonly<Record<TaskRunStatus, readonly TaskRunStatus[]>> = {
	queued: ["running", "failed", "cancelled", "interrupted"],
	running: ["waiting_human", "completed", "failed", "cancelled", "interrupted"],
	waiting_human: ["running", "failed", "cancelled", "interrupted"],
	completed: [],
	failed: [],
	cancelled: [],
	interrupted: [],
};

const TERMINAL_STATUS_SET = new Set<TaskRunStatus>(TERMINAL_TASK_RUN_STATUSES);

/** True when `status` is a terminal TaskRun state that cannot transition further. */
export function isTaskRunTerminal(status: TaskRunStatus): status is TerminalTaskRunStatus {
	return TERMINAL_STATUS_SET.has(status);
}

/** True when transitioning from `from` to `to` is legal under the TaskRun state machine. */
export function canTransitionTaskRunStatus(from: TaskRunStatus, to: TaskRunStatus): boolean {
	return TASK_RUN_TRANSITIONS[from].includes(to);
}

/** Throws if transitioning from `from` to `to` violates the TaskRun state machine. */
export function assertTaskRunStatusTransition(from: TaskRunStatus, to: TaskRunStatus): void {
	if (!canTransitionTaskRunStatus(from, to)) {
		throw new Error(`非法 TaskRun 状态转换：${from} -> ${to}`);
	}
}

export interface TransitionTaskRunOptions {
	now?: string;
	errorMessage?: string | null;
	actualModel?: TaskRunActualModel | null;
	piSessionFile?: string | null;
}

/** Purely transitions a TaskRun to `to`, updating timestamps and optional metadata without mutating input. */
export function transitionTaskRun(
	run: TaskRunDto,
	to: TaskRunStatus,
	options: TransitionTaskRunOptions = {},
): TaskRunDto {
	assertTaskRunStatusTransition(run.status, to);
	const startedAt = to === "running" && run.startedAt === null ? (options.now ?? null) : run.startedAt;
	const endedAt = isTaskRunTerminal(to) && run.endedAt === null ? (options.now ?? null) : run.endedAt;
	return {
		...run,
		status: to,
		startedAt,
		endedAt,
		errorMessage: options.errorMessage !== undefined ? options.errorMessage : run.errorMessage,
		actualModel: options.actualModel !== undefined ? options.actualModel : run.actualModel,
		piSessionFile: options.piSessionFile !== undefined ? options.piSessionFile : run.piSessionFile,
	};
}

/**
 * Restart recovery rule (P-1004-A §2.2): any non-terminal TaskRun (`queued` / `running` / `waiting_human`)
 * is transitioned to `interrupted` while preserving `piSessionFile` for inspection or explicit resume.
 * Terminal runs are returned unchanged.
 */
export function recoverTaskRunOnRestart(run: TaskRunDto, now: string): TaskRunDto {
	if (isTaskRunTerminal(run.status)) return run;
	return transitionTaskRun(run, "interrupted", { now });
}
