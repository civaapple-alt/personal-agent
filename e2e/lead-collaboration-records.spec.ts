import { expect, test } from "@playwright/test";
import { openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;

test.beforeEach(async () => {
	server = await startIsolatedPaServer({
		authMode: "personal",
		seedBoard: true,
		seedLead: true,
		// Deterministic platform default so next-execution inheritance is assertable offline.
		defaultModelSelection: { provider: "platform-provider", model: "platform-model", thinkingLevel: "low" },
		leadMatterModelSelection: { provider: "opencode-go", model: "model-a", thinkingLevel: "high" },
	});
});

test.afterEach(async ({ page }) => {
	await page.close();
	await server?.stop();
	server = undefined;
});

async function openModelDetails(container: import("@playwright/test").Locator) {
	for (const details of await container.locator("summary").all()) {
		if (await details.isVisible() && /成员详情/.test((await details.textContent()) ?? "")) await details.click();
	}
	for (const summary of await container.getByText("模型与配置", { exact: true }).all()) {
		if (await summary.isVisible()) await summary.click();
	}
}

async function openBoardPane(page: import("@playwright/test").Page, matterId: string) {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(`${server!.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
	await page.getByRole("region", { name: "公告板协作状态" }).getByRole("button", { name: "打开看板" }).click();
	return page.getByRole("complementary", { name: "团队公告板面板" });
}

test("Lead mode first page lists participants with live status instead of the Board build-up instruction", async ({
	page,
}) => {
	const pane = await openBoardPane(page, server!.seededLeadMatterId!);

	await expect(pane.getByRole("tab", { name: "参与者" })).toHaveAttribute("aria-selected", "true");
	await expect(pane.getByRole("tab", { name: "成员" })).toHaveCount(0);
	await expect(pane.getByText("当前尚未组建公告板成员。")).toHaveCount(0);
	await expect(pane.getByText(/在 Board 模式下发送目标后/)).toHaveCount(0);

	const overview = pane.getByRole("region", { name: "协作概览" });
	await expect(overview).toContainText("最近请求");
	await expect(overview).toContainText("当前没有可确认的执行中成员");
	const lead = pane.getByLabel("参与者 Product Manager（主责）");
	await expect(lead).toBeVisible();
	await expect(lead).toContainText("最近动作");
	await expect(lead).toContainText("@product-manager");
	await expect(lead).toContainText("当前没有活动回合");
	await expect(lead).toContainText("未显示活动");

	// QA is a consultant on the roster; the participant page still lists it with its own record.
	await expect(pane.getByLabel("参与者 QA Manager（顾问）")).toBeVisible();
	await expect(pane.getByLabel("参与者 Engineering Manager（协作 AI）")).toContainText("S1 已实现");

	// The promoted feed keeps the cross-member timeline and jumps into the matching record.
	const recent = pane.getByRole("region", { name: "最近协作动态" });
	await expect(recent.getByText("最近协作动态")).toBeVisible();
	await recent.getByRole("button", { name: /查看 #3 核查通过/ }).click();
	await expect(pane.getByRole("tab", { name: /公告板/ })).toHaveAttribute("aria-selected", "true");
});

test("Lead mode labels mirrored delegation records with delegation wording and a source marker", async ({ page }) => {
	const pane = await openBoardPane(page, server!.seededLeadMatterId!);
	await pane.getByRole("tab", { name: /公告板/ }).click();

	const assignCard = pane.locator(".board-post-card", { hasText: "请实现 Lead 参与者页" });
	await expect(assignCard.getByText("委托", { exact: true })).toBeVisible();
	await expect(assignCard.getByText("Lead 委托记录", { exact: true })).toBeVisible();
	await expect(assignCard.getByText("分派", { exact: true })).toHaveCount(0);

	const handoffCard = pane.locator(".board-post-card", { hasText: "S1 已实现" });
	await expect(handoffCard.getByText("回传", { exact: true })).toBeVisible();

	const verificationCard = pane.locator(".board-post-card", { hasText: "S1 核查通过" });
	await expect(verificationCard.getByText("核查通过", { exact: true })).toBeVisible();

	// Filter chips use the same delegation wording as the records they filter.
	await expect(pane.getByRole("button", { name: "委托", exact: true })).toHaveAttribute("aria-pressed", "false");
	await pane.getByRole("button", { name: "核查通过", exact: true }).click();
	await expect(pane.locator(".board-post-card")).toHaveCount(1);
	await expect(pane.locator(".board-post-card").first()).toContainText("S1 核查通过");
});

test("Lead mode roots the mention graph at the real lead and drops the virtual Coordinator", async ({ page }) => {
	const pane = await openBoardPane(page, server!.seededLeadMatterId!);
	await pane.getByRole("tab", { name: "关系图" }).click();

	const graph = pane.getByRole("region", { name: "团队 @mention 协作关系图" });
	await expect(graph).toBeVisible();
	await expect(graph.getByTitle(/^Coordinator · @coordinator/)).toHaveCount(0);
	await expect(pane.getByRole("button", { name: "@coordinator", exact: true })).toHaveCount(0);

	// The matter's real lead is the single root node, labelled with its own name and agent id.
	const leadNode = graph.locator("g.board-graph-node", { hasText: "@product-manager" });
	await expect(leadNode).toHaveCount(1);
	await expect(leadNode).toHaveAttribute("aria-label", /@product-manager/);
	await expect(leadNode).toContainText("Product Manager");
	await expect(leadNode).toContainText("@product-manager");
	// Root + the two collaborators: no fabricated node sneaks in.
	await expect(graph.locator("g.board-graph-node")).toHaveCount(3);

	// Root above, participants staggered below: the three nodes must not be collinear.
	const leadBox = await leadNode.boundingBox();
	const otherIds = ["@engineering-manager", "@qa-manager"];
	const otherBoxes: Array<{ x: number; y: number }> = [];
	for (const id of otherIds) {
		const node = graph.locator("g.board-graph-node", { hasText: id });
		await expect(node).toHaveCount(1);
		await expect(node).not.toHaveAttribute("aria-label", /历史参与者/);
		const box = await node.boundingBox();
		if (!box) throw new Error(`Missing graph node box for ${id}`);
		otherBoxes.push({ x: box.x, y: box.y });
	}
	if (!leadBox) throw new Error("Missing lead node box");
	for (const box of otherBoxes) expect(box.y).toBeGreaterThan(leadBox.y);
	expect(new Set(otherBoxes.map((box) => Math.round(box.y))).size).toBe(1);
	expect(new Set(otherBoxes.map((box) => Math.round(box.x))).size).toBe(2);
});

test("graph distinguishes inconclusive verification in a mixed edge", async ({ page }) => {
	const host = server!;
	const matterId = host.seededLeadMatterId!;
	const db = openPersonalAgentDatabase(host.dbPath);
	try {
		const store = new PersonalAgentStore(db);
		store.appendMessage({
			matterId,
			channel: "internal_collab",
			senderType: "member",
			senderId: "qa-manager",
			content: "核验结果不完整",
			metadata: { replyToMemberId: "product-manager", verification: { verdict: "inconclusive", target: "fixture" } },
		});
	} finally {
		db.close();
	}
	const pane = await openBoardPane(page, matterId);
	await pane.getByRole("tab", { name: "关系图" }).click();
	const graph = pane.getByRole("region", { name: "团队 @mention 协作关系图" });
	const edge = graph.locator("g", { has: page.locator('title:text-matches("qa-manager → product-manager")') });
	await expect(edge.locator("title")).toContainText("无结论 1");
	await expect(edge.locator("title")).toContainText("通过 1");
	await expect(edge.locator("path")).toHaveAttribute("stroke-dasharray", "6 3");
});

test("Lead participants show their own actual model with a per-turn history", async ({ page }) => {
	const pane = await openBoardPane(page, server!.seededLeadMatterId!);

	// Model evidence starts collapsed and remains available on demand.
	const leadCard = pane.getByLabel("参与者 Product Manager（主责）");
	await expect(leadCard.getByText("成员详情", { exact: true })).toBeVisible();
	await expect(leadCard.getByLabel("实际模型 Product Manager")).toBeHidden();
	await openModelDetails(pane);
	// The lead's card shows the newest actually-applied model, not the current configuration.
	const leadModel = pane.getByLabel("实际模型 Product Manager");
	await expect(leadModel).toBeVisible();
	await expect(leadModel).toContainText("opencode-go / model-b · low");
	await expect(leadModel).toContainText("最近实际");

	// A delegated member keeps its own model; the lead's value is never painted onto it.
	const delegatedModel = pane.getByLabel("实际模型 Engineering Manager");
	await expect(delegatedModel).toContainText("anthropic / claude-delegate · medium");
	await expect(delegatedModel).not.toContainText("model-b");

	// The earlier run of the same owner stays in the history instead of being rewritten.
	await leadModel.getByText(/按回合查看实际模型/).click();
	await expect(leadModel.getByText("该轮实际").first()).toBeVisible();
	await expect(leadModel).toContainText("opencode-go / model-a · high");

	// A member without runtime evidence says so instead of borrowing a neighbour's value.
	await expect(pane.getByLabel("实际模型 QA Manager")).toContainText("尚未记录实际模型");
});

test("Board members show actual models per agent and never guess legacy records", async ({ page }) => {
	const pane = await openBoardPane(page, server!.seededBoardMatterId!);

	const firstBuilder = pane.locator(".board-member-card", { hasText: "@builder-ui" });
	await expect(firstBuilder.getByLabel("实际模型 Frontend Builder")).toBeHidden();
	await openModelDetails(pane);
	// Each Board agent reads its own `boardAgentId` record even though both share a source member.
	const builder = pane.locator(".board-member-card", { hasText: "@builder-ui" });
	await expect(builder.getByLabel("实际模型 Frontend Builder")).toContainText("opencode-go / model-b · high");
	const verifier = pane.locator(".board-member-card", { hasText: "@verifier-qa" });
	await expect(verifier.getByLabel("实际模型 QA Verifier")).toContainText("anthropic / claude-verifier · low");

	// The other agent of the same source member has no record of its own: the legacy member record must not
	// be attributed to it.
	const otherBuilder = pane.locator(".board-member-card", { hasText: "@builder-api" });
	await expect(otherBuilder.getByLabel("实际模型 API Builder")).toContainText("尚未记录实际模型");
	await expect(otherBuilder.getByLabel("实际模型 API Builder")).not.toContainText("legacy-model");

	// The coordinator never ran with a recorded model either.
	const coordinator = pane.locator(".board-member-card", { hasText: "@product-manager" });
	await expect(coordinator.getByLabel("实际模型 Product Manager")).toContainText("尚未记录实际模型");
});

test("next execution configuration names its source per participant and per Board agent", async ({ page }) => {
	const pane = await openBoardPane(page, server!.seededLeadMatterId!);

	await openModelDetails(pane);
	// The lead's own override wins over its organisation role and the platform default.
	const leadModel = pane.getByLabel("实际模型 Product Manager");
	await expect(leadModel).toContainText("下次执行 · 事项覆盖 · opencode-go / model-a · high");
	// A delegated member keeps its organisation override instead of inheriting the matter override.
	await expect(pane.getByLabel("实际模型 Engineering Manager")).toContainText(
		"下次执行 · 组织覆盖 · org-provider / org-model · medium",
	);
	// A member with neither override falls back to the platform default, with no actual run to fake.
	const consultModel = pane.getByLabel("实际模型 QA Manager");
	await expect(consultModel).toContainText("尚未记录实际模型");
	await expect(consultModel).toContainText("下次执行 · 平台默认 · platform-provider / platform-model · low");

	// Board agents resolve from their own override, then their source member, never from the matter override.
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(`${server!.baseUrl}/#/chats/${encodeURIComponent(server!.seededBoardMatterId!)}`);
	await page.getByRole("region", { name: "公告板协作状态" }).getByRole("button", { name: "打开看板" }).click();
	const board = page.getByRole("region", { name: "事项右侧面板" });
	await openModelDetails(board);
	const boardOverrideCard = board.locator(".board-member-card", { hasText: "@builder-api" });
	await expect(boardOverrideCard.getByLabel("实际模型 API Builder")).toContainText(
		"下次执行 · Board 覆盖 · board-provider / board-model · high",
	);
	// No own override: it inherits its source member's organisation override.
	await expect(
		board.locator(".board-member-card", { hasText: "@builder-ui" }).getByLabel("实际模型 Frontend Builder"),
	).toContainText("下次执行 · 组织覆盖 · org-provider / org-model · medium");
	// A member whose source role has no override falls through to the platform default, never to the matter
	// override that only the lead's own lead turn may use.
	const verifierModel = board
		.locator(".board-member-card", { hasText: "@verifier-qa" })
		.getByLabel("实际模型 QA Verifier");
	await expect(verifierModel).toContainText("下次执行 · 平台默认 · platform-provider / platform-model · low");
	await expect(verifierModel).not.toContainText("matter-lead-only");
});

test("mixed matters keep every filter chip label identical to the cards it selects", async ({ page }) => {
	const host = server!;
	const matterId = host.seededLeadMatterId!;
	const db = openPersonalAgentDatabase(host.dbPath);
	try {
		const store = new PersonalAgentStore(db);
		const matter = store.getMatter(matterId)!;
		// A matter switched from Board to Lead keeps real Board records next to the Lead mirrors.
		store.createBoardPost({
			matterId,
			authorType: "agent",
			authorId: "product-manager",
			kind: "assign",
			mentions: ["engineering-manager"],
			summary: "Board 直写：分派契约收敛",
			body: "",
			orgId: matter.orgId,
		});
		store.createBoardPost({
			matterId,
			authorType: "agent",
			authorId: "qa-manager",
			kind: "verify_rework",
			mentions: ["product-manager"],
			summary: "Board 直写：验收打回",
			body: "",
			verification: { target: "apps/web", verdict: "rework" },
			orgId: matter.orgId,
		});
	} finally {
		db.close();
	}

	const pane = await openBoardPane(page, matterId);
	await pane.getByRole("tab", { name: /公告板/ }).click();

	const mirrorAssign = pane.locator(".board-post-card", { hasText: "请实现 Lead 参与者页" });
	await expect(mirrorAssign.getByText("委托", { exact: true })).toBeVisible();
	const boardAssign = pane.locator(".board-post-card", { hasText: "Board 直写：分派契约收敛" });
	await expect(boardAssign.getByText("分派", { exact: true })).toBeVisible();
	await expect(boardAssign.getByText("Lead 委托记录", { exact: true })).toHaveCount(0);

	// One kind now carries both wordings, so it gets one chip per wording and each chip selects only
	// the cards that use its own label — never a 「委托」 chip whose result reads 「分派」.
	const assignChip = pane.getByRole("button", { name: "委托", exact: true });
	const boardAssignChip = pane.getByRole("button", { name: "分派", exact: true });
	await expect(assignChip).toHaveCount(1);
	await expect(boardAssignChip).toHaveCount(1);

	await boardAssignChip.click();
	await expect(pane.locator(".board-post-card")).toHaveCount(1);
	await expect(pane.locator(".board-post-card").first()).toContainText("Board 直写：分派契约收敛");
	await expect(pane.locator(".board-post-card").first().getByText("分派", { exact: true })).toBeVisible();

	await assignChip.click();
	await expect(pane.locator(".board-post-card")).toHaveCount(1);
	await expect(pane.locator(".board-post-card").first()).toContainText("请实现 Lead 参与者页");
	await expect(pane.locator(".board-post-card").first().getByText("委托", { exact: true })).toBeVisible();

	// Verification kinds split the same way: mirror wording next to Board wording.
	await expect(pane.getByRole("button", { name: "核查通过", exact: true })).toHaveCount(1);
	await expect(pane.getByRole("button", { name: "验收打回", exact: true })).toHaveCount(1);
	await pane.getByRole("button", { name: "验收打回", exact: true }).click();
	await expect(pane.locator(".board-post-card")).toHaveCount(1);
	await expect(pane.locator(".board-post-card").first()).toContainText("Board 直写：验收打回");
});

test("Board mode keeps the members page, Board wording, and its Coordinator member node", async ({ page }) => {
	const pane = await openBoardPane(page, server!.seededBoardMatterId!);

	await expect(pane.getByRole("tab", { name: "成员" })).toBeVisible();
	await expect(pane.locator(".board-member-card", { hasText: "@verifier-qa" })).toBeVisible();

	await pane.getByRole("tab", { name: /公告板/ }).click();
	await expect(pane.getByRole("button", { name: "验收打回", exact: true })).toBeVisible();
	await expect(pane.getByText("Lead 委托记录", { exact: true })).toHaveCount(0);

	await pane.getByRole("tab", { name: "关系图" }).click();
	await expect(pane.getByRole("button", { name: "@coordinator", exact: true })).toHaveCount(0);
	await expect(pane.getByRole("button", { name: "@product-manager", exact: true })).toBeVisible();
});

test("Lead member stage replies stay attributed after refresh", async ({ page }) => {
	const host = server!;
	const matterId = host.seededLeadMatterId!;
	await page.addInitScript(() => {
		const Native = globalThis.EventSource;
		globalThis.EventSource = class extends Native {
			constructor(url: string | URL, options?: EventSourceInit) {
				super(url, options);
				Object.assign(globalThis, { testMemberEventSource: this });
			}
		};
	});
	const db = openPersonalAgentDatabase(host.dbPath);
	try {
		const store = new PersonalAgentStore(db);
		store.appendEvent({ matterId, runId: "turn-test", agentId: "engineering-manager", eventType: "member_output", payload: { requestMessageId: "request-test", stageIndex: 0, text: "已检查接口与调用方", truncated: false } });
	} finally { db.close(); }
	const pane = await openBoardPane(page, matterId);
	const engineer = pane.getByLabel("参与者 Engineering Manager（协作 AI）");
	await engineer.getByText("成员详情", { exact: true }).click();
	await engineer.getByText("成员阶段回复", { exact: true }).click();
	await expect(engineer.getByText("已检查接口与调用方")).toBeVisible();
	await expect(engineer.getByText(/委托 #未知 · 阶段 1/)).toBeVisible();
	const liveDb = openPersonalAgentDatabase(host.dbPath);
	try {
		new PersonalAgentStore(liveDb).appendEvent({ matterId, runId: "turn-test", agentId: "engineering-manager", eventType: "member_output", payload: { requestMessageId: "request-test", stageIndex: 1, text: "已完成第二阶段", truncated: false } });
	} finally { liveDb.close(); }
	await page.evaluate((id) => {
		const source = (globalThis as unknown as { testMemberEventSource: EventSource }).testMemberEventSource;
		source.dispatchEvent(new MessageEvent("matter_event_appended", { data: JSON.stringify({ matterId: id, agentId: "engineering-manager", eventType: "member_output", runId: "turn-test", createdAt: new Date().toISOString() }) }));
	}, matterId);
	await expect(engineer.getByText("已完成第二阶段")).toBeVisible();
	await page.reload();
	await page.getByRole("region", { name: "公告板协作状态" }).getByRole("button", { name: "打开看板" }).click();
	const reloaded = page.getByLabel("参与者 Engineering Manager（协作 AI）");
	await reloaded.getByText("成员详情", { exact: true }).click();
	await reloaded.getByText("成员阶段回复", { exact: true }).click();
	await expect(reloaded.getByText("已检查接口与调用方")).toBeVisible();
	const qa = page.getByLabel("参与者 QA Manager（顾问）");
	await qa.getByText("成员详情", { exact: true }).click();
	await qa.getByText("成员阶段回复", { exact: true }).click();
	await expect(qa.getByText("暂无已保存的阶段回复；旧记录可能没有保存。")).toBeVisible();
});
