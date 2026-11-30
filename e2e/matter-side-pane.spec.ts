import { expect, test } from "@playwright/test";
import { openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;
test.beforeEach(async () => { server = await startIsolatedPaServer({ authMode: "personal", seedBoard: true, seedLead: true }); });
test.afterEach(async ({ page }) => { await page.close(); await server?.stop(); server = undefined; });

test("right pane opens Board and Space tabs, retains edits, and resizes", async ({ page }) => {
	const host = server!;
	const matterId = host.seededBoardMatterId!;
	const db = openPersonalAgentDatabase(host.dbPath);
	try {
		const store = new PersonalAgentStore(db, { spacesDir: `${host.tempDir}/spaces` });
		const matter = store.getMatter(matterId)!;
		const space = store.spaces.resolveMatterDefaultSpace(matter);
		await store.spaces.createDocument({ spaceId: space.id, matterId, title: "侧栏测试资料", content: "原始内容", actorId: "product-manager", actorName: "Product Manager" });
		await store.spaces.createDocument({ spaceId: space.id, matterId, title: "第二份空间文档", content: "第二份内容", actorId: "product-manager", actorName: "Product Manager" });
		const otherSpace = store.spaces.createCustomSpace({ name: "侧栏其他空间", orgId: matter.orgId, visibility: "org", createdBy: "product-manager" });
		await store.spaces.createDocument({ spaceId: otherSpace.id, title: "其他空间资料", content: "其他空间内容", actorId: "product-manager", actorName: "Product Manager" });
	} finally { db.close(); }
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(`${host.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
	await page.getByRole("button", { name: "打开侧栏" }).click();
	const pane = page.getByRole("region", { name: "事项右侧面板" });
	await expect(pane.getByRole("heading", { name: "打开内容" })).toBeVisible();
	await pane.getByRole("button", { name: /资料空间.*浏览空间/ }).click();
	await expect(pane.getByRole("tab", { name: "资料空间" })).toHaveAttribute("aria-selected", "true");
	await expect(pane.getByLabel("选择资料空间")).toBeVisible();
	const spaceSelect = pane.getByLabel("选择资料空间");
	await expect(spaceSelect.getByRole("option", { name: "侧栏其他空间" })).toHaveCount(1);
	const defaultSpaceId = await spaceSelect.inputValue();
	await spaceSelect.selectOption({ label: "侧栏其他空间" });
	await expect(pane.getByRole("button", { name: "其他空间资料" })).toBeVisible();
	await spaceSelect.selectOption(defaultSpaceId);
	await pane.getByRole("tabpanel", { name: "资料空间" }).getByLabel("搜索空间文档").fill("侧栏测试");
	await pane.getByRole("button", { name: "侧栏测试资料" }).click();
	await expect(pane.getByRole("heading", { name: "侧栏测试资料" })).toBeVisible();
	await pane.getByRole("button", { name: "编辑", exact: true }).click();
	const editor = pane.getByLabel("正文（Markdown）");
	await editor.fill("未提交的编辑内容");
	await pane.getByRole("button", { name: "新建右侧标签页" }).click();
	await pane.getByRole("tabpanel", { name: "新标签页" }).getByLabel("搜索空间文档").fill("第二份");
	await pane.getByRole("button", { name: "第二份空间文档" }).click();
	await expect(pane.getByRole("heading", { name: "第二份空间文档" })).toBeVisible();
	await pane.getByRole("tab", { name: /侧栏测试资料/ }).click();
	await expect(editor).toHaveValue("未提交的编辑内容");
	await pane.getByRole("button", { name: "新建右侧标签页" }).click();
	await pane.getByRole("button", { name: /团队公告板/ }).click();
	await expect(pane.getByRole("complementary", { name: "团队公告板面板" })).toBeVisible();
	await pane.getByRole("tab", { name: "团队公告板" }).focus();
	await page.keyboard.press("Home");
	await expect(pane.getByRole("tab", { name: "新标签页" })).toHaveAttribute("aria-selected", "true");
	await page.keyboard.press("End");
	await expect(pane.getByRole("tab", { name: "团队公告板" })).toHaveAttribute("aria-selected", "true");
	const board = pane.getByRole("complementary", { name: "团队公告板面板" });
	await board.getByRole("tab", { name: /公告板/ }).click();
	await board.getByRole("button", { name: "验收打回" }).click();
	await pane.getByRole("tab", { name: /侧栏测试资料/ }).click();
	await expect(editor).toHaveValue("未提交的编辑内容");
	await pane.getByRole("tab", { name: "团队公告板" }).click();
	await expect(board.getByRole("button", { name: "验收打回" })).toHaveAttribute("aria-pressed", "true");
	await pane.getByRole("tab", { name: /侧栏测试资料/ }).click();
	page.once("dialog", (dialog) => void dialog.dismiss());
	await pane.getByRole("button", { name: "关闭标签 侧栏测试资料" }).click();
	await expect(editor).toHaveValue("未提交的编辑内容");
	const divider = page.getByRole("separator", { name: "调整右侧面板宽度" });
	const initial = await pane.boundingBox();
	const handle = await divider.boundingBox();
	if (!initial || !handle) throw new Error("Missing split pane bounds");
	await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
	await page.mouse.down();
	await page.mouse.move(handle.x - 150, handle.y + handle.height / 2, { steps: 4 });
	await page.mouse.up();
	const resized = await pane.boundingBox();
	expect(resized!.width).toBeGreaterThan(initial.width + 100);
	await divider.focus();
	await page.keyboard.press("ArrowRight");
	expect((await pane.boundingBox())!.width).toBeLessThan(resized!.width);
	await pane.getByRole("button", { name: "收起右侧面板" }).click();
	await page.getByRole("button", { name: "打开侧栏" }).click();
	await expect(editor).toHaveValue("未提交的编辑内容");
	await pane.getByRole("button", { name: "取消", exact: true }).click();
	await page.reload();
	await page.getByRole("button", { name: "打开侧栏" }).click();
	expect((await pane.boundingBox())!.width).toBeGreaterThan(initial.width + 50);
	await page.setViewportSize({ width: 420, height: 840 });
	await expect(divider).toBeHidden();
	await expect(pane).toBeVisible();
	expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
	await page.setViewportSize({ width: 970, height: 840 });
	await expect(pane).toBeVisible();
	expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
});

test("narrow overlay reaches the board round filter, events, and documents from the single side-pane entry", async ({
	page,
}) => {
	const host = server!;
	const matterId = host.seededLeadMatterId!;
	const db = openPersonalAgentDatabase(host.dbPath);
	try {
		const store = new PersonalAgentStore(db, { spacesDir: `${host.tempDir}/spaces` });
		const matter = store.getMatter(matterId)!;
		store.appendMessage({ matterId, channel: "user", senderType: "user", senderId: "user", content: "没有委托的聊天轮次" });
		const space = store.spaces.resolveMatterDefaultSpace(matter);
		await store.spaces.createDocument({
			spaceId: space.id,
			matterId,
			title: "窄屏资料",
			content: "窄屏内容",
			actorId: "product-manager",
			actorName: "Product Manager",
		});
	} finally {
		db.close();
	}

	await page.setViewportSize({ width: 420, height: 840 });
	await page.goto(`${host.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);

	// The header exposes exactly the side-pane toggle and the roster trigger.
	await expect(page.getByRole("button", { name: "更多功能" })).toHaveCount(0);
	const openPane = page.getByRole("button", { name: "打开侧栏" });
	await expect(openPane).toBeVisible();
	await openPane.click();

	const pane = page.getByRole("region", { name: "事项右侧面板" });
	await expect(pane).toBeVisible();
	const board = pane.getByRole("complementary", { name: "团队公告板面板" });

	// Four tabs only: the delegation tab and its panel are gone (P-0917 slice A).
	await pane.getByRole("button", { name: /团队公告板/ }).click();
	await expect(board.getByRole("tab", { name: "委托", exact: true })).toHaveCount(0);
	await board.getByRole("tab", { name: /公告板/ }).click();

	// The round filter excludes conversation turns without attributed board posts.
	const roundSelect = board.getByLabel("按对话轮次筛选板帖");
	await expect(roundSelect).toHaveValue("all");
	await expect(roundSelect.locator("option")).toHaveCount(3);
	await expect(roundSelect.locator("option", { hasText: "没有委托的聊天轮次" })).toHaveCount(0);
	await expect(roundSelect.locator("option", { hasText: "轮次未确认" })).toHaveCount(1);
	// Options inside a closed select are not "visible" to Playwright; read the value instead.
	const turnValue = await roundSelect.locator('option[value^="turn:"]').first().getAttribute("value");
	await roundSelect.selectOption(turnValue!);
	await expect(board.locator(".board-post-card")).toHaveCount(3);
	await roundSelect.selectOption("unconfirmed");
	await expect(board.locator(".board-post-card")).toHaveCount(0);
	await expect(board.getByText("没有匹配当前筛选条件的板帖。")).toBeVisible();
	await roundSelect.selectOption("all");
	await expect(board.locator(".board-post-card")).toHaveCount(3);

	// Mirrored posts carry the delegation ordinal as a secondary label, never as a #N reference.
	const assignCard = board.locator(".board-post-card", { hasText: "请实现 Lead 参与者页" });
	await expect(assignCard.getByText("本轮第 1 次委托", { exact: true })).toBeVisible();
	await expect(assignCard.getByText("#1", { exact: true })).toBeVisible();
	await expect(board.locator(".board-post-card", { hasText: "S1 核查通过" }).getByText("本轮第 2 次委托")).toBeVisible();

	// 事项事件 parity: the key-only toggle filters the same list the drawer showed.
	await board.getByRole("tab", { name: "事件轨迹" }).click();
	const keyOnly = board.getByRole("button", { name: "只看关键事件" });
	await expect(keyOnly).toHaveAttribute("aria-pressed", "false");
	await keyOnly.click();
	await expect(keyOnly).toHaveAttribute("aria-pressed", "true");
	await expect(board.getByRole("button", { name: "加载更多" })).toHaveCount(0);

	// Space parity: the default-space document opens from the pane with its revision metadata.
	await pane.getByRole("button", { name: /团队公告板/ }).click();
	await pane.getByRole("button", { name: /资料空间.*浏览空间/ }).click();
	const docRow = pane.getByRole("button", { name: /窄屏资料/ });
	await expect(docRow).toContainText(/rev \d+/);
	await docRow.click();
	await expect(pane.getByRole("heading", { name: "窄屏资料" })).toBeVisible();

	// Closing the single entry returns the whole stage to the chat on a phone-width viewport.
	await pane.getByRole("button", { name: "收起右侧面板" }).click();
	await expect(pane).toBeHidden();
	expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
	await expect(page.getByRole("button", { name: "打开侧栏" })).toBeVisible();
});

test("查看交接 selects the whole conversation round and highlights the target post", async ({ page }) => {
	const host = server!;
	const matterId = host.seededLeadMatterId!;
	const db = openPersonalAgentDatabase(host.dbPath);
	try {
		const store = new PersonalAgentStore(db, { spacesDir: `${host.tempDir}/spaces` });
		const matter = store.getMatter(matterId)!;
		store.createBoardPost({ matterId, authorType: "agent", authorId: "other-agent", kind: "progress", mentions: ["product-manager"], summary: "历史无轮次", body: "", orgId: matter.orgId });
	} finally { db.close(); }
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(`${host.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);

	// The feed's turn card lands on the board tab with that conversation round selected.
	await page.getByRole("button", { name: "查看交接" }).first().click();
	const pane = page.getByRole("region", { name: "事项右侧面板" });
	await expect(pane).toBeVisible();
	const board = pane.getByRole("complementary", { name: "团队公告板面板" });
	await expect(board.getByRole("tab", { name: /公告板/ })).toHaveAttribute("aria-selected", "true");

	// The round filter carries the jump, so the whole round stays readable rather than collapsing to one card.
	const roundSelect = board.getByLabel("按对话轮次筛选板帖");
	await expect(roundSelect).toHaveValue(/^turn:/);
	await expect(board.locator(".board-post-card")).toHaveCount(3);
	await expect(board.getByText("请实现 Lead 参与者页")).toBeVisible();
	await expect(board.getByText("S1 已实现：参与者页与镜像记录来源标记就绪。")).toBeVisible();
	await expect(board.getByText("S1 核查通过：Lead 参与者页与关系图断言均成立。")).toBeVisible();

	// The target post of the jump is highlighted inside that round.
	const located = board.locator('.board-post-card[data-located="true"]');
	await expect(located).toHaveCount(1);
	await expect(located).toContainText("#1");
	await expect(located).toContainText("请实现 Lead 参与者页");

	// A conflicting text search is cleared by the jump so the round is not hidden by an old query.
	await board.getByLabel("搜索公告板帖子").fill("核查通过");
	await expect(board.locator(".board-post-card")).toHaveCount(1);
	await page.getByRole("button", { name: "查看交接" }).first().click();
	await expect(board.getByLabel("搜索公告板帖子")).toHaveValue("");
	await expect(board.locator(".board-post-card")).toHaveCount(3);

	// The graph preserves the selected round, independently of post kind or search filters.
	await board.getByRole("tab", { name: "关系图" }).click();
	await expect(board.getByRole("region", { name: "团队 @mention 协作关系图" })).toBeVisible();
	const graphRound = board.getByLabel("按对话轮次筛选关系图");
	await expect(graphRound).toHaveValue(/^turn:/);
	const selectedTurn = await graphRound.inputValue();
	const graph = board.getByRole("region", { name: "团队 @mention 协作关系图" });
	await expect(graph.getByRole("button", { name: /查看 @other-agent/ })).toHaveCount(0);
	await graphRound.selectOption("unconfirmed");
	await expect(graph.getByRole("button", { name: /查看 @other-agent/ })).toBeVisible();
	await graphRound.selectOption("all");
	await expect(graph.getByRole("button", { name: /查看 @other-agent/ })).toBeVisible();
	await graphRound.selectOption(selectedTurn);
	await board.getByRole("tab", { name: /公告板/ }).click();
	await expect(board.getByLabel("按对话轮次筛选板帖")).toHaveValue(selectedTurn);
});

test("live Lead delegation opens the current round without a page refresh", async ({ page }) => {
	const host = server!;
	const matterId = host.seededLeadMatterId!;
	await page.addInitScript(() => {
		const NativeEventSource = globalThis.EventSource;
		globalThis.EventSource = class extends NativeEventSource {
			constructor(url: string | URL, options?: EventSourceInit) {
				super(url, options);
				Object.assign(globalThis, { testEventSource: this });
			}
		};
	});
	await page.goto(`${host.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
	await expect(page.getByRole("button", { name: "查看交接" }).first()).toBeVisible();
	const db = openPersonalAgentDatabase(host.dbPath);
	let turnId: string;
	try {
		const store = new PersonalAgentStore(db, { spacesDir: `${host.tempDir}/spaces` });
		const turn = store.appendMessage({ matterId, channel: "user", senderType: "user", senderId: "user", content: "实时委托测试" });
		turnId = turn.id;
		store.appendMessage({ matterId, channel: "internal_collab", senderType: "member", senderId: "product-manager", content: "@Engineering Manager：实时任务", metadata: { toMemberId: "engineering-manager", delegationNumber: 1, sourceUserMessageId: turn.id } });
	} finally { db.close(); }
	const loaded = page.waitForResponse((response) => response.url().includes(`/api/matters/${matterId}/board?`) && response.ok());
	await page.evaluate(({ matterId, turnId }) => {
		const source = (globalThis as unknown as { testEventSource: EventSource }).testEventSource;
		source.dispatchEvent(new MessageEvent("matter_progress", { data: JSON.stringify({ matterId, stage: "tool", label: "正在委托", sourceUserMessageId: turnId, speakerMemberId: "product-manager", collabUpdated: true, activeDelegations: [{ kind: "delegation", requestMessageId: "live-request", fromMemberId: "product-manager", fromMemberName: "Product Manager", memberId: "engineering-manager", memberName: "Engineering Manager", delegationNumber: 1, stageLabel: "执行中" }] }) }));
	}, { matterId, turnId });
	await loaded;
	const live = page.getByText("本轮协作路径", { exact: false }).locator("..");
	await expect(live).toContainText("本轮委托 1 项协同中");
	await expect(live.getByRole("button", { name: "查看公告板" })).toBeVisible();
	await expect(live.getByRole("button", { name: "查看关系图" })).toBeVisible();
	await live.getByRole("button", { name: "查看公告板" }).click();
	const board = page.getByRole("complementary", { name: "团队公告板面板" });
	await expect(board.getByLabel("按对话轮次筛选板帖")).toHaveValue(`turn:${turnId}`);
	await expect(board.getByText("@Engineering Manager：实时任务")).toBeVisible();
	await expect(board.locator('.board-post-card[data-located="true"]')).toContainText("实时任务");
	await live.getByRole("button", { name: "查看关系图" }).click();
	await expect(board.getByLabel("按对话轮次筛选关系图")).toHaveValue(`turn:${turnId}`);
	const nextDb = openPersonalAgentDatabase(host.dbPath);
	let nextTurnId: string;
	try {
		const store = new PersonalAgentStore(nextDb, { spacesDir: `${host.tempDir}/spaces` });
		const turn = store.appendMessage({ matterId, channel: "user", senderType: "user", senderId: "user", content: "面板打开时的新委托" });
		nextTurnId = turn.id;
		store.appendMessage({ matterId, channel: "internal_collab", senderType: "member", senderId: "product-manager", content: "@Engineering Manager：新任务", metadata: { toMemberId: "engineering-manager", delegationNumber: 1, sourceUserMessageId: turn.id } });
	} finally { nextDb.close(); }
	await page.evaluate(({ matterId, nextTurnId }) => {
		const source = (globalThis as unknown as { testEventSource: EventSource }).testEventSource;
		source.dispatchEvent(new MessageEvent("matter_progress", { data: JSON.stringify({ matterId, stage: "tool", label: "新委托", sourceUserMessageId: nextTurnId, collabUpdated: true }) }));
	}, { matterId, nextTurnId });
	await expect(board.getByLabel("按对话轮次筛选关系图").locator(`option[value="turn:${nextTurnId}"]`)).toHaveCount(1);

});
