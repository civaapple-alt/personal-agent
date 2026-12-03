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

			// 2. Create a Project via modal dialog
			await projectsSection.getByRole("button", { name: "+ Create Project" }).click();
			const createDialog = page.getByRole("dialog", { name: "创建 Project" });
			await expect(createDialog).toBeVisible();
			await createDialog.getByLabel("Project 名称").fill("Alpha 统一协同");
			await createDialog.getByRole("button", { name: "创建", exact: true }).click();
			await expect(createDialog).toBeHidden();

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
						docType: "docs",
						content: "# S2 初始规格\n\n第一版正文",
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
			await expect(page.getByRole("article").getByText("真SSE增量流式内容_OK")).toBeVisible();

			// 2. Right-pane Spaces linkage: switch to 资料空间 tab, click doc to open dedicated file tab, and verify drag-resize persists across reload
			const rightPane = page.getByLabel("Project 右侧协作与资料面板");
			await rightPane.getByRole("button", { name: "资料空间" }).click();
			await expect(rightPane.getByText("S2 设计规格")).toBeVisible();
			await rightPane.getByRole("button", { name: /S2 设计规格/ }).click();
			await expect(rightPane.getByText("第一版正文")).toBeVisible();
			await expect(rightPane.getByRole("button", { name: "关闭 S2 设计规格" })).toBeVisible();

			const resizer = page.getByTestId("right-pane-resizer");
			const box = await resizer.boundingBox();
			expect(box).toBeTruthy();
			const beforeBox = await rightPane.boundingBox();
			expect(beforeBox).toBeTruthy();
			await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
			await page.mouse.down();
			await page.mouse.move(box!.x - 100, box!.y + box!.height / 2, { steps: 5 });
			await page.mouse.up();
			const afterBox = await rightPane.boundingBox();
			expect(afterBox).toBeTruthy();
			expect(afterBox!.width).toBeGreaterThan(beforeBox!.width + 60);

			await page.reload();
			await expect(page.getByRole("heading", { name: "S2 对等能力验证" })).toBeVisible();
			const persistedBox = await page.getByLabel("Project 右侧协作与资料面板").boundingBox();
			expect(persistedBox).toBeTruthy();
			expect(Math.abs(persistedBox!.width - afterBox!.width)).toBeLessThanOrEqual(4);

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
			dialogCapture.payload = null;
			await approvalSection.getByRole("button", { name: "取消", exact: true }).click();
			await expect.poll(() => dialogCapture.payload).toEqual({ cancelled: true });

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

	test("P-1005 S3: default home & + New Chat use UnifiedProjectView, WorkspacesView has no matters, SSE reconnect & hard-kill recovery show interrupted TaskRun + actualModel", async ({
		page,
	}) => {
		const { mkdtempSync, rmSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const { openPersonalAgentDatabase } = await import("@pa/server");
		const persistentRunDir = mkdtempSync(join(tmpdir(), "pa-s3-recovery-"));
		let firstServer = await startIsolatedPaServer({ persistentRunDir });
		let restartedServer: Awaited<ReturnType<typeof startIsolatedPaServer>> | undefined;
		try {
			// 1. Default home (#/) lands directly on UnifiedProjectView ("新对话" / "Main Agent")
			await page.goto(firstServer.baseUrl);
			await expect(page.getByRole("heading", { name: "新对话", level: 1 })).toBeVisible();
			await expect(page.getByLabel("统一对话输入框")).toBeVisible();

			// 2. WorkspacesView (#/workspaces) renders without legacy matters activity section
			await page.goto(`${firstServer.baseUrl}/#/workspaces`);
			await expect(page.getByRole("heading", { name: "工作区", level: 1 })).toBeVisible();
			await expect(page.getByText("关联事项动态")).toHaveCount(0);

			// 3. Create a Project and seed an in-flight `running` TaskRun with partial output & actualModel, then killHard()
			const createRes = await page.request.post(`${firstServer.baseUrl}/api/projects`, {
				data: { name: "S3 强杀恢复与模型记录" },
			});
			expect(createRes.status()).toBe(201);
			const { project, mainChat } = (await createRes.json()) as {
				project: { id: string };
				mainChat: { id: string };
			};

			const db = openPersonalAgentDatabase(firstServer.dbPath);
			const now = new Date().toISOString();
			db.prepare(
				`INSERT INTO task_runs (
					id, chat_id, project_id, parent_run_id, instance_name, profile_id, tools_json, status,
					initiator_user_id, trigger_post_no, requested_model_json, actual_model_json, pi_session_file,
					output_text, error_message, started_at, ended_at, created_at
				) VALUES (?, ?, ?, NULL, 'main', NULL, '["read"]', 'running', 'local-owner', NULL, NULL, ?, ?, ?, NULL, ?, NULL, ?)`,
			).run(
				"run_s3_kill_1",
				mainChat.id,
				project.id,
				JSON.stringify({ provider: "openai", model: "gpt-5-mini", thinkingLevel: "low" }),
				"/tmp/s3-recovery-main.jsonl",
				"强杀前保留的半截正文",
				now,
				now,
			);
			db.close();

			await firstServer.killHard();
			restartedServer = await startIsolatedPaServer({ persistentRunDir });

			// 4. After restart on same DB, UnifiedChatRuntime recovers the running TaskRun to `interrupted` with actualModel preserved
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

			await page.goto(`${restartedServer.baseUrl}/#/projects/${encodeURIComponent(project.id)}`);
			await expect(page.getByRole("heading", { name: "S3 强杀恢复与模型记录" })).toBeVisible();
			const runCard = page.getByRole("article").first();
			await expect(runCard.getByText("interrupted")).toBeVisible();
			await expect(runCard.getByText("openai/gpt-5-mini (low)")).toBeVisible();
			await expect(runCard.getByText("强杀前保留的半截正文")).toBeVisible();

			// 5. SSE reconnect (`connected` dispatched after initial connect) triggers automatic snapshot refresh
			let runsFetchCount = 0;
			await page.route(`**/api/projects/${encodeURIComponent(project.id)}/runs`, async (route) => {
				runsFetchCount += 1;
				await route.continue();
			});
			await page.evaluate(() => {
				const sources =
					(globalThis as unknown as { __paEventSources?: EventTarget[] }).__paEventSources ?? [];
				for (const es of sources) {
					es.dispatchEvent(new MessageEvent("connected", { data: JSON.stringify({ ok: true }) }));
				}
			});
			await expect.poll(() => runsFetchCount).toBeGreaterThan(0);

			// 6. Clicking Sidebar "+ New Chat" navigates back to unified new-chat stage
			await page.getByRole("button", { name: "+ New Chat" }).click();
			await expect(page.getByRole("heading", { name: "新对话", level: 1 })).toBeVisible();
		} finally {
			await restartedServer?.stop();
			rmSync(persistentRunDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
		}
	});

	test("P-1008 S3: right-pane read-only Specs tree, Markdown preview, refresh, and cold-start setup button", async ({
		page,
	}) => {
		const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const repoDir = mkdtempSync(join(tmpdir(), "pa-e2e-specs-repo-"));
		const srv = await startIsolatedPaServer();
		try {
			// 1. Create a workspace pointing to an empty code repo (no specs yet) and bind a project chat to it
			const wsRes = await page.request.post(`${srv.baseUrl}/api/workspaces`, {
				data: { name: "Specs Demo Repo", repoPath: repoDir },
			});
			expect(wsRes.status()).toBe(201);
			const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

			const projRes = await page.request.post(`${srv.baseUrl}/api/projects`, {
				data: { name: "P-1008 S3 Specs 验证" },
			});
			expect(projRes.status()).toBe(201);
			const { project } = (await projRes.json()) as { project: { id: string } };

			const chatRes = await page.request.post(`${srv.baseUrl}/api/chats`, {
				data: {
					projectId: project.id,
					workspaceId: workspace.id,
					chatRole: "subagent",
					instanceName: "scout-specs",
					title: "绑定仓库对话",
				},
			});
			expect(chatRes.status()).toBe(201);

			// Intercept message POST to verify one-click /skill:pa-setting-up-a-project trigger without invoking a real model
			const sentPrompts: string[] = [];
			await page.route("**/api/chats/*/messages", async (route) => {
				const payload = route.request().postDataJSON() as { prompt?: string };
				if (payload?.prompt) sentPrompts.push(payload.prompt);
				await route.fulfill({
					status: 202,
					contentType: "application/json",
					body: JSON.stringify({ accepted: true }),
				});
			});

			await page.goto(`${srv.baseUrl}/#/projects/${encodeURIComponent(project.id)}`);
			const rightPane = page.getByLabel("Project 右侧协作与资料面板");
			await expect(rightPane).toBeVisible();

			// 2. Switch to Specs tab -> cold-start empty state with /skill:pa-setting-up-a-project button
			await rightPane.getByRole("button", { name: "Specs" }).click();
			await expect(rightPane.getByText("当前工作区尚无持久 Spec")).toBeVisible();
			const setupBtn = rightPane.getByRole("button", { name: /pa-setting-up-a-project/ });
			await expect(setupBtn).toBeVisible();
			await setupBtn.click();
			await expect.poll(() => sentPrompts).toContain("/skill:pa-setting-up-a-project");

			// 3. Seed durable specs on disk, click manual refresh -> hierarchical tree renders
			mkdirSync(join(repoDir, "packages/engine"), { recursive: true });
			writeFileSync(
				join(repoDir, "goal-and-requirements.md"),
				"---\nid: goal\ntype: goal-and-requirements\nstatus: active\ntitle: Demo Goal\n---\n\n# Demo Goal\n\nDurable product intent.\n",
			);
			writeFileSync(
				join(repoDir, "packages/engine/SPEC.md"),
				"---\nid: module-engine\ntype: module-design\nstatus: active\ntitle: Engine Module\nparent: goal\n---\n\n## Responsibility\n\nOwns the core engine.\n",
			);

			await rightPane.getByRole("button", { name: "刷新" }).click();
			await expect(rightPane.getByText("Demo Goal", { exact: true })).toBeVisible();
			await expect(rightPane.getByText("MAIN SPEC", { exact: true })).toBeVisible();
			await expect(rightPane.getByText("Engine Module", { exact: true })).toBeVisible();
			await expect(rightPane.getByText("MODULE", { exact: true })).toBeVisible();

			// 4. Click Engine Module -> read-only Markdown preview renders with zero write buttons
			await rightPane.getByRole("button", { name: /Engine Module/ }).click();
			await expect(rightPane.getByText("Owns the core engine.")).toBeVisible();
			await expect(rightPane.getByRole("button", { name: /Mark Active|编辑|保存/ })).toHaveCount(0);
		} finally {
			await srv.stop();
			rmSync(repoDir, { recursive: true, force: true });
		}
	});

	test("P-1010 S3: TaskRun activity pane replaces Board post feed, live @agent & Space links, artifact summary card, workspace anchor, sidebar subagents, and direct subagent send", async ({
		page,
	}) => {
		const { mkdtempSync, rmSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const { openPersonalAgentDatabase } = await import("@pa/server");
		const repoDir = mkdtempSync(join(tmpdir(), "pa-e2e-s3-repo-"));
		const srv = await startIsolatedPaServer();
		try {
			// 1. Create workspace, project, subagent chat, and Space artifact document
			const wsRes = await page.request.post(`${srv.baseUrl}/api/workspaces`, {
				data: { name: "S3 Repo", repoPath: repoDir, defaultBranch: "main" },
			});
			expect(wsRes.status()).toBe(201);
			const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

			const projRes = await page.request.post(`${srv.baseUrl}/api/projects`, {
				data: { name: "P-1010 S3 闭环验证" },
			});
			expect(projRes.status()).toBe(201);
			const { project, mainChat } = (await projRes.json()) as {
				project: { id: string; sharedSpaceId: string };
				mainChat: { id: string };
			};

			const subChatRes = await page.request.post(`${srv.baseUrl}/api/chats`, {
				data: {
					projectId: project.id,
					workspaceId: workspace.id,
					chatRole: "subagent",
					instanceName: "scout-1",
					title: "scout-1 调研会话",
				},
			});
			expect(subChatRes.status()).toBe(201);
			const { chat: subChat } = (await subChatRes.json()) as { chat: { id: string } };

			const docRes = await page.request.post(
				`${srv.baseUrl}/api/spaces/${encodeURIComponent(project.sharedSpaceId)}/documents`,
				{
					data: {
						title: "调研结论",
						ownerDir: "agents/scout-1",
						docType: "artifacts",
						content: "# 调研结论\n\nS3 成果芯片直达正文内容",
					},
				},
			);
			expect(docRes.status()).toBe(201);
			const { document: spaceDoc } = (await docRes.json()) as {
				document: { id: string; filePath: string; title: string };
			};

			// 2. Seed board member (read-only scout-1) and Main + Subagent TaskRuns with self-reported artifacts
			const db = openPersonalAgentDatabase(srv.dbPath);
			const now = new Date().toISOString();
			db.prepare(
				`INSERT INTO unified_board_members (
					project_id, instance_name, profile_id, profile_name, tools_json,
					assigned_model_json, last_read_post_no, pi_session_file, created_at, updated_at
				) VALUES (?, 'scout-1', 'builtin:scout', 'scout', '["read","grep","find","ls"]', NULL, 0, NULL, ?, ?)`,
			).run(project.id, now, now);

			db.prepare(
				`INSERT INTO task_runs (
					id, chat_id, project_id, parent_run_id, instance_name, profile_id, tools_json, status,
					initiator_user_id, trigger_post_no, title, trigger_source, artifacts_json,
					requested_model_json, actual_model_json, pi_session_file,
					output_text, error_message, started_at, ended_at, created_at
				) VALUES (?, ?, ?, NULL, 'main', NULL, '["read","edit"]', 'completed', 'local-owner', NULL, ?, 'user_main', '[]', NULL, NULL, NULL, ?, NULL, ?, ?, ?)`,
			).run(
				"run_s3_main_1",
				mainChat.id,
				project.id,
				"派发调研并收口",
				`已委派 @scout-1 完成调研，详见 \`${spaceDoc.filePath}\`。`,
				now,
				now,
				now,
			);

			db.prepare(
				`INSERT INTO task_runs (
					id, chat_id, project_id, parent_run_id, instance_name, profile_id, tools_json, status,
					initiator_user_id, trigger_post_no, title, trigger_source, artifacts_json,
					requested_model_json, actual_model_json, pi_session_file,
					output_text, error_message, started_at, ended_at, created_at
				) VALUES (?, ?, ?, 'run_s3_main_1', 'scout-1', 'builtin:scout', '["read","grep","find","ls"]', 'completed', 'local-owner', NULL, ?, 'main_delegation', ?, NULL, NULL, NULL, ?, NULL, ?, ?, ?)`,
			).run(
				"run_s3_sub_1",
				subChat.id,
				project.id,
				"调研认证边界",
				JSON.stringify([
					{
						kind: "space_doc",
						label: "调研结论",
						docId: spaceDoc.id,
						path: spaceDoc.filePath,
					},
				]),
				"已完成只读扫描并落盘调研结论。",
				now,
				now,
				now,
			);
			db.prepare("UPDATE task_runs SET tool_cards_json = ? WHERE id = ?").run(JSON.stringify([
				{ toolCallId: "next-e2e", toolName: "suggest_next_steps", args: { suggestions: [{ label: "继续下一步", prompt: "请继续下一步" }] } },
				{ toolCallId: "viz-e2e", toolName: "visualize", args: { type: "diagram", mermaid: "graph TD; A-->B" } },
				{ toolCallId: "search-e2e", toolName: "web_search", args: { failed: false, links: [{ title: "参考资料", url: "https://example.org/result" }] } },
			]), "run_s3_main_1");
			db.prepare("UPDATE task_runs SET tool_cards_json = ? WHERE id = ?").run(JSON.stringify([{ toolCallId: "next-sub", toolName: "suggest_next_steps", args: { suggestions: [{ label: "追问调研", prompt: "请继续调研" }] } }]), "run_s3_sub_1");
			db.close();

			// Track EventSource for live SSE TaskRun update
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

			await page.route(`**/api/projects/${encodeURIComponent(project.id)}/background-commands`, async (route) => {
				await route.fulfill({ json: { commands: [{ id: "bg-s4", projectId: project.id, chatId: mainChat.id, ownerInstanceName: "main", command: "npm test", cwd: repoDir, status: "running", exitCode: null, signal: null, outputTruncated: false, outputBytes: 0, startedAt: now, endedAt: null }] } });
			});
			await page.goto(`${srv.baseUrl}/#/projects/${encodeURIComponent(project.id)}`);
			await expect(page.getByRole("heading", { name: "P-1010 S3 闭环验证" })).toBeVisible();
			await expect(page.getByLabel("可视化图表").locator("svg")).toBeVisible();
			await expect(page.getByLabel("网页检索结果").getByRole("link", { name: "参考资料" })).toHaveAttribute("href", "https://example.org/result");
			await page.getByRole("button", { name: "继续下一步" }).click();
			await expect(page.getByLabel("统一对话输入框")).toHaveValue("请继续下一步");
			const draftTabs = page.getByRole("tablist", { name: "Project Agent 视图" });
			await draftTabs.getByRole("tab", { name: /@scout-1/ }).click();
			await expect(page.getByLabel("统一对话输入框")).toHaveValue("");
			await page.getByRole("button", { name: "追问调研" }).click();
			await expect(page.getByLabel("统一对话输入框")).toHaveValue("请继续调研");
			await draftTabs.getByRole("tab", { name: /Main/i }).click();
			await expect(page.getByLabel("统一对话输入框")).toHaveValue("请继续下一步");
			await page.getByLabel("统一对话输入框").fill("");
			await draftTabs.getByRole("tab", { name: /@scout-1/ }).click();
			await expect(page.getByLabel("统一对话输入框")).toHaveValue("请继续调研");
			await page.getByLabel("统一对话输入框").fill("");
			await draftTabs.getByRole("tab", { name: /Main/i }).click();

			// 3. Right pane shows TaskRun activity grouped by status (zero Board post feed)
			const rightPane = page.getByLabel("Project 右侧协作与资料面板");
			await expect(rightPane.getByText("公告板动态")).toHaveCount(0);
			await expect(rightPane.getByText("后台命令不持有工作区写锁，可能与同仓任务并发写入。")).toBeVisible();
			await expect(rightPane.getByTestId("task-group-completed")).toBeVisible();
			await expect(rightPane.getByText("调研认证边界")).toBeVisible();

			// 4. Live SSE update pushes a running TaskRun into the active group immediately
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
									runId: "run_s3_live_active",
									instanceName: "scout-1",
									role: "subagent",
								}),
							}),
						);
					}
				},
				{ projectId: project.id, chatId: subChat.id },
			);
			await expect(rightPane.getByTestId("task-group-active")).toBeVisible();

			// 5. Clicking artifact chip in right-pane TaskRun activity opens dedicated Space file tab
			await rightPane.getByRole("button", { name: "调研结论" }).first().click();
			await expect(rightPane.getByText("S3 成果芯片直达正文内容")).toBeVisible();
			await expect(rightPane.getByRole("button", { name: "关闭 调研结论" })).toBeVisible();

			// 6. Agent tab displays read-only tool boundary & composer displays WorkspaceFolder/branch anchor
			const agentTablist = page.getByRole("tablist", { name: "Project Agent 视图" });
			await expect(agentTablist.getByRole("tab", { name: /@scout-1.*只读/ })).toBeVisible();
			const workspaceAnchor = page.getByTestId("workspace-anchor");
			await expect(workspaceAnchor).toContainText("S3 Repo");
			await expect(workspaceAnchor).toContainText(":main");

			// 7. Left sidebar expands Project to show subagent list
			const projectsSection = page.getByRole("region", { name: "Projects 容器" });
			await projectsSection.getByRole("button", { name: "展开 P-1010 S3 闭环验证 子 Agent" }).click();
			await expect(projectsSection.getByRole("button", { name: /@scout-1/ })).toBeVisible();

			// 8. Click inline @scout-1 capsule in Main TaskRun card -> switches to @scout-1 tab & shows self-reported artifact card
			await page.locator("article").first().getByRole("button", { name: "@scout-1" }).click();
			await expect(agentTablist.getByRole("tab", { name: /@scout-1/ })).toHaveAttribute("aria-selected", "true");
			await expect(page.getByRole("region", { name: "自报成果汇总" })).toContainText("调研结论");
			await page.getByRole("button", { name: "追问调研" }).click();
			await expect(page.getByLabel("统一对话输入框")).toHaveValue("请继续调研");
			await page.getByLabel("统一对话输入框").fill("");

			// 9. Direct message in @scout-1 tab routes to subagent chatId (zero mode-switch steer/follow-up)
			let postedSubChatPrompt: string | null = null;
			await page.route(`**/api/chats/${encodeURIComponent(subChat.id)}/messages`, async (route) => {
				const body = route.request().postDataJSON() as { prompt?: string };
				postedSubChatPrompt = body.prompt ?? null;
				await route.fulfill({
					status: 202,
					contentType: "application/json",
					body: JSON.stringify({
						chatId: subChat.id,
						projectId: project.id,
						accepted: true,
						delivery: "steered",
						notice: "已投递纠偏给 @scout-1",
					}),
				});
			});
			await page.getByLabel("统一对话输入框").fill("请补充检查 token 过期边界");
			await page.getByRole("button", { name: "发送" }).click();
			await expect.poll(() => postedSubChatPrompt).toBe("请补充检查 token 过期边界");
		} finally {
			await srv.stop();
			rmSync(repoDir, { recursive: true, force: true });
		}
	});
});
