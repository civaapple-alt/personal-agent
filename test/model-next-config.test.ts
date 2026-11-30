import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MatterModelNextConfigDto, MatterModelRunDto } from "@pa/contracts/model-runs";
import type { ModelSelection } from "@pa/contracts/model-selection";
import {
	buildNextConfigurationRow,
	formatNextConfigurationLine,
	indexNextConfigurations,
	summarizeOwnerModelRuns,
} from "../apps/web/src/utils/modelRuns.ts";
import { buildOrchestratorModelOwners } from "../packages/server/src/orchestrator/orchestrator-model-owners.ts";
import {
	applyNextModelLevels,
	resolveNextModelConfiguration,
} from "../packages/server/src/orchestrator/runtime/next-model-configuration.ts";

const platform: ModelSelection = { provider: "platform-provider", model: "platform-model", thinkingLevel: "medium" };
const orgRole: ModelSelection = { provider: "org-provider", model: "org-model", thinkingLevel: "high" };
const leadOverride: ModelSelection = { provider: "matter-provider", model: "matter-model", thinkingLevel: "low" };
const boardOverride: ModelSelection = { provider: "board-provider", model: "board-model", thinkingLevel: "high" };

describe("orchestrator model owner projection", () => {
	it("uses the caller-resolved effective member IDs for a null AI roster, then Board owners", () => {
		const owners = buildOrchestratorModelOwners({
			matter: {
				leadMemberId: "lead",
				aiMemberIds: null,
				consultMemberIds: ["consult"],
				observerMemberIds: ["observer"],
				modelSelection: leadOverride,
			},
			effectiveMemberIds: ["lead", "ai-a", "ai-b"],
			members: [
				{ id: "lead", templateId: "lead-template" },
				{ id: "ai-a", templateId: "ai-template-a" },
				{ id: "ai-b", templateId: "ai-template-b" },
			],
			boardMembers: [{ agentId: "builder-ui", sourceMemberId: "ai-a", modelOverride: boardOverride }],
		});

		assert.deepEqual(owners, [
			{
				ownerKind: "member",
				ownerId: "lead",
				memberId: "lead",
				templateId: "lead-template",
				boardOverride: null,
				matterOverride: leadOverride,
			},
			{
				ownerKind: "member",
				ownerId: "ai-a",
				memberId: "ai-a",
				templateId: "ai-template-a",
				boardOverride: null,
				matterOverride: null,
			},
			{
				ownerKind: "member",
				ownerId: "ai-b",
				memberId: "ai-b",
				templateId: "ai-template-b",
				boardOverride: null,
				matterOverride: null,
			},
			{
				ownerKind: "board",
				ownerId: "builder-ui",
				memberId: "ai-a",
				templateId: null,
				boardOverride,
				matterOverride: null,
			},
		]);
	});

	it("uses stable Set insertion order for explicit lead, AI, consult, and observer rosters", () => {
		const owners = buildOrchestratorModelOwners({
			matter: {
				leadMemberId: "lead",
				aiMemberIds: ["lead", "ai-a", "ai-a"],
				consultMemberIds: ["consult", "lead"],
				observerMemberIds: ["observer", "ai-a"],
				modelSelection: null,
			},
			effectiveMemberIds: ["should-not-be-used"],
			members: [
				{ id: "lead", templateId: "lead-template" },
				{ id: "ai-a", templateId: "ai-template" },
				{ id: "consult", templateId: "consult-template" },
				{ id: "observer", templateId: "observer-template" },
			],
			boardMembers: [{ agentId: "verifier", sourceMemberId: null, modelOverride: null }],
		});

		assert.deepEqual(
			owners.map((owner) => [owner.ownerKind, owner.ownerId, owner.templateId, owner.matterOverride]),
			[
				["member", "lead", "lead-template", null],
				["member", "ai-a", "ai-template", null],
				["member", "consult", "consult-template", null],
				["member", "observer", "observer-template", null],
				["board", "verifier", null, null],
			],
		);
	});
});

describe("next execution precedence", () => {
	it("puts the Board override above every other scope", () => {
		const resolved = resolveNextModelConfiguration({
			boardOverride,
			matterOverride: leadOverride,
			orgOverride: orgRole,
			platformDefault: platform,
		});
		assert.equal(resolved.source, "board");
		assert.deepEqual(resolved.selection, boardOverride);
	});

	it("puts the matter lead override above the organisation role and platform", () => {
		const resolved = resolveNextModelConfiguration({
			matterOverride: leadOverride,
			orgOverride: orgRole,
			platformDefault: platform,
		});
		assert.equal(resolved.source, "matter");
		assert.deepEqual(resolved.selection, leadOverride);
	});

	it("uses the organisation role for participants that have no matter override", () => {
		// The lead's matter override must never leak onto delegated/internal/observer participants.
		const resolved = resolveNextModelConfiguration({ orgOverride: orgRole, platformDefault: platform });
		assert.equal(resolved.source, "org");
		assert.deepEqual(resolved.selection, orgRole);
	});

	it("falls back to the platform default and then to Pi", () => {
		assert.deepEqual(resolveNextModelConfiguration({ platformDefault: platform }), {
			source: "platform",
			selection: platform,
		});
		assert.deepEqual(resolveNextModelConfiguration({}), { source: "pi", selection: null });
	});

	it("resolves a Board agent from its override down to its source member's organisation role", () => {
		assert.equal(resolveNextModelConfiguration({ boardOverride }).source, "board");
		const inherited = resolveNextModelConfiguration({ orgOverride: orgRole, platformDefault: platform });
		assert.equal(inherited.source, "org");
		assert.equal(resolveNextModelConfiguration({ platformDefault: platform }).source, "platform");
	});
});

describe("thinking-level fallback and template parity", () => {
	it("keeps an explicitly configured level, ignoring Pi's default and the role template", () => {
		const applied = applyNextModelLevels({
			configured: { provider: "p", model: "m", thinkingLevel: "low" },
			piDefault: { provider: "p", model: "m", thinkingLevel: "high" },
			templateThinking: "max",
		});
		assert.equal(applied.selection?.thinkingLevel, "low");
		assert.equal(applied.thinkingLevelInherited, false);
	});

	it("lets the role template fill an unspecified level, and marks it as not inherited from Pi", () => {
		const applied = applyNextModelLevels({
			configured: { provider: "p", model: "m" },
			piDefault: { provider: "p", model: "m", thinkingLevel: "high" },
			templateThinking: "max",
		});
		assert.equal(applied.selection?.thinkingLevel, "max");
		assert.equal(applied.thinkingLevelInherited, false);
	});

	it("marks the level as inherited only when it comes from Pi's default for that exact model", () => {
		const applied = applyNextModelLevels({
			configured: { provider: "p", model: "m" },
			piDefault: { provider: "p", model: "m", thinkingLevel: "high" },
		});
		assert.equal(applied.selection?.thinkingLevel, "high");
		assert.equal(applied.thinkingLevelInherited, true);
	});

	it("leaves the level unspecified when Pi's default is another model", () => {
		const applied = applyNextModelLevels({
			configured: { provider: "p", model: "m" },
			piDefault: { provider: "other", model: "m", thinkingLevel: "high" },
		});
		assert.equal(applied.selection?.thinkingLevel, undefined);
		assert.equal(applied.thinkingLevelInherited, false);
	});

	it("resolves a Pi-delegated configuration from the shared default and can still take the template level", () => {
		const fromPi = applyNextModelLevels({
			configured: null,
			piDefault: { provider: "p", model: "m", thinkingLevel: "low" },
		});
		assert.deepEqual(fromPi, {
			selection: { provider: "p", model: "m", thinkingLevel: "low" },
			thinkingLevelInherited: true,
		});
		const withTemplate = applyNextModelLevels({
			configured: null,
			piDefault: { provider: "p", model: "m", thinkingLevel: "low" },
			templateThinking: "high",
		});
		assert.equal(withTemplate.selection?.thinkingLevel, "high");
		assert.equal(withTemplate.thinkingLevelInherited, false);
		assert.deepEqual(applyNextModelLevels({ configured: null, piDefault: null }), {
			selection: null,
			thinkingLevelInherited: false,
		});
	});
});

const actualLow: MatterModelRunDto = {
	ownerId: "product-manager",
	ownerKind: "member",
	boardRole: null,
	provider: "p",
	model: "m",
	thinkingLevel: "low",
	sourceUserMessageId: "turn-1",
	runId: "turn-1",
	sessionMode: "lead",
	resumed: false,
	createdAt: "2026-11-29T09:00:00.000Z",
};

function nextConfig(overrides: Partial<MatterModelNextConfigDto> = {}): MatterModelNextConfigDto {
	return {
		ownerId: "product-manager",
		ownerKind: "member",
		source: "matter",
		provider: "p",
		model: "m",
		thinkingLevel: "low",
		thinkingLevelInherited: false,
		...overrides,
	};
}

describe("next-configuration row", () => {
	it("hides the row when the next configuration equals the latest actual run", () => {
		const summary = summarizeOwnerModelRuns({
			runs: [actualLow],
			ownerKind: "member",
			ownerId: "product-manager",
			activeTurnId: null,
		});
		assert.equal(buildNextConfigurationRow(nextConfig(), summary?.latest ?? null), null);
	});

	it("shows the row with its source when the next configuration differs", () => {
		const summary = summarizeOwnerModelRuns({
			runs: [actualLow],
			ownerKind: "member",
			ownerId: "product-manager",
			activeTurnId: null,
		});
		const row = buildNextConfigurationRow(
			nextConfig({ source: "org", provider: "p2", model: "m2", thinkingLevel: null }),
			summary?.latest ?? null,
		);
		assert.equal(row?.sourceLabel, "组织覆盖");
		assert.equal(formatNextConfigurationLine(row!), "组织覆盖 · p2 / m2 · 思考等级未指定");
		// A different explicit level is a real difference even for the same model.
		const levelChange = buildNextConfigurationRow(nextConfig({ thinkingLevel: "high" }), summary?.latest ?? null);
		assert.equal(levelChange?.thinkingLevel, "high");
		assert.equal(formatNextConfigurationLine(levelChange!), "事项覆盖 · p / m · high");
	});

	it("shows the next configuration when there is no actual evidence at all", () => {
		const row = buildNextConfigurationRow(nextConfig({ source: "platform" }), null);
		assert.equal(row?.sourceLabel, "平台默认");
		assert.equal(formatNextConfigurationLine(row!), "平台默认 · p / m · low");
		assert.equal(buildNextConfigurationRow(undefined, null), null);
	});

	it("states an inherited Pi level instead of guessing one", () => {
		const row = buildNextConfigurationRow(
			nextConfig({ source: "pi", provider: null, model: null, thinkingLevel: null }),
			null,
		);
		assert.equal(formatNextConfigurationLine(row!), "Pi 默认 · 由 Pi 当前默认模型决定 · 思考等级未指定");
		const inherited = buildNextConfigurationRow(
			nextConfig({ thinkingLevel: "high", thinkingLevelInherited: true }),
			null,
		);
		assert.equal(formatNextConfigurationLine(inherited!), "事项覆盖 · p / m · high（Pi 默认）");
	});

	it("indexes next configurations by the same owner key the run projection uses", () => {
		const index = indexNextConfigurations([
			nextConfig(),
			nextConfig({ ownerKind: "board", ownerId: "builder-ui", source: "board" }),
		]);
		assert.deepEqual([...index.keys()].sort(), ["board:builder-ui", "member:product-manager"]);
	});

	it("re-resolves the row after configuration changes without touching recorded history", () => {
		const runs = [actualLow];
		const before = buildNextConfigurationRow(
			nextConfig({ source: "matter", provider: "p", model: "m", thinkingLevel: "high" }),
			summarizeOwnerModelRuns({ runs, ownerKind: "member", ownerId: "product-manager", activeTurnId: null })
				?.latest ?? null,
		);
		const after = buildNextConfigurationRow(
			nextConfig({ source: "platform", provider: "p3", model: "m3" }),
			summarizeOwnerModelRuns({ runs, ownerKind: "member", ownerId: "product-manager", activeTurnId: null })
				?.latest ?? null,
		);
		assert.equal(before?.sourceLabel, "事项覆盖");
		assert.equal(after?.sourceLabel, "平台默认");
		// History is untouched by the configuration change.
		assert.equal(runs[0]?.provider, "p");
		assert.equal(runs[0]?.thinkingLevel, "low");
	});
});
