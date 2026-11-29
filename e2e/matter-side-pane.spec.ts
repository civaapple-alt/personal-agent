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

test("narrow overlay reaches 委托, 事项事件, and documents from the single side-pane entry", async ({ page }) => {
	const host = server!;
	const matterId = host.seededLeadMatterId!;
	const db = openPersonalAgentDatabase(host.dbPath);
	try {
		const store = new PersonalAgentStore(db, { spacesDir: `${host.tempDir}/spaces` });
		const matter = store.getMatter(matterId)!;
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

	// The pane replaces the drawer's 团队委托 page on the same overlay layout.
	await pane.getByRole("button", { name: /团队公告板/ }).click();
	// `exact` keeps this clear of the delegation panel's own 「委托关系图」 tab.
	const delegationsTab = board.getByRole("tab", { name: "委托", exact: true });
	await expect(delegationsTab).toBeVisible();
	await delegationsTab.click();
	await expect(delegationsTab).toHaveAttribute("aria-selected", "true");
	await expect(board.getByRole("region", { name: "按轮次查看团队委托" })).toBeVisible();
	await expect(board.getByText(/请实现 Lead 参与者页/)).toBeVisible();
	await expect(board.getByRole("tab", { name: "交接公告板" })).toBeVisible();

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

test("查看交接 in the feed opens the pane's 委托 tab with the caller's scope", async ({ page }) => {
	const host = server!;
	const matterId = host.seededLeadMatterId!;
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(`${host.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);

	// The feed's turn card is the only delegation entry point; it must land on the pane tab, not a drawer.
	await page.getByRole("button", { name: "查看交接" }).first().click();
	const pane = page.getByRole("region", { name: "事项右侧面板" });
	await expect(pane).toBeVisible();
	const board = pane.getByRole("complementary", { name: "团队公告板面板" });
	const delegationsTab = board.getByRole("tab", { name: "委托", exact: true });
	await expect(delegationsTab).toHaveAttribute("aria-selected", "true");
	await expect(board.getByRole("region", { name: "按轮次查看团队委托" })).toBeVisible();
	await expect(board.getByText(/请实现 Lead 参与者页/)).toBeVisible();

	// The same entry stays usable from 委托关系图 view without reopening the pane twice.
	await board.getByRole("tab", { name: "委托关系图" }).click();
	await expect(board.getByRole("tab", { name: "委托关系图" })).toHaveAttribute("aria-selected", "true");
});
