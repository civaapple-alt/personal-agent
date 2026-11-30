import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { describe, it } from "node:test";
import type { BoardModelPoolSettings } from "@pa/contracts/organization";
import {
	allowsUnspecifiedThinkingLevel,
	dedupeBoardModelEntries,
	defaultThinkingLevelForChoice,
	describeBoardModelPool,
	findBoardModelEntry,
	formatBoardModelEntry,
	isMissingRequiredThinkingLevel,
	isSameBoardModelEntry,
	isSelectionOutsidePool,
	projectPickerChoices,
} from "../packages/contracts/src/board-model-pool.ts";
import type { ThinkingLevel } from "../packages/contracts/src/thinking-levels.ts";
import { openPersonalAgentDatabase, PersonalAgentStore } from "../packages/server/src/index.ts";
import { resolveSpawnModelOverride } from "../packages/server/src/orchestrator/runtime/board-model-pool.ts";
import { applyWorkerModel } from "../packages/server/src/orchestrator/runtime/model-selection.ts";
import type { RpcWorkerLike } from "../packages/server/src/orchestrator/types.ts";

const builderEntry = { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" as const };
const verifierEntry = { provider: "openai", model: "gpt-5", thinkingLevel: "low" as const };

function pool(overrides: Partial<BoardModelPoolSettings> = {}): BoardModelPoolSettings {
	return {
		enabled: true,
		models: [builderEntry, verifierEntry],
		builderDefault: builderEntry,
		verifierDefault: verifierEntry,
		...overrides,
	};
}

test("board model pool defaults to disabled and empty without a settings migration", () => {
	const root = mkdtempSync(join(tmpdir(), "pa-pool-"));
	try {
		const db = openPersonalAgentDatabase(join(root, "data.db"));
		try {
			const store = new PersonalAgentStore(db);
			assert.deepEqual(store.getPlatformSettings().boardModelPool, {
				enabled: false,
				models: [],
				builderDefault: null,
				verifierDefault: null,
			});
		} finally {
			db.close();
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("board model pool round-trips through platform settings and survives malformed stored JSON", () => {
	const root = mkdtempSync(join(tmpdir(), "pa-pool-"));
	try {
		const db = openPersonalAgentDatabase(join(root, "data.db"));
		try {
			const store = new PersonalAgentStore(db);
			store.updatePlatformSettings({ boardModelPool: pool() }, root);
			const saved = store.getPlatformSettings(root).boardModelPool;
			assert.equal(saved.enabled, true);
			assert.deepEqual(saved.models, [builderEntry, verifierEntry]);
			assert.deepEqual(saved.builderDefault, builderEntry);
			assert.deepEqual(saved.verifierDefault, verifierEntry);

			// Duplicate exact selections are deduplicated deterministically on write.
			store.updatePlatformSettings(
				{ boardModelPool: { ...pool(), models: [builderEntry, builderEntry, verifierEntry] } },
				root,
			);
			assert.deepEqual(store.getPlatformSettings(root).boardModelPool.models, [builderEntry, verifierEntry]);

			// Malformed stored entries are dropped instead of guessed.
			db.prepare("UPDATE platform_settings SET value_json = ? WHERE key = 'platform_settings'").run(
				JSON.stringify({
					boardModelPool: {
						enabled: "yes",
						models: [
							{ provider: "anthropic", model: "claude-sonnet", thinkingLevel: "nonsense" },
							{ model: "x" },
						],
						builderDefault: { provider: "", model: "never" },
					},
				}),
			);
			const repaired = store.getPlatformSettings(root).boardModelPool;
			assert.equal(repaired.enabled, false);
			assert.deepEqual(repaired.models, [{ provider: "anthropic", model: "claude-sonnet" }]);
			assert.equal(repaired.builderDefault, null);
		} finally {
			db.close();
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("exact selection matching treats a missing thinking level as its own entry", () => {
	const withLevel = { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" as const };
	const withoutLevel = { provider: "anthropic", model: "claude-sonnet" };
	assert.equal(isSameBoardModelEntry(withLevel, withoutLevel), false);
	assert.deepEqual(
		dedupeBoardModelEntries([withLevel, withoutLevel, { ...withLevel }]).map((entry) => entry.thinkingLevel ?? null),
		["high", null],
	);
	const settings = pool({ models: [withLevel, withoutLevel] });
	assert.deepEqual(findBoardModelEntry(settings, withLevel), withLevel);
	assert.deepEqual(findBoardModelEntry(settings, withoutLevel), withoutLevel);
	assert.equal(
		findBoardModelEntry(settings, { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "low" }),
		null,
	);
	assert.equal(formatBoardModelEntry(withoutLevel), "anthropic / claude-sonnet · 思考等级未指定");
	assert.match(describeBoardModelPool(settings), /anthropic \/ claude-sonnet · high/);
});

test("an empty pool keeps the exact legacy spawn behaviour", () => {
	const empty = pool({ enabled: false, models: [], builderDefault: null, verifierDefault: null });
	assert.deepEqual(resolveSpawnModelOverride({ pool: empty, role: "builder", requested: null, existing: null }), {
		ok: true,
		resolution: { modelOverride: null },
	});
	const requested = { provider: "any", model: "outside" };
	assert.deepEqual(resolveSpawnModelOverride({ pool: empty, role: "builder", requested, existing: null }), {
		ok: true,
		resolution: { modelOverride: requested },
	});
	const existing = { provider: "existing", model: "kept" };
	assert.deepEqual(resolveSpawnModelOverride({ pool: empty, role: "verifier", requested: null, existing }), {
		ok: true,
		resolution: { modelOverride: existing },
	});
	// The auto-configuration checkbox is irrelevant while the pool is empty.
	assert.deepEqual(
		resolveSpawnModelOverride({
			pool: { ...empty, enabled: true },
			role: "builder",
			requested: null,
			existing: null,
		}),
		{ ok: true, resolution: { modelOverride: null } },
	);
});

test("a non-empty pool rejects explicit out-of-pool spawns even with auto-configuration disabled", () => {
	const disabled = pool({ enabled: false });
	assert.deepEqual(
		resolveSpawnModelOverride({ pool: disabled, role: "builder", requested: builderEntry, existing: null }),
		{ ok: true, resolution: { modelOverride: builderEntry } },
	);
	for (const requested of [
		{ provider: "anthropic", model: "claude-sonnet", thinkingLevel: "low" as const },
		{ provider: "other", model: "model" },
	]) {
		const decision = resolveSpawnModelOverride({ pool: disabled, role: "builder", requested, existing: null });
		assert.equal(decision.ok, false, JSON.stringify(requested));
		if (!decision.ok) assert.match(decision.error, /组合不在常用模型池内/);
	}
});

test("a non-empty pool with auto-configuration disabled keeps the legacy inheritance", () => {
	// enabled=false: no auto assignment, so an omitted model stays "inherit" rather than taking a default.
	assert.deepEqual(
		resolveSpawnModelOverride({ pool: pool({ enabled: false }), role: "builder", requested: null, existing: null }),
		{ ok: true, resolution: { modelOverride: null } },
	);
	assert.deepEqual(
		resolveSpawnModelOverride({ pool: pool({ enabled: false }), role: "verifier", requested: null, existing: null }),
		{ ok: true, resolution: { modelOverride: null } },
	);
});

test("enabled auto-configuration assigns the role default when the coordinator omits a model", () => {
	assert.deepEqual(resolveSpawnModelOverride({ pool: pool(), role: "builder", requested: null, existing: null }), {
		ok: true,
		resolution: { modelOverride: builderEntry },
	});
	assert.deepEqual(resolveSpawnModelOverride({ pool: pool(), role: "verifier", requested: null, existing: null }), {
		ok: true,
		resolution: { modelOverride: verifierEntry },
	});
});

test("enabled auto-configuration rejects spawns without a role default", () => {
	const decision = resolveSpawnModelOverride({
		pool: pool({ builderDefault: null }),
		role: "builder",
		requested: null,
		existing: null,
	});
	assert.equal(decision.ok, false);
	if (!decision.ok) assert.match(decision.error, /未配置 Builder 默认模型/);
});

test("enabled auto-configuration accepts an exact in-pool override and rejects anything outside the pool", () => {
	assert.deepEqual(
		resolveSpawnModelOverride({ pool: pool(), role: "builder", requested: verifierEntry, existing: null }),
		{ ok: true, resolution: { modelOverride: verifierEntry } },
	);
	for (const requested of [
		{ provider: "anthropic", model: "claude-sonnet", thinkingLevel: "low" as const },
		{ provider: "anthropic", model: "claude-sonnet" },
		{ provider: "other", model: "model" },
	]) {
		const decision = resolveSpawnModelOverride({ pool: pool(), role: "builder", requested, existing: null });
		assert.equal(decision.ok, false, JSON.stringify(requested));
		if (!decision.ok) assert.match(decision.error, /组合不在常用模型池内/);
	}
});

test("an existing member keeps its persisted override across global edits", () => {
	const existing = { provider: "retired-provider", model: "old-model", thinkingLevel: "medium" as const };
	for (const enabled of [true, false]) {
		assert.deepEqual(
			resolveSpawnModelOverride({ pool: pool({ enabled }), role: "builder", requested: null, existing }),
			{ ok: true, resolution: { modelOverride: existing } },
		);
	}
	// An explicit request still wins, and it must be in the pool.
	assert.deepEqual(resolveSpawnModelOverride({ pool: pool(), role: "builder", requested: builderEntry, existing }), {
		ok: true,
		resolution: { modelOverride: builderEntry },
	});
});

test("executing an unavailable assigned model fails clearly and never falls back", async () => {
	const setModelCalls: Array<{ provider: string; model: string }> = [];
	const current = { provider: "pi-default", model: "pi-model", thinkingLevel: "high" as const };
	const worker: Pick<RpcWorkerLike, "getState" | "setModel" | "getAvailableThinkingLevels" | "setThinkingLevel"> = {
		async getState() {
			// Pi keeps reporting the model it actually has, so an unavailable request never takes effect.
			return {
				sessionId: "s1",
				model: { provider: current.provider, id: current.model },
				thinkingLevel: current.thinkingLevel,
			};
		},
		async setModel(provider: string, model: string) {
			setModelCalls.push({ provider, model });
			return { provider: current.provider, id: current.model };
		},
		async getAvailableThinkingLevels() {
			return ["low", "medium", "high"];
		},
		async setThinkingLevel() {},
	};
	await assert.rejects(
		applyWorkerModel(worker as unknown as RpcWorkerLike, { provider: "removed-provider", model: "removed-model" }),
		/Pi 未采用所选模型 removed-provider\/removed-model/,
	);
	// Exactly one attempt, no substitute selection afterwards.
	assert.deepEqual(setModelCalls, [{ provider: "removed-provider", model: "removed-model" }]);
});
describe("pool picker projection", () => {
	const catalog = {
		models: [
			{ provider: "p", model: "m1", name: "M1", thinkingLevels: ["low", "high"] as ThinkingLevel[] },
			{ provider: "p", model: "m2", name: "M2", thinkingLevels: ["medium"] as ThinkingLevel[] },
		],
	};

	it("keeps the full catalogue while the pool is empty", () => {
		const choices = projectPickerChoices({
			catalog,
			pool: { enabled: true, models: [], builderDefault: null, verifierDefault: null },
		});
		assert.equal(choices.filterActive, false);
		assert.deepEqual(
			choices.models.map((model) => model.model),
			["m1", "m2"],
		);
	});

	it("offers only exact pool entries and their configured levels", () => {
		const choices = projectPickerChoices({
			catalog,
			pool: {
				enabled: false,
				models: [
					{ provider: "p", model: "m1", thinkingLevel: "high" },
					{ provider: "p", model: "m2" },
					{ provider: "gone", model: "removed", thinkingLevel: "low" },
				],
				builderDefault: null,
				verifierDefault: null,
			},
		});
		assert.equal(choices.filterActive, true);
		assert.deepEqual(
			choices.models.map((model) => [model.model, model.thinkingLevels, model.allowsUnspecifiedLevel ?? false]),
			[
				["m1", ["high"], false],
				["m2", [], true],
			],
		);
		// An unavailable pool entry is never offered as a new choice.
		assert.equal(
			choices.models.some((model) => model.model === "removed"),
			false,
		);
	});

	it("merges several entries of one model into one option", () => {
		const choices = projectPickerChoices({
			catalog,
			pool: {
				enabled: false,
				models: [
					{ provider: "p", model: "m1", thinkingLevel: "low" },
					{ provider: "p", model: "m1", thinkingLevel: "high" },
					{ provider: "p", model: "m1" },
				],
				builderDefault: null,
				verifierDefault: null,
			},
		});
		assert.equal(choices.models.length, 1);
		assert.deepEqual(choices.models[0]?.thinkingLevels, ["low", "high"]);
		assert.equal(choices.models[0]?.allowsUnspecifiedLevel, true);
	});

	it("marks saved selections outside a non-empty pool without treating them as new choices", () => {
		const pool = {
			enabled: false,
			models: [{ provider: "p", model: "m1", thinkingLevel: "high" as const }],
			builderDefault: null,
			verifierDefault: null,
		};
		assert.equal(isSelectionOutsidePool(pool, { provider: "p", model: "m1", thinkingLevel: "high" }), false);
		assert.equal(isSelectionOutsidePool(pool, { provider: "p", model: "m1", thinkingLevel: "low" }), true);
		assert.equal(isSelectionOutsidePool(pool, { provider: "p", model: "m2" }), true);
		assert.equal(isSelectionOutsidePool(pool, null), false);
		assert.equal(
			isSelectionOutsidePool({ ...pool, models: [] }, { provider: "p", model: "legacy" }),
			false,
			"an empty pool never marks anything outside",
		);
	});
});

describe("unspecified-level option decision", () => {
	const explicitOnly = {
		provider: "p",
		model: "m1",
		name: "M1",
		thinkingLevels: ["high"] as ThinkingLevel[],
		allowsUnspecifiedLevel: false,
	};
	const unspecifiedAllowed = { ...explicitOnly, allowsUnspecifiedLevel: true };

	it("offers 「由 Pi 决定」 only when the choice explicitly allows it", () => {
		// Explicit-only pool entries must not offer the option that the server would reject.
		assert.equal(allowsUnspecifiedThinkingLevel(explicitOnly, true), false);
		assert.equal(allowsUnspecifiedThinkingLevel(unspecifiedAllowed, true), true);
		assert.equal(allowsUnspecifiedThinkingLevel(undefined, true), false);
	});

	it("keeps the legacy freedom while the pool filter is inactive", () => {
		assert.equal(allowsUnspecifiedThinkingLevel(explicitOnly, false), true);
		assert.equal(allowsUnspecifiedThinkingLevel(undefined, false), true);
		assert.equal(allowsUnspecifiedThinkingLevel(unspecifiedAllowed, false), true);
	});

	it("preselects the first allowed level so a new explicit-only choice is valid before saving", () => {
		assert.equal(defaultThinkingLevelForChoice(explicitOnly, true), "high");
		assert.equal(defaultThinkingLevelForChoice(unspecifiedAllowed, true), undefined);
		assert.equal(defaultThinkingLevelForChoice(explicitOnly, false), undefined);
		assert.equal(defaultThinkingLevelForChoice(undefined, true), undefined);
	});
});

describe("legacy value that leaves a required level unset", () => {
	const explicitOnly = {
		provider: "p",
		model: "m1",
		name: "M1",
		thinkingLevels: ["high"] as ThinkingLevel[],
		allowsUnspecifiedLevel: false,
	};
	const unspecifiedAllowed = { ...explicitOnly, allowsUnspecifiedLevel: true };

	it("flags a level-less value on an explicit-only pool entry so the picker can show a placeholder", () => {
		assert.equal(
			isMissingRequiredThinkingLevel({ choice: explicitOnly, filterActive: true, thinkingLevel: undefined }),
			true,
		);
		// A level that is set is rejected by the write path instead, not shown as "missing".
		assert.equal(
			isMissingRequiredThinkingLevel({ choice: explicitOnly, filterActive: true, thinkingLevel: "low" }),
			false,
		);
	});

	it("does not flag anything while the pool filter is inactive or the entry allows an unset level", () => {
		assert.equal(
			isMissingRequiredThinkingLevel({ choice: explicitOnly, filterActive: false, thinkingLevel: undefined }),
			false,
		);
		assert.equal(
			isMissingRequiredThinkingLevel({ choice: unspecifiedAllowed, filterActive: true, thinkingLevel: undefined }),
			false,
		);
		// An unknown model (not in the pool at all) has its own outside-pool warning, not this placeholder.
		assert.equal(
			isMissingRequiredThinkingLevel({ choice: undefined, filterActive: true, thinkingLevel: undefined }),
			false,
		);
	});
});
