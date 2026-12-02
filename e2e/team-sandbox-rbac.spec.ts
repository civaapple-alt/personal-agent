import { expect, test } from "@playwright/test";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;

test.beforeEach(async () => {
	server = await startIsolatedPaServer({ authMode: "team-sandbox" });
});

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

async function signIn(page: import("@playwright/test").Page, baseUrl: string, email: string, password: string) {
	await page.goto(baseUrl);
	await expect(page.getByRole("heading", { name: "Personal Agent 团队工作台", level: 1 })).toBeVisible();
	await page.getByLabel("邮箱").fill(email);
	await page.getByLabel("密码").fill(password);
	await page.getByRole("button", { name: "登录进入工作台" }).click();
	await expect(page.getByRole("button", { name: "展开工作台与设置菜单" })).toBeVisible();
}

test("team sandbox enforces auth gate, multi-org Spaces isolation, and Project/Chat RBAC across roles (P-1005 S3)", async ({
	browser,
}) => {
	const activeServer = server!;
	const pageErrors: Error[] = [];

	// 1. org_owner (owner@alpha.local): sees Alpha & Beta Projects, Alpha Spaces, and can open Project right-pane Spaces.
	const ownerCtx = await browser.newContext();
	const ownerPage = await ownerCtx.newPage();
	ownerPage.on("pageerror", (error) => pageErrors.push(error));
	await signIn(ownerPage, activeServer.baseUrl, "owner@alpha.local", activeServer.sandboxPassword);

	const ownerProjectsRes = await ownerPage.request.get(`${activeServer.baseUrl}/api/projects`);
	expect(ownerProjectsRes.status()).toBe(200);
	const ownerProjects = ((await ownerProjectsRes.json()) as { projects: Array<{ id: string; name: string }> }).projects;
	const alphaProject = ownerProjects.find((p) => p.name === "Q4 发布计划与灰度架构");
	const betaProject = ownerProjects.find((p) => p.name === "Beta 开放平台网关");
	expect(alphaProject).toBeTruthy();
	expect(betaProject).toBeTruthy();

	const alphaDetailRes = await ownerPage.request.get(
		`${activeServer.baseUrl}/api/projects/${encodeURIComponent(alphaProject!.id)}`,
	);
	expect(alphaDetailRes.status()).toBe(200);
	const alphaDetail = (await alphaDetailRes.json()) as { chats: Array<{ id: string; chatRole: string }> };
	const alphaMainChatId = alphaDetail.chats.find((c) => c.chatRole === "main")!.id;

	await ownerPage.goto(`${activeServer.baseUrl}/#/projects/${encodeURIComponent(alphaProject!.id)}`);
	await expect(ownerPage.getByRole("heading", { name: "Q4 发布计划与灰度架构" })).toBeVisible();
	const ownerRightPane = ownerPage.getByLabel("Project 右侧协作与资料面板");
	await ownerRightPane.getByRole("button", { name: "资料空间" }).click();
	await expect(ownerRightPane.getByText("Q4 发布计划与架构方案")).toBeVisible();
	await ownerCtx.close();

	// 2. org_admin (admin@alpha.local): can access Alpha Project, denied Beta Project (403).
	const adminCtx = await browser.newContext();
	const adminPage = await adminCtx.newPage();
	adminPage.on("pageerror", (error) => pageErrors.push(error));
	await signIn(adminPage, activeServer.baseUrl, "admin@alpha.local", activeServer.sandboxPassword);
	const adminAlphaRes = await adminPage.request.get(
		`${activeServer.baseUrl}/api/projects/${encodeURIComponent(alphaProject!.id)}`,
	);
	expect(adminAlphaRes.status()).toBe(200);
	const adminBetaRes = await adminPage.request.get(
		`${activeServer.baseUrl}/api/projects/${encodeURIComponent(betaProject!.id)}`,
	);
	expect(adminBetaRes.status()).toBe(403);
	await adminCtx.close();

	// 3. org_member (member@alpha.local): can view Alpha Project, cannot invite members (403).
	const memberCtx = await browser.newContext();
	const memberPage = await memberCtx.newPage();
	memberPage.on("pageerror", (error) => pageErrors.push(error));
	await signIn(memberPage, activeServer.baseUrl, "member@alpha.local", activeServer.sandboxPassword);
	const memberAlphaRes = await memberPage.request.get(
		`${activeServer.baseUrl}/api/projects/${encodeURIComponent(alphaProject!.id)}`,
	);
	expect(memberAlphaRes.status()).toBe(200);
	const memberInviteRes = await memberPage.request.post(
		`${activeServer.baseUrl}/api/projects/${encodeURIComponent(alphaProject!.id)}/members`,
		{ data: { userId: "some-user", role: "viewer" } },
	);
	expect(memberInviteRes.status()).toBe(403);
	await memberCtx.close();

	// 4. org_viewer (viewer@alpha.local): sees Alpha Spaces (never Beta), reads Alpha Project, blocked (403) from executing messages.
	const viewerCtx = await browser.newContext();
	const viewerPage = await viewerCtx.newPage();
	viewerPage.on("pageerror", (error) => pageErrors.push(error));
	await signIn(viewerPage, activeServer.baseUrl, "viewer@alpha.local", activeServer.sandboxPassword);

	await viewerPage.goto(`${activeServer.baseUrl}/#/deliverables`);
	await expect(viewerPage.getByRole("button", { name: /^(文档|产物) Q4 发布计划与架构方案/ })).toBeVisible();
	await expect(viewerPage.getByText("Beta 开放平台接口规范")).toHaveCount(0);

	await viewerPage.goto(`${activeServer.baseUrl}/#/projects/${encodeURIComponent(alphaProject!.id)}`);
	await expect(viewerPage.getByRole("heading", { name: "Q4 发布计划与灰度架构" })).toBeVisible();

	// P-1010 S1: viewer role disables composer, attachments, send, and hides + Invite
	await expect(viewerPage.getByText(/当前为只读观察者（viewer）/)).toBeVisible();
	await expect(viewerPage.getByLabel("统一对话输入框")).toBeDisabled();
	await expect(viewerPage.getByRole("button", { name: "+ 附件" })).toBeDisabled();
	await expect(viewerPage.getByRole("button", { name: "发送" })).toBeDisabled();
	await expect(viewerPage.getByRole("button", { name: "+ Invite" })).toHaveCount(0);

	const deniedExec = await viewerPage.request.post(
		`${activeServer.baseUrl}/api/chats/${encodeURIComponent(alphaMainChatId)}/messages`,
		{ data: { prompt: "viewer should be denied" } },
	);
	expect(deniedExec.status()).toBe(403);
	await viewerCtx.close();

	// 5. super_admin (admin@sandbox.local): can access #/admin platform console.
	const superCtx = await browser.newContext();
	const superPage = await superCtx.newPage();
	superPage.on("pageerror", (error) => pageErrors.push(error));
	await signIn(superPage, activeServer.baseUrl, "admin@sandbox.local", activeServer.sandboxPassword);
	await superPage.goto(`${activeServer.baseUrl}/#/admin`);
	await expect(superPage.getByRole("heading", { name: /平台管理|超级管理员|管理台/ })).toBeVisible();
	await superCtx.close();

	expect(pageErrors, `Unexpected uncaught page errors: ${pageErrors.map((e) => e.message).join("; ")}`).toEqual([]);
});
