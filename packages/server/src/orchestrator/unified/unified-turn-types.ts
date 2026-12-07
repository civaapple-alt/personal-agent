/** Executor request/result contracts and turn input/output shapes shared by Unified runner and runtime. */

import type {
	AgentProfileDto,
	ModelSelection,
	ProjectEventDto,
	TaskRunActualModel,
	TaskRunArtifactDto,
	TaskRunToolCard,
} from "@pa/contracts";
import type { ImageContent } from "@pa/pi-rpc";
import type { UnifiedBoardPostRecord, UnifiedRunStore, UnifiedTaskRunRecord } from "./run-state.ts";
import type { UnifiedSpaceTools } from "./space-tools.ts";
import type {
	DefineSubagentArgs,
	InvokeSubagentArgs,
	ReportArtifactsArgs,
	SubagentInvokeResult,
	SubagentModelPolicy,
} from "./subagent-tools.ts";
import type { WorkspaceWriteQueue } from "./workspace-write-queue.ts";

export interface ActiveWorkerSteerHandle {
	runId: string;
	chatId: string;
	instanceName: string;
	steer(message: string, images?: ImageContent[]): Promise<boolean>;
}

export interface UnifiedTurnTools {
	defineSubagent(args: DefineSubagentArgs): { profile: { id: string; name: string; tools: string[] } };
	invokeSubagent(args: InvokeSubagentArgs): SubagentInvokeResult;
	reportArtifacts(args: ReportArtifactsArgs): { artifacts: TaskRunArtifactDto[] };
}

export interface UnifiedBackgroundCommandArgs {
	action: "start" | "list" | "output" | "stop";
	command?: string;
	id?: string;
	tailBytes?: number;
}

export interface UnifiedBackgroundCommandTools {
	execute(args: UnifiedBackgroundCommandArgs): Promise<unknown> | unknown;
}

export interface UnifiedTurnExecutionRequest {
	run: UnifiedTaskRunRecord;
	role: "main" | "subagent";
	instanceName: string;
	tools: string[];
	systemPrompt: string;
	prompt: string;
	images?: ImageContent[];
	settledEvents?: ProjectEventDto[];
	signal: AbortSignal;
	emitTextDelta: (delta: string) => void;
	emitToolCard?: (card: TaskRunToolCard) => void;
	subagentTools: UnifiedTurnTools;
	spaceTools?: UnifiedSpaceTools;
	backgroundCommandTools?: UnifiedBackgroundCommandTools;
	markWaitingHuman: () => void;
	registerSteerHandle?: (handle: ActiveWorkerSteerHandle) => () => void;
	/**
	 * Mount `define_subagent` / `invoke_subagent` / `report_artifacts` even when `run.projectId` is null
	 * (lightweight personal/repo-chat delegation).
	 */
	mountDelegationTools?: boolean;
}

export interface UnifiedTurnExecutionResult {
	status: "completed" | "failed" | "cancelled" | "waiting_human";
	/** Full reply shown in the transcript (all assistant segments). */
	finalText?: string;
	/** Concluding segment handed to Main as a delegated subagent's summary; falls back to `finalText`. */
	summaryText?: string;
	errorMessage?: string;
	actualModel?: TaskRunActualModel | null;
}

export type UnifiedTurnExecutor = (request: UnifiedTurnExecutionRequest) => Promise<UnifiedTurnExecutionResult>;

export interface RunUnifiedTurnInput {
	store: UnifiedRunStore;
	projectId: string;
	chatId: string;
	initiatorUserId: string;
	orgId?: string | null;
	userPrompt: string;
	images?: ImageContent[];
	mainTools?: string[];
	mainSessionFile?: string;
	/** Session-level Main model override from the chat record. */
	mainRequestedModel?: ModelSelection | null;
	executor: UnifiedTurnExecutor;
	signal?: AbortSignal;
	maxSubagentSteps?: number;
	allowReviewerProfiles?: boolean;
	allowWriteProfiles?: boolean;
	getModelPolicy?: () => SubagentModelPolicy | null;
	confirmFallbackToMain?: boolean;
	workspaceDir?: string;
	workspacePaths?: string[];
	/** Profiles read from `.pi/agents` / `.pa/agents` for this turn. Stored rows keep the name. */
	fileProfiles?: readonly AgentProfileDto[];
	writeQueue?: WorkspaceWriteQueue;
	spaceToolsFactory?: (ctx: {
		role: "main" | "subagent";
		instanceName: string;
		tools: readonly string[];
		activeRunId?: string | null;
	}) => UnifiedSpaceTools | undefined;
	registerSteerHandle?: (handle: ActiveWorkerSteerHandle) => () => void;
}

export interface RunUnifiedTurnResult {
	mainRuns: UnifiedTaskRunRecord[];
	allRuns: UnifiedTaskRunRecord[];
	boardPosts: UnifiedBoardPostRecord[];
	finalReply: string;
	usedSubagents: boolean;
	circuitBroken: boolean;
	cancelled: boolean;
	waitingHuman: boolean;
}
