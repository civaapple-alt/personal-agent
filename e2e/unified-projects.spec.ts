import { expect, test } from "@playwright/test";
import { startIsolatedPaServer } from "./fixtures/server.ts";

test.describe("0.10.0 Unified Projects, Repositories, and / Pi command menu (P-1004-F2)", () => {
	test("creates Project from Sidebar, opens Main multi-Tab + Invite modal + collapsible Agents strip + / command menu", async ({
		page,
	}) => {
		const srv = await startIsolatedPaServer();
		try {
			await page.goto(srv.baseUrl);

			// 1. Sidebar displays Projects and Repositories containers
			const projectsSection = page.getByRole("region", { name: "Projects 容器" });
			const reposSection = page.getByRole("region", { name: "Repositories 容器" });
			await expect(projectsSection).toBeVisible();
			await expect(reposSection).toBeVisible();

			// 2. Create a Project inline via "+ Create Project"
			await projectsSection.getByRole("button", { name: "+ Create Project" }).click();
			await projectsSection.getByLabel("新 Project 名称").fill("Alpha 统一协同");
			await projectsSection.getByRole("button", { name: "创建" }).click();

			// 3. Project view renders header, top Main tab, + Invite button, collapsible Agents strip, and pure-observation pane
			await expect(page.getByRole("heading", { name: "Alpha 统一协同" })).toBeVisible();
			const agentTablist = page.getByRole("tablist", { name: "Project Agent 视图" });
			await expect(agentTablist.getByRole("tab", { name: "Main" })).toHaveAttribute("aria-selected", "true");

			// 4. Collapsible Agents strip toggles cleanly
			const agentsStrip = page.getByLabel("活跃 Agents 状态条");
			await expect(agentsStrip).toBeVisible();
			await agentsStrip.getByRole("button").first().click();
			await expect(agentsStrip).toContainText("尚未拉起子 Agent");

			// 5. + Invite modal opens and adds a collaborator
			await page.getByRole("button", { name: "+ Invite" }).click();
			const dialog = page.getByRole("dialog");
			await expect(dialog).toBeVisible();
			await dialog.getByLabel("用户 ID").fill("user-bob");
			await dialog.getByRole("button", { name: "确认邀请" }).click();
			await expect(dialog).toBeHidden();
			await expect(page.getByText("2 位协作者")).toBeVisible();

			// 6. Pure-observation right pane has zero manual pause/model-swap/retire buttons
			const rightPane = page.getByLabel("Project 纯观察活动面板");
			await expect(rightPane).toBeVisible();
			await expect(rightPane.getByRole("button", { name: "暂停" })).toHaveCount(0);
			await expect(rightPane.getByRole("button", { name: "切换模型" })).toHaveCount(0);
			await expect(rightPane.getByRole("button", { name: "退场" })).toHaveCount(0);

			// 7. Typing "/" in composer opens the Pi native command menu backed by /api/pi/commands
			const composer = page.getByLabel("统一对话输入框");
			await composer.fill("/");
			const slashMenu = page.getByRole("listbox", { name: "Pi 原生命令" });
			await expect(slashMenu).toBeVisible();
			await composer.press("Escape");
			await expect(slashMenu).toBeHidden();
		} finally {
			await srv.stop();
		}
	});
});
