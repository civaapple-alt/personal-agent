import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UnifiedTaskRunDto } from "../apps/web/src/api/unified.ts";
import {
	mergeTranscript,
	type PendingPrompt,
	visiblePendingPrompts,
} from "../apps/web/src/components/unified/pending-prompts.ts";
import { liveRunPlaceholder } from "../apps/web/src/components/unified/unified-task-run-card.ts";

function run(id: string, startedAt: string, extra: Partial<UnifiedTaskRunDto> = {}): UnifiedTaskRunDto {
	return {
		...liveRunPlaceholder({ runId: id, chatId: "chat_1", projectId: null, instanceName: "main" }),
		startedAt,
		createdAt: startedAt,
		...extra,
	};
}

function prompt(id: string, sentAt: string, extra: Partial<PendingPrompt> = {}): PendingPrompt {
	return {
		id,
		chatId: "chat_1",
		instanceName: "main",
		text: `问题 ${id}`,
		sentAt,
		baselineRunIds: [],
		steered: false,
		...extra,
	};
}

describe("pending user prompt bubbles", () => {
	it("shows a sent prompt until a new user-triggered run takes over the bubble", () => {
		const old = run("run_old", "2026-12-06T13:00:00.000Z", { title: "旧问题", triggerSource: "user_main" });
		const pending = [prompt("p1", "2026-12-06T13:01:00.000Z", { baselineRunIds: ["run_old"] })];
		assert.equal(visiblePendingPrompts(pending, "chat_1", "main", [old]).length, 1);

		const started = run("run_new", "2026-12-06T13:01:01.000Z");
		assert.equal(
			visiblePendingPrompts(pending, "chat_1", "main", [old, started]).length,
			1,
			"run without title keeps it",
		);

		const withBubble = { ...started, title: "问题 p1", triggerSource: "user_main" as const };
		assert.equal(visiblePendingPrompts(pending, "chat_1", "main", [old, withBubble]).length, 0);
	});

	it("filters by chat and keeps steered prompts", () => {
		const pending = [
			prompt("p1", "2026-12-06T13:01:00.000Z", { chatId: "chat_2" }),
			prompt("p2", "2026-12-06T13:02:00.000Z", { steered: true }),
		];
		const newRun = run("run_new", "2026-12-06T13:03:00.000Z", { title: "x", triggerSource: "user_main" });
		assert.deepEqual(
			visiblePendingPrompts(pending, "chat_1", "main", [newRun]).map((p) => p.id),
			["p2"],
		);
	});

	it("stays on the tab it was sent from; takeover sees runs from every tab", () => {
		const pending = [prompt("p1", "2026-12-06T13:01:00.000Z")];
		assert.equal(visiblePendingPrompts(pending, "chat_1", "scout-frontend", []).length, 0);
		const mainRun = run("run_main", "2026-12-06T13:01:01.000Z", { title: "问题 p1", triggerSource: "user_main" });
		const scoutRun = run("run_scout", "2026-12-06T13:00:00.000Z", { instanceName: "scout-frontend" });
		assert.equal(visiblePendingPrompts(pending, "chat_1", "main", [scoutRun]).length, 1);
		assert.equal(visiblePendingPrompts(pending, "chat_1", "main", [scoutRun, mainRun]).length, 0);
	});

	it("places prompts before the first run started after them", () => {
		const a = run("run_a", "2026-12-06T13:00:00.000Z");
		const b = run("run_b", "2026-12-06T13:05:00.000Z");
		const items = mergeTranscript(
			[a, b],
			[prompt("p_late", "2026-12-06T13:09:00.000Z"), prompt("p_mid", "2026-12-06T13:02:00.000Z")],
		);
		assert.deepEqual(
			items.map((item) => (item.kind === "run" ? item.run.id : item.prompt.id)),
			["run_a", "p_mid", "run_b", "p_late"],
		);
	});
});
