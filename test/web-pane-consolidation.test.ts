import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import type { MatterEventDto } from "@pa/contracts";
import { filterBoardEvents, isKeyBoardEvent } from "../apps/web/src/utils/matterEventFilter.ts";

const WEB_SRC = resolve("apps/web/src");

async function sourceFiles(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { withFileTypes: true });
	const files: string[] = [];
	for (const entry of entries) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...(await sourceFiles(path)));
		else if (/\.tsx?$/.test(entry.name)) files.push(path);
	}
	return files;
}

function makeEvent(overrides: Partial<MatterEventDto> & Pick<MatterEventDto, "id" | "eventType">): MatterEventDto {
	return {
		id: overrides.id,
		matterId: "matter-1",
		runId: "run-1",
		agentId: overrides.agentId ?? "product-manager",
		boardPostNo: overrides.boardPostNo ?? null,
		eventType: overrides.eventType,
		payload: overrides.payload ?? {},
		createdAt: overrides.createdAt ?? "2026-11-29T09:00:00.000Z",
	};
}

describe("collaboration entry consolidation", () => {
	it("keeps no collaboration drawer, drawer tab type, or overflow-menu leftovers in the web sources", async () => {
		const forbidden = [
			"MatterCollabDrawer",
			"MatterCollabTab",
			"onSelectMorePanel",
			"moreMenuOpen",
			"data-open-delegations",
			'aria-label="更多功能"',
			// P-0917 slice A: the delegation pane and its panel are gone; the board tab carries their value.
			"MatterDelegationPanel",
			"filterDelegationBoard",
		];
		const offenders: string[] = [];
		for (const file of await sourceFiles(WEB_SRC)) {
			const content = await readFile(file, "utf8");
			for (const needle of forbidden) {
				if (content.includes(needle)) offenders.push(`${file.replace(WEB_SRC, "apps/web/src")}: ${needle}`);
			}
		}
		assert.deepEqual(offenders, []);
	});

	it("keeps the collaboration pane to four tabs without a delegation tab", async () => {
		const pane = await readFile(join(WEB_SRC, "components/chat/MatterBoardPane.tsx"), "utf8");
		const declared = pane.match(/export type BoardPaneTab = ([^;]+);/)?.[1] ?? "";
		assert.ok(declared.includes('"members"'), "the participant tab stays");
		assert.ok(declared.includes('"board"'), "the board tab stays");
		assert.ok(declared.includes('"graph"'), "the graph tab stays");
		assert.ok(declared.includes('"events"'), "the events tab stays");
		assert.equal(declared.includes("delegations"), false, "no separate delegation tab");
	});

	it("keeps the per-matter delegation fetch on a stable notice callback instead of the inline prop", async () => {
		// `AppStageRouter` passes `onNotice={(msg) => setNoticeBanner(msg)}`; a prop identity dependency would
		// clear the loaded records and refetch on every parent rerender (streaming), so the effect must hang
		// off a stable wrapper and depend on the matter selection alone.
		const stage = await readFile(join(WEB_SRC, "views/ChatStage.tsx"), "utf8");
		assert.ok(
			stage.includes("useStableCallback(props.onNotice)"),
			"the notice callback must be wrapped in the repo's stable-callback helper",
		);
		const fetchAt = stage.indexOf("fetchMatterDelegationMessages(selectedMatterId)");
		assert.ok(fetchAt > 0, "the per-matter delegation fetch must stay");
		const afterFetch = stage.slice(fetchAt);
		const deps = afterFetch.match(/\}, \[([^\]]*)\]\);/)?.[1] ?? "";
		assert.ok(deps.includes("selectedMatterId"), `effect deps must key on the matter selection, got [${deps}]`);
		assert.equal(deps.includes("onNotice"), false, `effect deps must not track the notice prop, got [${deps}]`);
		assert.ok(afterFetch.includes("notify("), "errors must go through the stable callback");
		assert.equal(afterFetch.slice(0, afterFetch.indexOf("});")).includes("props.onNotice("), false);
	});

	it("keeps a whole conversation round visible when the chat stream jumps to a handoff", async () => {
		const overlays = await readFile(join(WEB_SRC, "hooks/useChatStageOverlays.ts"), "utf8");
		assert.ok(
			overlays.includes('{ kind: "round", turnId: target.turnId, postNo, nonce }'),
			"the turn card must select its conversation round",
		);
		assert.equal(overlays.includes('{ kind: "post", postNo'), false, "no single-post focus mode may remain");

		const pane = await readFile(join(WEB_SRC, "components/chat/MatterBoardPane.tsx"), "utf8");
		const focusAt = pane.indexOf("if (!focus) return;");
		assert.ok(focusAt > 0);
		const body = pane.slice(focusAt, pane.indexOf("[focus]);", focusAt));
		assert.ok(body.includes('setPostQuery("")'), "the jump must clear a conflicting text search");
		assert.ok(body.includes('setPostKindFilterId("all")'), "the jump must clear a conflicting kind chip");
		assert.ok(body.includes("setBoardRoundFilter(`turn:${" + "focus.turnId}`)"), "the jump must select the round");
		assert.ok(body.includes("setFocusedPostNo(focus.postNo)"), "the target post must stay highlighted");
		assert.equal(body.includes("setPostQuery(`#"), false, "the round jump must not narrow to a single #N card");
	});

	it("renames the running-turn graph entry so its label matches the whole-matter graph", async () => {
		const exploring = await readFile(join(WEB_SRC, "components/ExploringStatus.tsx"), "utf8");
		assert.equal(exploring.includes("查看本轮关系图"), false);
		assert.ok(exploring.includes("查看关系图"));
	});

	it("refreshes actual-model evidence from the shared SSE channel during a run, not only when it ends", async () => {
		const hook = await readFile(join(WEB_SRC, "hooks/useMatterModelRuns.ts"), "utf8");
		assert.ok(
			hook.includes("subscribeBoardSseEvents("),
			"the model-run hook must reuse the shared SSE subscription instead of polling",
		);
		assert.ok(
			hook.includes("onMatterEventAppended"),
			"it must react to appended matter events (the same-run trigger)",
		);
		assert.ok(
			hook.includes("shouldRefreshModelRunsForEvent"),
			"event relevance and matter filtering must stay in the shared decision helper",
		);
		assert.equal(/activeTurnId/.test(hook), false, "the same-run trigger must not depend on the turn finishing");
	});

	it("keeps the stage header down to the side-pane toggle and the roster trigger", async () => {
		const header = await readFile(join(WEB_SRC, "components/chat/ChatStageHeader.tsx"), "utf8");
		assert.equal(header.includes("···"), false);
		assert.equal(header.includes('role="menu"'), false);
		assert.ok(header.includes("收起侧栏"));
		assert.ok(header.includes("协作成员"));
	});
});

describe("key-event filter parity with the retired drawer", () => {
	const events: MatterEventDto[] = [
		makeEvent({ id: "e1", eventType: "tool_start", payload: { type: "tool_execution_start", toolName: "read" } }),
		makeEvent({
			id: "e2",
			eventType: "tool_end",
			payload: { type: "tool_execution_end", toolName: "read", isError: false },
		}),
		makeEvent({
			id: "e3",
			eventType: "tool_end",
			payload: { type: "tool_execution_end", toolName: "bash", isError: true },
		}),
		makeEvent({
			id: "e4",
			eventType: "turn_summary",
			payload: { method: "runtime_model_usage", firstRequest: {}, totals: {} },
		}),
		makeEvent({ id: "e5", eventType: "monitor_alert", payload: { method: "turn_stalled", reason: "停滞" } }),
		makeEvent({ id: "e6", eventType: "capability_ready", payload: { method: "runtime_ready", tools: ["read"] } }),
	];

	it("hides tool starts and usage notices while keeping failures and alerts", () => {
		assert.deepEqual(
			events.map((event) => [event.id, isKeyBoardEvent(event)]),
			[
				["e1", false],
				["e2", false],
				["e3", true],
				["e4", false],
				["e5", true],
				["e6", true],
			],
		);
	});

	it("filters the loaded page in place and leaves paging to the caller", () => {
		assert.deepEqual(
			filterBoardEvents(events, { keyOnly: true }).map((event) => event.id),
			["e3", "e5", "e6"],
		);
		assert.equal(filterBoardEvents(events, { keyOnly: false }).length, events.length);
	});
});
