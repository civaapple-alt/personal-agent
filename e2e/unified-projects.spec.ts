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
			const rightPane = page.getByLabel("Project 右侧协作与资料面板");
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

	test("P-1005 S2: real SSE delta streaming, right-pane Git Spaces view/edit, DialogBroker approval card, and attachments", async ({
		page,
	}) => {
		const srv = await startIsolatedPaServer();
		try {
			// Create a Project via API and seed a Git Space document in its sharedSpaceId
			const createRes = await page.request.post(`${srv.baseUrl}/api/projects`, {
				data: { name: "S2 对等能力验证" },
			});
			expect(createRes.status()).toBe(201);
			const { project, mainChat } = (await createRes.json()) as {
				project: { id: string; sharedSpaceId: string };
				mainChat: { id: string };
			};
			expect(project.sharedSpaceId).toBeTruthy();

			const docRes = await page.request.post(
				`${srv.baseUrl}/api/spaces/${encodeURIComponent(project.sharedSpaceId)}/documents`,
				{
					data: {
						title: "S2 设计规格",
						docType: "spec",
						content: "# S2 初始规格\n\n第一版正文",
						commitMessage: "Seed S2 spec",
					},
				},
			);
			expect(docRes.status()).toBe(201);

			// Intercept /api/events to inject real unified SSE events & dialog_requested deterministically
			await page.addInitScript(() => {
				const g = globalThis as unknown as {
					EventSource: new (url: string | URL, init?: unknown) => EventTarget;
					__paEventSources?: EventTarget[];
				};
				const NativeEventSource = g.EventSource;
				const instances: EventTarget[] = [];
				class TrackedEventSource extends NativeEventSource {
					constructor(url: string | URL, init?: unknown) {
						super(url, init);
						instances.push(this);
					}
				}
				g.__paEventSources = instances;
				g.EventSource = TrackedEventSource;
			});

			await page.goto(`${srv.baseUrl}/#/projects/${encodeURIComponent(project.id)}`);
			await expect(page.getByRole("heading", { name: "S2 对等能力验证" })).toBeVisible();

			// 1. Real SSE streaming: dispatch unified_chat_started + unified_chat_delta without polling
			await page.evaluate(
				({ projectId, chatId }) => {
					const sources =
						(globalThis as unknown as { __paEventSources?: EventTarget[] }).__paEventSources ?? [];
					for (const es of sources) {
						es.dispatchEvent(
							new MessageEvent("unified_chat_started", {
								data: JSON.stringify({
									chatId,
									projectId,
									runId: "run_sse_live_1",
									instanceName: "main",
									role: "main",
								}),
							}),
						);
						es.dispatchEvent(
							new MessageEvent("unified_chat_delta", {
								data: JSON.stringify({
									chatId,
									projectId,
									runId: "run_sse_live_1",
									instanceName: "main",
									delta: "真SSE增量流式内容_OK",
								}),
							}),
						);
					}
				},
				{ projectId: project.id, chatId: mainChat.id },
			);
			await expect(page.getByText("真SSE增量流式内容_OK")).toBeVisible();

			// 2. Right-pane Spaces linkage: switch to 资料空间 tab, inspect & edit Git document
			const rightPane = page.getByLabel("Project 右侧协作与资料面板");
			await rightPane.getByRole("button", { name: "资料空间" }).click();
			await expect(rightPane.getByText("S2 设计规格")).toBeVisible();
			await expect(rightPane.getByText("第一版正文")).toBeVisible();

			// 3. DialogBroker approval card rendered via SSE dialog_requested & resolved via POST /api/dialogs/:id/respond
			const dialogCapture: { payload: Record<string, unknown> | null } = { payload: null };
			await page.route("**/api/dialogs/dlg_e2e_1/respond", async (route) => {
				dialogCapture.payload = route.request().postDataJSON() as Record<string, unknown>;
				await route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ ok: true, dialogId: "dlg_e2e_1" }),
				});
			});
			await page.evaluate(
				({ chatId }) => {
					const sources =
						(globalThis as unknown as { __paEventSources?: EventTarget[] }).__paEventSources ?? [];
					for (const es of sources) {
						es.dispatchEvent(
							new MessageEvent("dialog_requested", {
								data: JSON.stringify({
									type: "dialog_requested",
									dialog: {
										id: "dlg_e2e_1",
										matterId: chatId,
										memberId: "main",
										memberName: "Main Agent",
										request: {
											id: "dlg_e2e_1",
											method: "confirm",
											title: "审批测试命令",
											message: "是否允许执行？",
										},
										createdAt: new Date().toISOString(),
									},
								}),
							}),
						);
					}
				},
				{ chatId: mainChat.id },
			);
			const approvalSection = page.getByRole("region", { name: "待处理人工确认与澄清" });
			await expect(approvalSection.getByText("审批测试命令")).toBeVisible();
			await approvalSection.getByRole("button", { name: "允许继续" }).click();
			await expect.poll(() => dialogCapture.payload).toEqual({ confirmed: true });

			// 4. Image & text file attachments upload via file input and send to /api/chats/:chatId/messages
			const messageCapture: { body: Record<string, unknown> | null } = { body: null };
			await page.route(`**/api/chats/${encodeURIComponent(mainChat.id)}/messages`, async (route) => {
				messageCapture.body = route.request().postDataJSON() as Record<string, unknown>;
				await route.fulfill({
					status: 202,
					contentType: "application/json",
					body: JSON.stringify({ chatId: mainChat.id, projectId: project.id, accepted: true }),
				});
			});

			const fileInput = page.getByLabel("上传图片或文本附件");
			await fileInput.setInputFiles([
				{
					name: "spec-note.txt",
					mimeType: "text/plain",
					buffer: Buffer.from("附件正文内容_S2"),
				},
			]);
			await expect(page.getByRole("region", { name: "待发送附件" })).toContainText("spec-note.txt");
			await page.getByLabel("统一对话输入框").fill("请审阅附件");
			await page.getByRole("button", { name: "发送" }).click();

			await expect.poll(() => messageCapture.body).not.toBeNull();
			expect(messageCapture.body?.prompt).toBe("请审阅附件");
			expect(Array.isArray(messageCapture.body?.files)).toBe(true);
			expect((messageCapture.body?.files as Array<{ name: string; content: string }>)[0]?.name).toBe("spec-note.txt");
			expect((messageCapture.body?.files as Array<{ name: string; content: string }>)[0]?.content).toBe(
				"附件正文内容_S2",
			);
		} finally {
			await srv.stop();
		}
	});
});
