/** Host-recorded independent review evidence metadata for P-1004-C Stage 3 (no extra review tool). */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { hasBuiltinWriteTools, type ModelSelection } from "@pa/contracts";
import { findBoardModelEntry, formatBoardModelEntry } from "@pa/contracts/board-model-pool";
import type { BoardModelPoolSettings } from "@pa/contracts/organization";

export type ReviewIndependenceStatus = "confirmed" | "unconfirmed";
export type ReviewFreshnessStatus = "fresh" | "stale";

export interface WorkspaceTargetDigest {
	headCommit: string | null;
	dirtyDigest: string;
}

export interface ReviewEvidenceRecord {
	id: string;
	taskRunId: string;
	projectId: string;
	reviewerInstanceName: string;
	reviewerSessionFile: string | null;
	authorRunId: string | null;
	authorInstanceName: string | null;
	independenceStatus: ReviewIndependenceStatus;
	freshnessStatus: ReviewFreshnessStatus;
	startDigest: WorkspaceTargetDigest;
	endDigest: WorkspaceTargetDigest | null;
	nonSandboxNotice: string;
	createdAt: string;
	updatedAt: string;
}

export const REVIEWER_NON_SANDBOX_NOTICE =
	"reviewer 仅禁用内置 edit/write 工具并允许 bash 跑检查，不构成 OS 级只读沙箱；普通文本汇报不自动视为已确认通过的独立验收。";

/** Evaluates whether a reviewer run is provably independent from the author run. */
export function evaluateReviewIndependence(input: {
	reviewerInstanceName: string;
	reviewerSessionFile: string | null;
	authorRun: {
		id: string;
		instanceName: string;
		piSessionFile: string | null;
	} | null;
}): ReviewIndependenceStatus {
	if (!input.authorRun) return "unconfirmed";
	if (input.authorRun.instanceName === input.reviewerInstanceName) return "unconfirmed";
	if (
		input.reviewerSessionFile &&
		input.authorRun.piSessionFile &&
		input.reviewerSessionFile === input.authorRun.piSessionFile
	) {
		return "unconfirmed";
	}
	return "confirmed";
}

/** Compares pre-review and post-review target digests to detect drift (`stale`). */
export function evaluateReviewFreshness(
	start: WorkspaceTargetDigest,
	end: WorkspaceTargetDigest,
): ReviewFreshnessStatus {
	return start.headCommit === end.headCommit && start.dirtyDigest === end.dirtyDigest ? "fresh" : "stale";
}

/** True when a profile represents a reviewer (excludes builtin edit/write tools). */
export function isReviewerInstance(profileName: string, tools: readonly string[]): boolean {
	return profileName === "reviewer" && !hasBuiltinWriteTools(tools);
}

/** Captures a lightweight git HEAD + working-tree digest for drift detection; falls back cleanly outside git repos. */
export function captureWorkspaceTargetDigest(workspaceDir?: string | null): WorkspaceTargetDigest {
	if (!workspaceDir) {
		return { headCommit: null, dirtyDigest: "no-workspace" };
	}
	try {
		const headCommit = execFileSync("git", ["rev-parse", "HEAD"], {
			cwd: workspaceDir,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		const statusOut = execFileSync("git", ["status", "--porcelain"], {
			cwd: workspaceDir,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
		const dirtyDigest = createHash("sha256").update(statusOut).digest("hex").slice(0, 16);
		return { headCommit: headCommit || null, dirtyDigest };
	} catch {
		return { headCommit: null, dirtyDigest: "non-git" };
	}
}

export type ExistingMemberModelRewakeResult =
	| { ok: true; selection: ModelSelection; fellBackToMain: boolean }
	| {
			ok: false;
			code: "ASSIGNED_MODEL_REMOVED_CONFIRM_MAIN" | "ASSIGNED_MODEL_REMOVED_RESPAWN_REQUIRED";
			message: string;
	  };

/**
 * Enforces P-1004-C §2.2 when an already-spawned board member is woken after the admin modifies the model pool:
 * - Never silently substitutes a removed model.
 * - Keeps the assigned model if the pool is empty or the model is still in the pool.
 * - If removed: only falls back to Main when `confirmFallbackToMain` is explicitly true AND Main is in the pool;
 *   otherwise fails with an explicit actionable error.
 */
export function validateExistingMemberModelForRewake(input: {
	assignedModel: ModelSelection;
	pool: Pick<BoardModelPoolSettings, "models">;
	mainModel: ModelSelection;
	confirmFallbackToMain?: boolean;
}): ExistingMemberModelRewakeResult {
	if (input.pool.models.length === 0) {
		return { ok: true, selection: input.assignedModel, fellBackToMain: false };
	}

	const poolSettings: BoardModelPoolSettings = {
		enabled: true,
		models: input.pool.models,
		builderDefault: null,
		verifierDefault: null,
	};

	if (findBoardModelEntry(poolSettings, input.assignedModel)) {
		return { ok: true, selection: input.assignedModel, fellBackToMain: false };
	}

	const mainInPool = findBoardModelEntry(poolSettings, input.mainModel) !== null;
	if (mainInPool && input.confirmFallbackToMain) {
		return { ok: true, selection: input.mainModel, fellBackToMain: true };
	}

	const removedLabel = formatBoardModelEntry(input.assignedModel);
	if (mainInPool) {
		return {
			ok: false,
			code: "ASSIGNED_MODEL_REMOVED_CONFIRM_MAIN",
			message: `已有实例原模型 ${removedLabel} 已移出模型池（禁止静默替换）；请显式确认切到池内 Main 模型或重新 invoke_subagent`,
		};
	}

	return {
		ok: false,
		code: "ASSIGNED_MODEL_REMOVED_RESPAWN_REQUIRED",
		message: `已有实例原模型 ${removedLabel} 已移出模型池且 Main 模型不在池内（禁止静默替换）；请由 Main Agent 按池内新模型重新 invoke_subagent`,
	};
}
