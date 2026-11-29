/** Shared pure helpers for the Board model pool (P-0919 S3); used by storage, routes, host spawn and the UI. */

import type { ModelSelection } from "./model-selection.ts";
import type { BoardModelPoolEntry, BoardModelPoolSettings } from "./organization.ts";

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
