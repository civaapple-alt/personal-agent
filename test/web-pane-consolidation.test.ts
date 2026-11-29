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
