import { expect, test } from "@playwright/test";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;

test.beforeEach(async () => {
	server = await startIsolatedPaServer({ authMode: "personal" });
});

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

test("personal workbench renders SPA views, creates discussion matter, and switches lead/board mode", async ({
	page,
}) => {
	const activeServer = server!;
	const pageErrors: Error[] = [];
	page.on("pageerror", (error) => {
		pageErrors.push(error);
	});

	await page.goto(activeServer.baseUrl);

	await expect(page.getByText("Personal Agent")).toBeVisible();
	await expect(page.getByRole("region", { name: "新事项参与安排" })).toBeVisible();

	// Toggle collaboration mode in initiation panel between Lead and Board, verifying mode-specific controls.
	const boardModeBtn = page.getByRole("button", { name: "团队公告板 (Board)" });
	const leadModeBtn = page.getByRole("button", { name: "轻量主责" });
	await expect(leadModeBtn).toHaveAttribute("aria-pressed", "true");
	await page.getByRole("button", { name: "调整参与方式" }).click();
	await expect(page.getByLabel("新事项主责 AI")).toBeVisible();
	await expect(page.getByRole("group", { name: "可委托成员设置" })).toBeVisible();

	await boardModeBtn.click();
	await expect(boardModeBtn).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByText(/团队公告板 ·/)).toBeVisible();
	await expect(page.getByLabel("新事项交付总控 AI")).toBeVisible();
	await expect(page.getByRole("group", { name: "可委托成员设置" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "请 AI 决策阵型" })).toHaveCount(0);

	await leadModeBtn.click();
	await expect(leadModeBtn).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByRole("group", { name: "可委托成员设置" })).toBeVisible();

	// Navigate across secondary workbench views via the sidebar footer menu.
	const menuTrigger = page.getByRole("button", { name: "展开工作台与设置菜单" });
	await menuTrigger.click();
	await page.getByRole("menuitem", { name: "资料空间" }).click();
	await expect(page.getByRole("heading", { name: "资料空间", level: 1 })).toBeVisible();

	await menuTrigger.click();
	await page.getByRole("menuitem", { name: /AI 团队/ }).click();
	await expect(page.getByRole("heading", { name: "AI 团队", level: 1 })).toBeVisible();

	await menuTrigger.click();
	await page.getByRole("menuitem", { name: /^设置/ }).click();
	await expect(page.getByRole("heading", { name: "设置", level: 1 })).toBeVisible();

	// Create a no-LLM discussion matter via HTTP API, open it, and toggle Lead <-> Board in the L1 strip.
	const created = await page.request.post(`${activeServer.baseUrl}/api/matters`, {
		data: {
			mode: "discussion",
			title: "E2E 模式切换验证事项",
			prompt: "仅用于无模型模式切换验证",
			collaborationMode: "lead",
		},
	});
	expect(created.status()).toBe(201);
	const payload = (await created.json()) as { matter: { id: string } };
	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(payload.matter.id)}`);

	const strip = page.getByRole("region", { name: "公告板协作状态" });
	await expect(strip).toBeVisible();
	await expect(strip.getByText("当前为轻量主责模式（Lead）")).toBeVisible();
	await strip.getByRole("button", { name: "打开看板" }).click();
	const boardPane = page.getByRole("complementary", { name: "团队公告板面板" });
	await expect(boardPane.getByRole("tab", { name: /参与者/ })).toHaveAttribute("aria-selected", "true");
	await expect(boardPane.getByRole("region", { name: "参与者" })).toBeVisible();
	await boardPane.getByRole("button", { name: "关闭" }).click();

	await strip.getByRole("button", { name: "升级为 Board 团队交付" }).click();
	await expect(strip.getByRole("button", { name: "切回轻量主责" })).toBeVisible();
	await strip.getByRole("button", { name: "打开看板" }).click();
	await expect(boardPane.getByText("当前尚未组建公告板成员。")).toBeVisible();

	expect(pageErrors, `Unexpected uncaught page errors: ${pageErrors.map((e) => e.message).join("; ")}`).toEqual([]);
});

test("composer scope controls stay left-aligned on one desktop row and fit narrow screens", async ({ page }) => {
	const activeServer = server!;
	await page.setViewportSize({ width: 1440, height: 900 });
	const created = await page.request.post(`${activeServer.baseUrl}/api/matters`, {
		data: {
			mode: "discussion",
			title: "输入区作用域布局验证",
			prompt: "仅用于无模型布局验证",
			collaborationMode: "lead",
		},
	});
	expect(created.status()).toBe(201);
	const { matter } = (await created.json()) as { matter: { id: string } };
	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matter.id)}`);

	const composer = page.getByRole("region", { name: "统一输入与配置区" });
	const organization = page.getByLabel("所属组织");
	const workspace = page.getByLabel("项目仓库");
	const newMatter = page.getByRole("button", { name: "+ 新事项" });
	const [composerBox, orgBox, workspaceBox, newMatterBox] = await Promise.all([
		composer.boundingBox(),
		organization.boundingBox(),
		workspace.boundingBox(),
		newMatter.boundingBox(),
	]);
	if (!composerBox || !orgBox || !workspaceBox || !newMatterBox) throw new Error("Composer controls are not visible");
	const centerY = (box: { y: number; height: number }) => box.y + box.height / 2;
	expect(Math.abs(centerY(orgBox) - centerY(workspaceBox))).toBeLessThanOrEqual(2);
	expect(Math.abs(centerY(workspaceBox) - centerY(newMatterBox))).toBeLessThanOrEqual(2);
	expect(orgBox.x - composerBox.x).toBeLessThan(40);
	expect(workspaceBox.x).toBeGreaterThan(orgBox.x + orgBox.width);
	expect(newMatterBox.x).toBeGreaterThanOrEqual(workspaceBox.x + workspaceBox.width);
	expect(composerBox.x + composerBox.width - (newMatterBox.x + newMatterBox.width)).toBeLessThan(40);

	await page.setViewportSize({ width: 420, height: 840 });
	await expect(organization).toBeVisible();
	await expect(workspace).toBeVisible();
	await expect(newMatter).toBeVisible();
	expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
});

test("solo matters hide Lead/Board controls and reject Board transitions through the API", async ({ page }) => {
	const activeServer = server!;
	const created = await page.request.post(`${activeServer.baseUrl}/api/matters`, {
		data: {
			mode: "discussion",
			title: "Solo 单兵边界验证",
			prompt: "仅用于 Solo 展示与模式边界验证",
			preferredMemberId: "pi-default",
			collaborationMode: "lead",
		},
	});
	expect(created.status()).toBe(201);
	const { matter } = (await created.json()) as { matter: { id: string } };
	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matter.id)}`);
	await expect(page.getByRole("button", { name: "Pi Default", exact: true }).first()).toBeVisible();
	await expect(page.getByRole("region", { name: "公告板协作状态" })).toHaveCount(0);
	await expect(page.getByText("当前为轻量主责模式（Lead）")).toHaveCount(0);
	await expect(page.getByRole("button", { name: "升级为 Board 团队交付" })).toHaveCount(0);

	const patched = await page.request.patch(`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matter.id)}`, {
		data: { collaborationMode: "board", coordinatorMemberId: "pi-default" },
	});
	expect(patched.status()).toBe(409);
	const rejectedCreate = await page.request.post(`${activeServer.baseUrl}/api/matters`, {
		data: {
			mode: "discussion",
			title: "非法 Solo Board 事项",
			prompt: "不应创建",
			preferredMemberId: "pi-default",
			collaborationMode: "board",
			coordinatorMemberId: "pi-default",
		},
	});
	expect(rejectedCreate.status()).toBe(409);
});
