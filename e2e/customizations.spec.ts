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

test("Skill browser previews files without offering retired trust controls", async ({ page }) => {
	await page.route("**/api/skills", async (route) => {
		await route.fulfill({
			status: 200,
			json: {
				skills: [{ scope: "global", scopeId: "", scopeLabel: "平台全局", name: "review-check", description: "Review changes", filePath: "/skills/review-check/SKILL.md", scripts: [] }],
				piNativeSkills: [],
			},
		});
	});
	await page.route("**/api/skills/detail?**", async (route) => {
		await route.fulfill({ status: 200, json: { detail: { scope: "global", scopeId: "", name: "review-check", filePath: "/skills/review-check/SKILL.md", content: "# Review Check", scripts: [] } } });
	});
	await page.goto(`${server!.baseUrl}/#/customizations`);
	await page.getByRole("button", { name: "技能浏览" }).click();
	await expect(page.getByText("review-check", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: /自主执行|执行前确认|停用脚本/ })).toHaveCount(0);
	await page.getByRole("button", { name: "查看 SKILL.md" }).click();
	await expect(page.getByRole("dialog").getByText("Review Check")).toBeVisible();
});

test("CustomizationsView lists 4 collapsible groups, filters via search, creates/deletes custom AgentProfile, and blocks builtin hijacking", async ({
	page,
}) => {
	const activeServer = server!;
	const pageErrors: Error[] = [];
	page.on("pageerror", (error) => pageErrors.push(error));

	await page.goto(`${activeServer.baseUrl}/#/customizations`);
	await expect(page.getByRole("heading", { name: "Customizations", level: 1 })).toBeVisible();

	// 4 collapsible counted sections are visible.
	const agentsToggle = page.getByRole("button", { name: /Custom Agents/ });
	const skillsToggle = page.getByRole("button", { name: /Skills & Rules/ });
	const extensionsToggle = page.getByRole("button", { name: /Pi Extensions/ });
	const mcpToggle = page.getByRole("button", { name: /MCP Servers/ });

	await expect(agentsToggle).toBeVisible();
	await expect(skillsToggle).toBeVisible();
	await expect(extensionsToggle).toBeVisible();
	await expect(mcpToggle).toBeVisible();

	// Builtin 4 profiles are loaded.
	await expect(page.getByText("scout", { exact: true })).toBeVisible();
	await expect(page.getByText("planner", { exact: true })).toBeVisible();
	await expect(page.getByText("worker", { exact: true })).toBeVisible();
	await expect(page.getByText("reviewer", { exact: true })).toBeVisible();

	// Collapsing and expanding Custom Agents works.
	await agentsToggle.click();
	await expect(agentsToggle).toHaveAttribute("aria-expanded", "false");
	await expect(page.getByText("scout", { exact: true })).toHaveCount(0);
	await agentsToggle.click();
	await expect(agentsToggle).toHaveAttribute("aria-expanded", "true");
	await expect(page.getByText("scout", { exact: true })).toBeVisible();

	// Attempt to hijack reserved builtin name "reviewer" -> rejected with error banner.
	await page.getByRole("button", { name: "+ 新建 Agent" }).click();
	await page.getByPlaceholder(/名称 slug/).fill("reviewer");
	await page.getByRole("button", { name: "创建" }).click();
	await expect(page.getByText(/保留内置名 reviewer 不可/)).toBeVisible();

	// Create a valid custom AgentProfile -> appears in list and can be deleted.
	await page.getByPlaceholder(/名称 slug/).fill("flash-e2e");
	await page.getByPlaceholder(/一句话职责/).fill("E2E bounded worker");
	await page.getByRole("button", { name: "创建" }).click();
	await expect(page.getByText("flash-e2e", { exact: true })).toBeVisible();

	// Global search filters down to flash-e2e.
	const searchInput = page.getByPlaceholder(/搜索扩展、Skill/);
	await searchInput.fill("flash-e2e");
	await expect(page.getByText("flash-e2e", { exact: true })).toBeVisible();
	await expect(page.getByText("scout", { exact: true })).toHaveCount(0);

	// Delete the custom profile.
	await page.getByRole("button", { name: "删除" }).click();
	await expect(page.getByText("flash-e2e", { exact: true })).toHaveCount(0);

	expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join("; ")}`).toEqual([]);
});
