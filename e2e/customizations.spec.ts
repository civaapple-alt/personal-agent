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
	await page.goto(`${server!.baseUrl}/#/settings/skills`);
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
				piUserPackages: [
					{
						id: "git:github.com/civaapple-alt/pi-extensions",
						name: "pi-extensions",
						description: "Personal Pi extensions",
						path: "/tmp/pi-extensions",
					},
					{
						id: "git:github.com/backnotprop/pstack",
						name: "pstack",
						description: "Prompt stack",
						path: "/tmp/pstack",
					},
					{
						id: "npm:pi-web-access",
						name: "pi-web-access",
						description: "Search the public web",
						path: "/tmp/pi-web-access",
					},
				],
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

	const pluginsTab = page.getByRole("tab", { name: "插件" });
	const agentsTab = page.getByRole("tab", { name: "子智能体" });
	const commandsTab = page.getByRole("tab", { name: "命令" });
	const mcpTab = page.getByRole("tab", { name: "MCP" });

	await expect(pluginsTab).toHaveAttribute("aria-selected", "true");
	await expect(page.getByText("pi-extensions", { exact: true })).toBeVisible();
	await expect(page.getByText("pstack", { exact: true })).toBeVisible();
	await expect(page.getByText("pi-web-access", { exact: true })).toBeVisible();
	await expect(page.getByText("demo-pi-pack", { exact: true })).toHaveCount(0);
	await expect(page.getByText("space", { exact: true })).toHaveCount(0);
	await expect(page.getByText("scout", { exact: true })).toHaveCount(0);

	await agentsTab.click();
	await expect(page.getByText("scout", { exact: true })).toBeVisible();
	await expect(page.getByText("planner", { exact: true })).toBeVisible();
	await expect(page.getByText("worker", { exact: true })).toBeVisible();
	await expect(page.getByText("reviewer", { exact: true })).toBeVisible();

	await commandsTab.click();
	await expect(page.getByText("/skill:demo-skill", { exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { name: "pstack 1" })).toBeVisible();
	await expect(page.getByText("/ext-cmd", { exact: true })).toBeVisible();
	await expect(page.getByText("/prompt-cmd", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "复制 /skill:demo-skill" })).toBeVisible();

	await mcpTab.click();
	await expect(page.getByText(/没有可管理的 MCP 服务/)).toBeVisible();
	await expect(page.getByRole("button", { name: "新建子 Agent" })).toHaveCount(0);

	await agentsTab.click();
	await page.getByRole("button", { name: "新建子 Agent" }).click();
	await page.getByPlaceholder(/名称 slug/).fill("reviewer");
	await page.getByRole("button", { name: "创建" }).click();
	await expect(page.getByText(/保留内置名 reviewer 不可/)).toBeVisible();

	await page.getByPlaceholder(/名称 slug/).fill("flash-e2e");
	await page.getByPlaceholder(/一句话职责/).fill("E2E bounded worker");
	await page.getByRole("button", { name: "创建" }).click();
	await expect(page.getByText("flash-e2e", { exact: true })).toBeVisible();

	const searchInput = page.getByPlaceholder("搜索插件、技能、MCP…");
	await searchInput.fill("flash-e2e");
	await expect(page.getByText("flash-e2e", { exact: true })).toBeVisible();
	await expect(page.getByText("scout", { exact: true })).toHaveCount(0);

	await page.getByRole("button", { name: "删除" }).click();
	await expect(page.getByText("flash-e2e", { exact: true })).toHaveCount(0);

	let codeReviewEnabled = true;
	await page.route("**/api/admin/runtime/local-resources**", async (route) => {
		if (route.request().method() === "DELETE") {
			codeReviewEnabled = false;
			await route.fulfill({
				status: 200,
				json: {
					id: "code-review",
					name: "code-review",
					description: "Review a change",
					enabled: false,
					available: true,
				},
			});
			return;
		}
		if (route.request().method() !== "GET") {
			await route.continue();
			return;
		}
		if (route.request().url().includes("/detail")) {
			await route.fulfill({
				status: 200,
				json: {
					id: "code-review",
					name: "code-review",
					description: "Review a change",
					enabled: codeReviewEnabled,
					available: true,
					groups: [
						{ id: "skills", title: "技能", items: [{ name: "review-pr", description: "Review a pull request" }] },
						{
							id: "agents",
							title: "子智能体",
							items: [{ name: "reviewer", description: "Reads the diff", occupiedBy: "early-plugin" }],
						},
					],
				},
			});
			return;
		}
		await route.fulfill({
			status: 200,
			json: {
				markets: [
					{
						id: "claude-plugins-official",
						name: "Claude Plugins Official",
						source: "/notes/claude-plugins-official",
						items: [
							{ id: "code-review", name: "code-review", description: "Review a change", enabled: codeReviewEnabled, available: true },
							{ id: "commit", name: "commit", description: "Commit the work", enabled: false, available: true },
							{ id: "clean-gone", name: "clean-gone", description: "Remove gone branches", enabled: false, available: true },
							{ id: "code-simplifier", name: "code-simplifier", description: "Simplify code", enabled: true, available: true },
							{ id: "skill-creator", name: "skill-creator", description: "Create a skill", enabled: false, available: true },
						],
					},
				],
			},
		});
	});
	await searchInput.fill("");
	await page.getByRole("button", { name: "浏览市场" }).click();
	await expect(page.getByRole("heading", { name: "Claude Plugins Official" })).toBeVisible();
	await expect(page.getByRole("button", { name: "取消 code-review" })).toBeEnabled();
	await expect(page.getByRole("button", { name: "添加 commit" })).toBeEnabled();
	await page.getByRole("button", { name: "code-review Review a change" }).click();
	await expect(page.getByText("Claude Plugins Official", { exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { name: "技能 1" })).toBeVisible();
	await page.getByRole("button", { name: "取消 code-review" }).click();
	await expect(page.getByRole("button", { name: "添加" })).toBeVisible();
	await expect(page.getByText("review-pr", { exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { name: "子智能体 1" })).toBeVisible();
	await expect(page.getByText("已被 early-plugin 占用")).toBeVisible();
	await page.goBack();
	await expect(page.getByRole("heading", { name: "Claude Plugins Official" })).toBeVisible();
	await expect(page.getByRole("button", { name: "再显示 1 个" })).toBeVisible();
	await page.getByRole("button", { name: "+ 添加市场" }).click();
	await page.getByRole("button", { name: "从磁盘导入" }).click();
	await expect(page.getByRole("heading", { name: "管理市场" })).toBeVisible();
	await expect(page.getByLabel("本地目录")).toBeVisible();
	await page.getByRole("button", { name: "返回市场" }).click();
	await expect(page.getByRole("heading", { name: "Claude Plugins Official" })).toBeVisible();

	expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join("; ")}`).toEqual([]);
});
