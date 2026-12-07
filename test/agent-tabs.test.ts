import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UnifiedBoardMemberDto, UnifiedTaskRunDto } from "../apps/web/src/api/unified.ts";
import { agentStripItems, agentTabIsRunning } from "../apps/web/src/components/unified/agent-strip-items.ts";
import { liveRunPlaceholder } from "../apps/web/src/components/unified/unified-task-run-card.ts";
import { addAgentTabs, unseenAgentRuns } from "../apps/web/src/components/unified/use-open-agent-tabs.ts";

function run(id: string, instanceName: string, extra: Partial<UnifiedTaskRunDto> = {}): UnifiedTaskRunDto {
	return {
		...liveRunPlaceholder({ runId: id, chatId: "chat_1", projectId: null, instanceName }),
		status: "completed",
		...extra,
	};
}

describe("agent tabs open on demand", () => {
	it("treats only subagent runs outside the loaded baseline as new", () => {
		const runs = [run("r1", "main"), run("r2", "scout-old"), run("r3", "scout-new"), run("r4", "main")];
		assert.deepEqual(
			unseenAgentRuns(runs, new Set(["r1", "r2"])).map((r) => r.instanceName),
			["scout-new"],
		);
	});

	it("adds tabs once, never main, and keeps identity when nothing changes", () => {
		const open = ["scout-a"];
		assert.equal(addAgentTabs(open, ["scout-a", "main"]), open);
		assert.deepEqual(addAgentTabs(open, ["scout-b", "scout-b"]), ["scout-a", "scout-b"]);
	});
});

describe("agent tab running mark", () => {
	it("marks Main and a subagent only while that agent is queued or running", () => {
		const runs = [
			run("r1", "main", { status: "running" }),
			run("r2", "sec-auditor-1", { status: "completed" }),
			run("r3", "sec-auditor-2", { status: "queued" }),
		];
		assert.equal(agentTabIsRunning("main", runs), true);
		assert.equal(agentTabIsRunning("sec-auditor-1", runs), false);
		assert.equal(agentTabIsRunning("sec-auditor-2", runs), true);
	});
});

describe("Agents strip items", () => {
	it("lists repo-chat specialists running first, then most recently active", () => {
		const runs = [
			run("r0", "scout-core", { title: "审计 core" }),
			run("r1", "scout-backend", { title: "侦察 backend" }),
			run("r2", "main"),
			run("r3", "scout-frontend", { title: "侦察 frontend 模块边界" }),
			run("r4", "scout-core", { title: "复查 core", status: "running" }),
		];
		const items = agentStripItems([], runs, true);
		assert.deepEqual(
			items.map((item) => [item.instanceName, item.detail, item.badge, item.running]),
			[
				["scout-core", "复查 core", "只读", true],
				["scout-frontend", "侦察 frontend 模块边界", "只读", false],
				["scout-backend", "侦察 backend", "只读", false],
			],
		);
	});

	it("uses board members only in Project mode", () => {
		const member = {
			instanceName: "worker-1",
			profileName: "Worker",
			tools: ["read", "edit"],
		} as UnifiedBoardMemberDto;
		const items = agentStripItems([member], [run("r1", "worker-1", { status: "queued" }), run("r2", "ghost")], false);
		assert.deepEqual(
			items.map((item) => [item.instanceName, item.detail, item.running]),
			[["worker-1", "Worker", true]],
		);
	});
});
