import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MatterModelRunDto } from "@pa/contracts/model-runs";
import {
	buildTurnLabelResolver,
	formatModelLine,
	groupModelRunsByOwner,
	MODEL_HISTORY_LIMIT,
	shouldRefreshModelRunsForEvent,
	summarizeOwnerModelRuns,
} from "../apps/web/src/utils/modelRuns.ts";
import { projectModelRun, projectModelRuns } from "../packages/server/src/orchestrator/runtime/model-runs.ts";
import type { MatterEventRecord } from "../packages/server/src/storage/repos/board-types.ts";

function event(overrides: {
	id: string;
	agentId?: string | null;
	payload: Record<string, unknown>;
	runId?: string;
	createdAt?: string;
	eventType?: string;
}): MatterEventRecord {
	return {
		id: overrides.id,
		matterId: "matter-1",
		runId: overrides.runId ?? "turn-1",
		agentId: overrides.agentId === undefined ? "product-manager" : overrides.agentId,
		boardPostNo: null,
		eventType: overrides.eventType ?? "capability_ready",
		payload: overrides.payload,
		createdAt: overrides.createdAt ?? "2026-11-29T09:00:00.000Z",
	};
}

function ready(input: {
	id: string;
	agentId?: string | null;
	turn?: string;
	provider?: string;
	model?: string;
	thinkingLevel?: string | null;
	boardAgentId?: string;
	boardRole?: string;
	sessionMode?: string;
	createdAt?: string;
}): MatterEventRecord {
	return event({
		id: input.id,
		...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
		createdAt: input.createdAt,
		runId: input.turn ?? "turn-1",
		payload: {
			method: "runtime_ready",
			sessionMode: input.sessionMode ?? "lead",
			resumed: false,
			sourceUserMessageId: input.turn ?? "turn-1",
			...(input.boardAgentId ? { boardAgentId: input.boardAgentId } : {}),
			...(input.boardRole ? { boardRole: input.boardRole } : {}),
			model: {
				provider: input.provider ?? "opencode-go",
				model: input.model ?? "deepseek-v4.1-flash",
				...(input.thinkingLevel === null ? {} : { thinkingLevel: input.thinkingLevel ?? "high" }),
			},
		},
	});
}

describe("runtime_ready -> actual model records", () => {
	it("keeps provider, model, thinking level and the turn it belongs to", () => {
		const run = projectModelRun(ready({ id: "e1", thinkingLevel: "low", turn: "turn-7" }));
		assert.equal(run?.ownerKind, "member");
		assert.equal(run?.ownerId, "product-manager");
		assert.equal(run?.provider, "opencode-go");
		assert.equal(run?.model, "deepseek-v4.1-flash");
		assert.equal(run?.thinkingLevel, "low");
		assert.equal(run?.sourceUserMessageId, "turn-7");
		assert.equal(run?.createdAt, "2026-11-29T09:00:00.000Z");
	});

	it("keeps a missing thinking level empty instead of inventing one", () => {
		const run = projectModelRun(ready({ id: "e2", thinkingLevel: null }));
		assert.equal(run?.thinkingLevel, null);
		assert.equal(
			formatModelLine({ ...run!, thinkingLevel: run!.thinkingLevel }),
			"opencode-go / deepseek-v4.1-flash · 未标注思考等级",
		);
	});

	it("reads the turn id from the notice metadata, which is how production records carry it", () => {
		const run = projectModelRun(
			event({
				id: "e7",
				payload: {
					method: "runtime_ready",
					sessionMode: "lead",
					metadata: { sourceUserMessageId: "turn-live", repoPath: "/repo" },
					model: { provider: "localtest", model: "fake-chat", thinkingLevel: "off" },
				},
			}),
		);
		assert.equal(run?.sourceUserMessageId, "turn-live");
		assert.equal(run?.model, "fake-chat");
	});

	it("ignores non-runtime_ready capabilities and records without a usable model", () => {
		assert.equal(projectModelRun(event({ id: "e3", payload: { method: "runtime_ready" } })), null);
		assert.equal(
			projectModelRun(event({ id: "e4", payload: { method: "runtime_ready", model: { provider: "opencode-go" } } })),
			null,
		);
		assert.equal(
			projectModelRun(event({ id: "e5", eventType: "tool_end", payload: { method: "runtime_ready" } })),
			null,
		);
		assert.equal(
			projectModelRun(
				event({
					id: "e6",
					agentId: null,
					payload: { method: "runtime_ready", model: { provider: "p", model: "m" } },
				}),
			),
			null,
		);
	});

	it("keys Board agents by boardAgentId so two agents of one role never share a history", () => {
		const events = [
			ready({ id: "b1", agentId: "engineering-manager", boardAgentId: "builder-ui", boardRole: "builder" }),
			ready({
				id: "b2",
				agentId: "engineering-manager",
				boardAgentId: "builder-api",
				boardRole: "builder",
				provider: "anthropic",
				model: "claude-x",
			}),
		];
		const { runs } = projectModelRuns(events);
		assert.deepEqual(
			runs.map((run) => [run.ownerKind, run.ownerId, run.provider, run.boardRole]),
			[
				["board", "builder-ui", "opencode-go", "builder"],
				["board", "builder-api", "anthropic", "builder"],
			],
		);
	});

	it("keeps Lead, internal and observer records on their own member ids", () => {
		const events = [
			ready({ id: "l1", agentId: "product-manager", sessionMode: "lead" }),
			ready({ id: "i1", agentId: "engineering-manager", sessionMode: "internal" }),
			ready({ id: "o1", agentId: "qa-manager", sessionMode: "observer", provider: "anthropic", model: "claude-x" }),
		];
		const { runs } = projectModelRuns(events);
		assert.deepEqual(
			runs.map((run) => [run.ownerId, run.ownerKind, run.sessionMode]),
			[
				["product-manager", "member", "lead"],
				["engineering-manager", "member", "internal"],
				["qa-manager", "member", "observer"],
			],
		);
	});

	it("caps the runs kept per owner and reports what was scanned", () => {
		const events = Array.from({ length: 4 }, (_, index) =>
			ready({
				id: `e${index}`,
				turn: `turn-${index}`,
				createdAt: `2026-11-29T09:0${index}:00.000Z`,
			}),
		);
		const { runs, scanned } = projectModelRuns(events, { perOwnerLimit: 2 });
		assert.equal(scanned, 4);
		assert.equal(runs.length, 2);
		assert.deepEqual(
			runs.map((run) => run.sourceUserMessageId),
			["turn-0", "turn-1"],
		);
	});
});

describe("per-card actual model summary", () => {
	const runs: MatterModelRunDto[] = [
		{
			ownerId: "product-manager",
			ownerKind: "member",
			boardRole: null,
			provider: "opencode-go",
			model: "model-b",
			thinkingLevel: "low",
			sourceUserMessageId: "turn-2",
			runId: "turn-2",
			sessionMode: "lead",
			resumed: false,
			createdAt: "2026-11-29T10:00:00.000Z",
		},
		{
			ownerId: "product-manager",
			ownerKind: "member",
			boardRole: null,
			provider: "opencode-go",
			model: "model-a",
			thinkingLevel: "high",
			sourceUserMessageId: "turn-1",
			runId: "turn-1",
			sessionMode: "lead",
			resumed: false,
			createdAt: "2026-11-29T09:00:00.000Z",
		},
	];

	const turnLabel = buildTurnLabelResolver(
		[
			{ id: "turn-1", senderType: "user", content: "第一轮", createdAt: "2026-11-29T08:59:00.000Z" },
			{ id: "turn-2", senderType: "user", content: "第二轮", createdAt: "2026-11-29T09:59:00.000Z" },
		],
		(message) => message.content,
	);

	it("shows the latest run as 最近实际 and keeps the earlier turn in history", () => {
		const summary = summarizeOwnerModelRuns({
			runs,
			ownerKind: "member",
			ownerId: "product-manager",
			activeTurnId: null,
			turnLabel,
		});
		assert.equal(summary?.headlineLabel, "最近实际");
		assert.equal(summary?.latest.model, "model-b");
		assert.equal(summary?.latest.thinkingLevel, "low");
		assert.equal(summary?.history.length, 2);
		assert.deepEqual(
			summary?.history.map((entry) => [entry.model, entry.thinkingLevel, entry.isActiveTurn]),
			[
				["model-b", "low", false],
				["model-a", "high", false],
			],
		);
		assert.match(summary?.history[1]?.turnLabel ?? "", /第一轮/);
	});

	it("labels the record as 本轮实际 only when it belongs to the active run", () => {
		const summary = summarizeOwnerModelRuns({
			runs,
			ownerKind: "member",
			ownerId: "product-manager",
			activeTurnId: "turn-2",
			turnLabel,
		});
		assert.equal(summary?.headlineLabel, "本轮实际");
		assert.equal(summary?.history[0]?.isActiveTurn, true);
		assert.equal(summary?.history[1]?.isActiveTurn, false);

		// Switching models later must not rewrite what the first turn actually used.
		const firstTurn = summarizeOwnerModelRuns({
			runs,
			ownerKind: "member",
			ownerId: "product-manager",
			activeTurnId: "turn-1",
			turnLabel,
		});
		assert.equal(firstTurn?.headlineLabel, "最近实际");
		assert.equal(firstTurn?.latest.model, "model-b");
		assert.deepEqual(
			firstTurn?.history.map((entry) => [entry.model, entry.isActiveTurn]),
			[
				["model-b", false],
				["model-a", true],
			],
		);
	});

	it("returns null when the owner has no runtime evidence, so no current setting is inferred", () => {
		assert.equal(
			summarizeOwnerModelRuns({
				runs,
				ownerKind: "board",
				ownerId: "builder-ui",
				activeTurnId: null,
				turnLabel,
			}),
			null,
		);
		assert.equal(
			summarizeOwnerModelRuns({ runs: [], ownerKind: "member", ownerId: "qa-manager", activeTurnId: null }),
			null,
		);
	});

	it("bounds the visible history per owner and reports the remainder", () => {
		const many: MatterModelRunDto[] = Array.from({ length: MODEL_HISTORY_LIMIT + 3 }, (_, index) => ({
			...runs[0]!,
			sourceUserMessageId: `turn-${index}`,
			createdAt: `2026-11-29T0${index % 10}:${String(index).padStart(2, "0")}:00.000Z`,
		}));
		const summary = summarizeOwnerModelRuns({
			runs: many,
			ownerKind: "member",
			ownerId: "product-manager",
			activeTurnId: null,
		});
		assert.equal(summary?.history.length, MODEL_HISTORY_LIMIT);
		assert.equal(summary?.hiddenHistoryCount, 3);
	});

	it("groups by owner kind and id so Board agents never borrow member runs", () => {
		const grouped = groupModelRunsByOwner([...runs, { ...runs[0]!, ownerKind: "board", ownerId: "builder-ui" }]);
		assert.deepEqual([...grouped.keys()].sort(), ["board:builder-ui", "member:product-manager"]);
		assert.equal(grouped.get("member:product-manager")?.length, 2);
	});
});

describe("same-turn refresh decision", () => {
	it("refreshes only for a worker-startup event of the open matter", () => {
		const capability = { matterId: "matter-1", eventType: "capability_ready" };
		assert.equal(shouldRefreshModelRunsForEvent(capability, "matter-1"), true);
		// Another matter must never overwrite this card's evidence.
		assert.equal(shouldRefreshModelRunsForEvent({ ...capability, matterId: "matter-2" }, "matter-1"), false);
		// Tool/turn events cannot add a model record, so they must not trigger a request.
		for (const eventType of ["tool_start", "tool_end", "turn_summary", "monitor_alert"]) {
			assert.equal(shouldRefreshModelRunsForEvent({ matterId: "matter-1", eventType }, "matter-1"), false);
		}
		assert.equal(shouldRefreshModelRunsForEvent(capability, null), false);
	});
});
