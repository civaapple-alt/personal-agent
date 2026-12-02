import type { ModelSelection } from "@pa/contracts";
import { findBoardModelEntry, formatBoardModelEntry } from "@pa/contracts/board-model-pool";
import type { BoardModelPoolSettings } from "@pa/contracts/organization";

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
