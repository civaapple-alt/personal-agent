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
				skills: [
					{
						scope: "global",
						scopeId: "",
						scopeLabel: "平台全局",
						name: "review-check",
						description: "Review changes",
						filePath: "/skills/review-check/SKILL.md",
						scripts: [],
					},
				],
				piNativeSkills: [],
			},
		});
	});
	await page.route("**/api/skills/detail?**", async (route) => {
		await route.fulfill({
			status: 200,
			json: {
				detail: {
					scope: "global",
					scopeId: "",
					name: "review-check",
					filePath: "/skills/review-check/SKILL.md",
					content: "# Review Check",
					scripts: [],
				},
			},
		});
	});
	await page.goto(`${server!.baseUrl}/#/customizations`);
	await page.getByRole("button", { name: "技能浏览" }).click();
	await expect(page.getByRole("heading", { name: "技能", level: 1 })).toBeVisible();
	// Layered nav defaults to the first leaf (often an empty workspace scope); open the mocked global skill.
	await page.getByRole("button", { name: /平台全局/ }).click();
	await expect(page.getByText("review-check", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: /自主执行|执行前确认|停用脚本/ })).toHaveCount(0);
	await page.getByRole("button", { name: "查看 SKILL.md" }).click();
	await expect(page.getByRole("dialog").getByText("Review Check")).toBeVisible();
});

test("CustomizationsView lists agents, pi install plugins, and Composer slash sections; creates/deletes custom AgentProfile", async ({
	page,
}) => {
	const activeServer = server!;
	const pageErrors: Error[] = [];
	page.on("pageerror", (error) => pageErrors.push(error));

	await page.route("**/api/runtime", async (route) => {
		await route.fulfill({
			status: 200,
			json: {
				base: {
					name: "pi",
					executable: "pi",
					transport: "rpc",
					available: true,
					version: "0.0.0",
					probeError: null,
					nodeVersion: "v22",
					platform: "darwin",
					pathsRedacted: false,
					sessionMode: "persisted",
				},
				extensions: [
					{
						id: "pkg-demo",
						name: "demo-pi-pack",
						sourceKind: "pi_package",
						status: "active",
						entryPath: null,
						fileStatus: "ok",
						scopeSummary: "",
						description: "Mock pi install package",
						registeredTools: ["demo_tool"],
						hooks: [],
						declaredByRoles: [],
						mcpServers: [],
					},
					{
						id: "builtin-space",
						name: "space",
						sourceKind: "builtin",
						status: "active",
						entryPath: null,
						fileStatus: "ok",
						scopeSummary: "",
						description: "Should not appear under pi install",
						registeredTools: [],
						hooks: [],
						declaredByRoles: [],
						mcpServers: [],
					},
				],
				isolationModes: [],
				configSections: [],
			},
		});
	});

	await page.route("**/api/pi/commands**", async (route) => {
		await route.fulfill({
			status: 200,
			json: {
				commands: [
					{
						name: "skill:demo-skill",
						description: "Demo skill command",
						source: "skill",
						scope: "user",
						origin: "package",
						filePath: "/Users/cch/.pi/agent/git/github.com/backnotprop/pstack/skills/demo-skill/SKILL.md",
					},
					{
						name: "ext-cmd",
						description: "Demo extension command",
						source: "extension",
						scope: "user",
						origin: "top-level",
						filePath: null,
					},
					{
						name: "prompt-cmd",
						description: "Demo prompt command",
						source: "prompt",
						scope: "user",
						origin: "top-level",
						filePath: null,
					},
				],
			},
		});
	});

	await page.goto(`${activeServer.baseUrl}/#/customizations`);
	await expect(page.getByRole("heading", { name: "Customizations", level: 1 })).toBeVisible();

	const agentsToggle = page.getByRole("button", { name: /Custom Agents/ });
	const packagesToggle = page.getByRole("button", { name: /pi install 插件/ });
	const skillCmdToggle = page.getByRole("button", { name: /Composer \/ · skill/ });
	const extensionCmdToggle = page.getByRole("button", { name: /Composer \/ · extension/ });
	const promptCmdToggle = page.getByRole("button", { name: /Composer \/ · prompt/ });

	await expect(agentsToggle).toBeVisible();
	await expect(packagesToggle).toBeVisible();
	await expect(skillCmdToggle).toBeVisible();
	await expect(extensionCmdToggle).toBeVisible();
	await expect(promptCmdToggle).toBeVisible();

	await expect(page.getByRole("button", { name: /Skills & Rules/ })).toHaveCount(0);
	await expect(page.getByRole("button", { name: /MCP Servers/ })).toHaveCount(0);

	await expect(page.getByText("scout", { exact: true })).toBeVisible();
	await expect(page.getByText("planner", { exact: true })).toBeVisible();
	await expect(page.getByText("worker", { exact: true })).toBeVisible();
	await expect(page.getByText("reviewer", { exact: true })).toBeVisible();

	await expect(page.getByText("demo-pi-pack", { exact: true })).toBeVisible();
	await expect(page.getByText("space", { exact: true })).toHaveCount(0);

	await expect(page.getByText("/skill:demo-skill", { exact: true })).toBeVisible();
	await expect(page.getByText("Pi 包 · pstack", { exact: true })).toBeVisible();
	await expect(page.getByText("/ext-cmd", { exact: true })).toBeVisible();
	await expect(page.getByText("/prompt-cmd", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "复制 /skill:demo-skill" })).toBeVisible();

	await agentsToggle.click();
	await expect(agentsToggle).toHaveAttribute("aria-expanded", "false");
	await expect(page.getByText("scout", { exact: true })).toHaveCount(0);
	await agentsToggle.click();
	await expect(agentsToggle).toHaveAttribute("aria-expanded", "true");
	await expect(page.getByText("scout", { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "+ 新建 Agent" }).click();
	await page.getByPlaceholder(/名称 slug/).fill("reviewer");
	await page.getByRole("button", { name: "创建" }).click();
	await expect(page.getByText(/保留内置名 reviewer 不可/)).toBeVisible();

	await page.getByPlaceholder(/名称 slug/).fill("flash-e2e");
	await page.getByPlaceholder(/一句话职责/).fill("E2E bounded worker");
	await page.getByRole("button", { name: "创建" }).click();
	await expect(page.getByText("flash-e2e", { exact: true })).toBeVisible();

	const searchInput = page.getByPlaceholder(/搜索 Agent、pi install/);
	await searchInput.fill("flash-e2e");
	await expect(page.getByText("flash-e2e", { exact: true })).toBeVisible();
	await expect(page.getByText("scout", { exact: true })).toHaveCount(0);

	await page.getByRole("button", { name: "删除" }).click();
	await expect(page.getByText("flash-e2e", { exact: true })).toHaveCount(0);

	expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join("; ")}`).toEqual([]);
});
