/** Shared pure helpers for the model pool: exact matching, picker projection and host spawn rules (P-0919). */

import type { ModelSelection, SelectableModel } from "./model-selection.ts";
import type { BoardModelPoolEntry, BoardModelPoolSettings } from "./organization.ts";
import type { ThinkingLevel } from "./thinking-levels.ts";

/** Exact match on provider, model and thinking level; a missing level only matches a missing level. */
export function isSameBoardModelEntry(left: BoardModelPoolEntry, right: BoardModelPoolEntry): boolean {
	return left.provider === right.provider && left.model === right.model && left.thinkingLevel === right.thinkingLevel;
}

/** Deterministic dedupe: the first occurrence of an exact selection wins, order is preserved. */
export function dedupeBoardModelEntries(entries: readonly BoardModelPoolEntry[]): BoardModelPoolEntry[] {
	const result: BoardModelPoolEntry[] = [];
	for (const entry of entries) {
		if (result.some((existing) => isSameBoardModelEntry(existing, entry))) continue;
		result.push(entry);
	}
	return result;
}

export function findBoardModelEntry(
	pool: BoardModelPoolSettings,
	selection: Pick<ModelSelection, "provider" | "model" | "thinkingLevel">,
): BoardModelPoolEntry | null {
	const candidate: BoardModelPoolEntry = {
		provider: selection.provider,
		model: selection.model,
		...(selection.thinkingLevel === undefined ? {} : { thinkingLevel: selection.thinkingLevel }),
	};
	return pool.models.find((entry) => isSameBoardModelEntry(entry, candidate)) ?? null;
}

export function formatBoardModelEntry(entry: BoardModelPoolEntry): string {
	return `${entry.provider} / ${entry.model}${entry.thinkingLevel ? ` · ${entry.thinkingLevel}` : " · 思考等级未指定"}`;
}

/** Bounded summary of the allowed choices, used in rejection messages. */
export function describeBoardModelPool(pool: BoardModelPoolSettings, limit = 8): string {
	if (pool.models.length === 0) return "常用模型池为空，请先由管理员在平台设置中添加模型";
	const shown = pool.models.slice(0, limit).map((entry) => formatBoardModelEntry(entry));
	const hidden = pool.models.length - shown.length;
	return hidden > 0 ? `${shown.join("；")}；另有 ${hidden} 个可选组合` : shown.join("；");
}

/** A picker option, narrowed to exact pool entries when a non-empty pool governs the choices. */
export interface ModelPickerChoice extends SelectableModel {
	/**
	 * Only set when a pool governs the choices: whether an explicit thinking level may be left unset.
	 * A pool entry without a level allows it; a pool that only lists explicit levels does not.
	 */
	allowsUnspecifiedLevel?: boolean;
}

export interface ModelPickerChoices {
	models: ModelPickerChoice[];
	/** True when a non-empty pool narrowed the catalogue; false means "the full Pi catalogue". */
	filterActive: boolean;
}

/**
 * Picker choices for every model selector. An empty pool keeps the full catalogue; a non-empty pool offers
 * only its exact entries (per model, the union of its allowed levels). The projection lives here so no
 * component invents its own filter.
 */
export function projectPickerChoices(input: {
	catalog: { models: readonly SelectableModel[] };
	pool: BoardModelPoolSettings;
}): ModelPickerChoices {
	const { catalog, pool } = input;
	if (pool.models.length === 0) return { models: [...catalog.models], filterActive: false };
	const choices = new Map<string, ModelPickerChoice>();
	for (const entry of pool.models) {
		const source = catalog.models.find((item) => item.provider === entry.provider && item.model === entry.model);
		// Pool entries the current catalogue no longer offers cannot be chosen again.
		if (!source) continue;
		const key = `${entry.provider}::${entry.model}`;
		const existing = choices.get(key);
		const explicit = entry.thinkingLevel ? [entry.thinkingLevel] : [];
		if (!existing) {
			choices.set(key, {
				...source,
				thinkingLevels: explicit.filter((level) => source.thinkingLevels.includes(level)),
				...(entry.thinkingLevel ? {} : { allowsUnspecifiedLevel: true }),
			});
			continue;
		}
		for (const level of explicit) {
			if (source.thinkingLevels.includes(level) && !existing.thinkingLevels.includes(level)) {
				existing.thinkingLevels.push(level);
			}
		}
		if (!entry.thinkingLevel) existing.allowsUnspecifiedLevel = true;
	}
	return { models: [...choices.values()], filterActive: true };
}

/** True when a saved selection is not one of the pool's exact entries (shown, never newly selectable). */
export function isSelectionOutsidePool(
	pool: BoardModelPoolSettings,
	selection: Pick<ModelSelection, "provider" | "model" | "thinkingLevel"> | null | undefined,
): boolean {
	if (!selection || pool.models.length === 0) return false;
	return findBoardModelEntry(pool, selection) === null;
}

/**
 * Whether a picker may offer 「由 Pi 决定」 (no explicit thinking level). An active pool decides per choice:
 * only an entry without a level allows it. With no pool filter the full catalogue keeps the legacy freedom.
 */
export function allowsUnspecifiedThinkingLevel(
	choice: Pick<ModelPickerChoice, "allowsUnspecifiedLevel"> | undefined,
	filterActive: boolean,
): boolean {
	if (!filterActive) return true;
	return choice?.allowsUnspecifiedLevel === true;
}

/** Level a picker must preselect when a chosen model may not stay unspecified (explicit-only pool entry). */
export function defaultThinkingLevelForChoice(
	choice: Pick<ModelPickerChoice, "thinkingLevels" | "allowsUnspecifiedLevel"> | undefined,
	filterActive: boolean,
): ThinkingLevel | undefined {
	if (!choice || allowsUnspecifiedThinkingLevel(choice, filterActive)) return undefined;
	return choice.thinkingLevels[0];
}

/**
 * True when the current value leaves the level unset but the choice requires an explicit one. Pickers then
 * show a selected placeholder instead of letting the native select display its first allowed level.
 */
export function isMissingRequiredThinkingLevel(input: {
	choice: Pick<ModelPickerChoice, "allowsUnspecifiedLevel"> | undefined;
	filterActive: boolean;
	thinkingLevel: ThinkingLevel | undefined;
}): boolean {
	// No choice at all means the saved model is not even in the pool; that state has its own warning.
	if (!input.choice || input.thinkingLevel !== undefined) return false;
	return !allowsUnspecifiedThinkingLevel(input.choice, input.filterActive);
}
