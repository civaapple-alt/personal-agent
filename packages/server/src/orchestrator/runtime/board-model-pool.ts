/** Host-side Board spawn rule for the model pool (P-0919 S3); matching helpers live in @pa/contracts. */

import { describeBoardModelPool, findBoardModelEntry, formatBoardModelEntry } from "@pa/contracts/board-model-pool";
import type { BoardModelPoolEntry, BoardModelPoolSettings } from "@pa/contracts/organization";

export type BoardSpawningRole = "builder" | "verifier";

/** Role defaults exist for spawned roles only; the coordinator's own model is never managed by this pool. */
export function boardRoleDefault(pool: BoardModelPoolSettings, role: BoardSpawningRole): BoardModelPoolEntry | null {
	return role === "builder" ? pool.builderDefault : pool.verifierDefault;
}

export interface SpawnModelResolution {
	/** Value to persist on the Board member; `null` means "inherit the usual configuration". */
	modelOverride: BoardModelPoolEntry | null;
}

export type SpawnModelDecision = { ok: true; resolution: SpawnModelResolution } | { ok: false; error: string };

/**
 * Host-side spawn rule. The checkbox (`enabled`) only controls auto assignment; a non-empty pool always
 * restricts explicit choices, and an existing member keeps whatever it already had.
 */
export function resolveSpawnModelOverride(input: {
	pool: BoardModelPoolSettings;
	role: BoardSpawningRole;
	requested: BoardModelPoolEntry | null;
	existing: BoardModelPoolEntry | null;
}): SpawnModelDecision {
	const { pool, role, requested, existing } = input;
	// Empty pool: exact legacy behaviour, no restrictions at all.
	if (pool.models.length === 0) {
		return { ok: true, resolution: { modelOverride: requested ?? existing ?? null } };
	}
	if (requested) {
		if (!findBoardModelEntry(pool, requested)) {
			return {
				ok: false,
				error: `所选供应商 / 模型 / 思考等级组合不在常用模型池内：${formatBoardModelEntry(requested)}。可用范围：${describeBoardModelPool(pool)}`,
			};
		}
		return { ok: true, resolution: { modelOverride: requested } };
	}
	// An already spawned member keeps its persisted override, even one that left the pool later.
	if (existing) return { ok: true, resolution: { modelOverride: existing } };
	// Auto assignment really is the checkbox's job.
	if (!pool.enabled) return { ok: true, resolution: { modelOverride: null } };
	const fallback = boardRoleDefault(pool, role);
	if (!fallback) {
		return {
			ok: false,
			error: `Board 自动配模已启用，但未配置 ${role === "builder" ? "Builder" : "Verifier"} 默认模型；请管理员在平台设置中补齐后再派发该角色`,
		};
	}
	return { ok: true, resolution: { modelOverride: fallback } };
}
