/** 0.10.0 model pool & Main model fallback resolution contract (P-1004-A §4). */

import { describeBoardModelPool, findBoardModelEntry, formatBoardModelEntry } from "./board-model-pool.ts";
import type { ModelSelection, SelectableModel } from "./model-selection.ts";
import type { BoardModelPoolEntry, BoardModelPoolSettings } from "./organization.ts";

export type ModelPoolResolveSource = "org_lock" | "spawn_arg" | "profile_pin" | "main_fallback";

export type ModelPoolResolveErrorCode =
	| "MODEL_NOT_IN_POOL"
	| "MODEL_LOCKED_CONFLICT"
	| "MAIN_MODEL_NOT_IN_POOL"
	| "THINKING_UNSUPPORTED";

export type ModelPoolResolveResult =
	| { ok: true; selection: ModelSelection; source: ModelPoolResolveSource }
	| {
			ok: false;
			code: ModelPoolResolveErrorCode;
			message: string;
	  };

export interface OrgModelOverridePolicy {
	selection: ModelSelection;
	/** When true, admin-locked: a conflicting explicit `spawnArg` fails with `MODEL_LOCKED_CONFLICT`. */
	locked: boolean;
}

export interface ResolveModelPoolInput {
	pool: Pick<BoardModelPoolSettings, "models">;
	mainModel: ModelSelection;
	orgOverride?: OrgModelOverridePolicy | null;
	spawnArg?: ModelSelection | null;
	profilePin?: ModelSelection | null;
	/** Optional Pi catalog to verify `thinkingLevel` support (`THINKING_UNSUPPORTED`). */
	catalog?: { models: readonly SelectableModel[] } | null;
}

function normalizeSelection(selection: ModelSelection): ModelSelection {
	return selection.thinkingLevel === undefined
		? { provider: selection.provider, model: selection.model }
		: { provider: selection.provider, model: selection.model, thinkingLevel: selection.thinkingLevel };
}

function isSameSelection(left: ModelSelection, right: ModelSelection): boolean {
	return left.provider === right.provider && left.model === right.model && left.thinkingLevel === right.thinkingLevel;
}

function toPoolEntry(selection: ModelSelection): BoardModelPoolEntry {
	return normalizeSelection(selection);
}

function checkThinkingSupport(
	selection: ModelSelection,
	catalog: { models: readonly SelectableModel[] } | null | undefined,
): ModelPoolResolveResult | null {
	if (!catalog || selection.thinkingLevel === undefined) return null;
	const catalogModel = catalog.models.find(
		(item) => item.provider === selection.provider && item.model === selection.model,
	);
	if (!catalogModel) return null;
	if (!catalogModel.thinkingLevels.includes(selection.thinkingLevel)) {
		const supported = catalogModel.thinkingLevels.length > 0 ? catalogModel.thinkingLevels.join(", ") : "无";
		return {
			ok: false,
			code: "THINKING_UNSUPPORTED",
			message: `模型 ${selection.provider} / ${selection.model} 不支持思考等级 ${selection.thinkingLevel}（支持：${supported}）`,
		};
	}
	return null;
}

/**
 * Pure 0.10.0 model pool resolver:
 * 1. Admin hard lock (`orgOverride.locked === true`): rejects conflicting explicit `spawnArg` with `MODEL_LOCKED_CONFLICT`.
 * 2. Unlocked precedence: `spawnArg` -> unlocked `orgOverride` -> `profilePin` -> `mainModel` fallback.
 * 3. Empty pool (`pool.models.length === 0`): allows dispatch without whitelist blocking (Main fallback works out of the box).
 * 4. Non-empty pool: strict exact whitelist match on `(provider, model, thinkingLevel)` — never silently substitutes.
 */
export function resolveUnifiedModelPool(input: ResolveModelPoolInput): ModelPoolResolveResult {
	const mainModel = normalizeSelection(input.mainModel);
	const spawnArg = input.spawnArg ? normalizeSelection(input.spawnArg) : null;
	const profilePin = input.profilePin ? normalizeSelection(input.profilePin) : null;
	const orgOverride = input.orgOverride
		? { selection: normalizeSelection(input.orgOverride.selection), locked: input.orgOverride.locked }
		: null;

	let candidate: ModelSelection;
	let source: ModelPoolResolveSource;

	if (orgOverride?.locked) {
		if (spawnArg && !isSameSelection(spawnArg, orgOverride.selection)) {
			return {
				ok: false,
				code: "MODEL_LOCKED_CONFLICT",
				message: `组织策略已锁定模型为 ${formatBoardModelEntry(toPoolEntry(orgOverride.selection))}，与显式请求的 ${formatBoardModelEntry(toPoolEntry(spawnArg))} 冲突`,
			};
		}
		candidate = orgOverride.selection;
		source = "org_lock";
	} else if (spawnArg) {
		candidate = spawnArg;
		source = "spawn_arg";
	} else if (orgOverride) {
		candidate = orgOverride.selection;
		source = "profile_pin";
	} else if (profilePin) {
		candidate = profilePin;
		source = "profile_pin";
	} else {
		candidate = mainModel;
		source = "main_fallback";
	}

	const thinkingError = checkThinkingSupport(candidate, input.catalog);
	if (thinkingError) return thinkingError;

	if (input.pool.models.length === 0) {
		return { ok: true, selection: candidate, source };
	}

	const poolSettings: BoardModelPoolSettings = {
		enabled: true,
		models: input.pool.models,
		builderDefault: null,
		verifierDefault: null,
	};
	const matched = findBoardModelEntry(poolSettings, candidate);
	if (!matched) {
		const summary = describeBoardModelPool(poolSettings);
		if (source === "main_fallback") {
			return {
				ok: false,
				code: "MAIN_MODEL_NOT_IN_POOL",
				message: `兜底使用的 Main 模型 ${formatBoardModelEntry(toPoolEntry(candidate))} 不在当前模型池白名单中（允许：${summary}）`,
			};
		}
		return {
			ok: false,
			code: "MODEL_NOT_IN_POOL",
			message: `请求模型 ${formatBoardModelEntry(toPoolEntry(candidate))} 不在当前模型池白名单中（允许：${summary}）`,
		};
	}

	return { ok: true, selection: candidate, source };
}
