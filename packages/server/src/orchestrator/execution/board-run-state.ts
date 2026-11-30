import type { PromptRunResult } from "../../rpc/pi-rpc-worker.ts";
import type { BoardPostRecord } from "../../storage/repos/board-repo.ts";

export interface BoardWorkerFailure {
	agentId: string;
	boardRole: string;
	error: string;
}

/** Mutable coordination state shared by Board routing, worker settlement, monitoring, and outcome assembly. */
export interface BoardRunState {
	wakeQueue: string[];
	queuedSet: Set<string>;
	pendingRewake: Set<string>;
	activeWorkers: Map<string, Promise<void>>;
	activeBuilderRepoPaths: Map<string, string>;
	unresolvedTargets: Set<string>;
	acceptingExternalPosts: boolean;
	nudgeCounts: Map<string, number>;
	reworkCounts: Map<string, number>;
	pausedForHuman: boolean;
	clarificationSummary: string;
	blockedHumanTargets: Set<string>;
	coordinatorSummarized: boolean;
	needsCoordinatorSummary: boolean;
	coordinatorRetries: number;
	coordinatorFailed: boolean;
	coordinatorError: string;
	workerFailures: BoardWorkerFailure[];
	coordinatorResult: PromptRunResult | null;
	coordinatorAssistantMessages: PromptRunResult["assistantMessages"];
	lastCoordinatorText: string;
	summaryPost: BoardPostRecord | null;
	lastActivityAt: number;
	totalSteps: number;
}

export function createBoardRunState(now = Date.now()): BoardRunState {
	return {
		wakeQueue: [],
		queuedSet: new Set(),
		pendingRewake: new Set(),
		activeWorkers: new Map(),
		activeBuilderRepoPaths: new Map(),
		unresolvedTargets: new Set(),
		acceptingExternalPosts: true,
		nudgeCounts: new Map(),
		reworkCounts: new Map(),
		pausedForHuman: false,
		clarificationSummary: "",
		blockedHumanTargets: new Set(),
		coordinatorSummarized: false,
		needsCoordinatorSummary: false,
		coordinatorRetries: 0,
		coordinatorFailed: false,
		coordinatorError: "",
		workerFailures: [],
		coordinatorResult: null,
		coordinatorAssistantMessages: [],
		lastCoordinatorText: "",
		summaryPost: null,
		lastActivityAt: now,
		totalSteps: 0,
	};
}
