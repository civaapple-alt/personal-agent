import { expect, test } from "@playwright/test";
import { createServer, request as httpRequest, type ServerResponse } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadRoleTemplatesFromDir, openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;

function localChatChunk(id: string, delta: Record<string, string>, finishReason: string | null = null): string {
	return JSON.stringify({
		id,
		object: "chat.completion.chunk",
		created: 1,
		model: "fake-chat",
		choices: [{ index: 0, delta, finish_reason: finishReason }],
	});
}

function finishLocalChatResponse(response: ServerResponse, responseNo: number): void {
	const id = `chatcmpl-e2e-${responseNo}`;
	response.writeHead(200, {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
		connection: "keep-alive",
	});
	response.write(`data: ${localChatChunk(id, { role: "assistant" })}\n\n`);
	response.write(`data: ${localChatChunk(id, { content: `Local Board response ${responseNo}` })}\n\n`);
	response.write(`data: ${localChatChunk(id, {}, "stop")}\n\n`);
	response.end("data: [DONE]\n\n");
}

function finishLocalToolCallResponse(
	response: ServerResponse,
	responseNo: number,
	command: string,
	toolName: string,
): void {
	const id = `chatcmpl-e2e-tool-${responseNo}`;
	response.writeHead(200, {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
		connection: "keep-alive",
	});
	response.write(`data: ${localChatChunk(id, { role: "assistant" })}\n\n`);
	response.write(
		`data: ${JSON.stringify({
			id,
			object: "chat.completion.chunk",
			created: 1,
			model: "fake-chat",
			choices: [
				{
					index: 0,
					delta: {
						tool_calls: [
							{
								index: 0,
								id: `call-e2e-${responseNo}`,
								type: "function",
								function: { name: toolName, arguments: JSON.stringify({ command }) },
							},
						],
					},
					finish_reason: null,
				},
			],
		})}\n\n`,
	);
	response.write(`data: ${localChatChunk(id, {}, "tool_calls")}\n\n`);
	response.end("data: [DONE]\n\n");
}

test.beforeEach(async () => {
	server = await startIsolatedPaServer({ authMode: "personal", seedBoard: true });
});

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

test("Board history stays accessible after switching to Lead and reloading", async ({ page }) => {
	const activeServer = server!;
	const matterId = activeServer.seededBoardMatterId!;
	const db = openPersonalAgentDatabase(activeServer.dbPath);
	try {
		new PersonalAgentStore(db).releaseMatterLease(matterId, "e2e-seeded-board-live");
	} finally {
		db.close();
	}
	const paused = await page.request.patch(
		`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId)}/board/members/verifier-qa`,
		{ data: { action: "pause" } },
	);
	expect(paused.status()).toBe(200);
	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
	const strip = page.getByRole("region", { name: "公告板协作状态" });
	await strip.getByRole("button", { name: "切回轻量主责" }).click();
	await expect(strip.getByRole("button", { name: "升级为 Board 团队交付" })).toBeVisible();
	await strip.getByRole("button", { name: "打开看板" }).click();
	const pane = page.getByRole("complementary", { name: "团队公告板面板" });
	await expect(pane.getByText("Lead · 协作记录", { exact: true })).toBeVisible();
	await pane.getByRole("button", { name: "关闭" }).click();
	await page.reload();
	await expect(strip.getByRole("button", { name: "打开看板" })).toBeVisible();
	await strip.getByRole("button", { name: "打开看板" }).click();
	await expect(pane.getByText(/Lead 模式/)).toBeVisible();
	await pane.getByRole("tab", { name: /公告板/ }).click();
	await expect(pane.getByText("Round 1：分派契约收敛与看板 UI 实现任务")).toBeVisible();
	await pane.getByRole("tab", { name: "事件轨迹" }).click();
	await expect(pane.locator(".board-event-row").first()).toBeVisible();
	await pane.getByRole("button", { name: "关闭" }).click();
	await strip.getByRole("button", { name: "打开看板" }).click();
	await expect(pane).toBeVisible();
});

test("Board shows historical participants, bounded text and the active assignment", async ({ page }) => {
	const activeServer = server!;
	const matterId = activeServer.seededBoardMatterId!;
	const db = openPersonalAgentDatabase(activeServer.dbPath);
	const summary = `历史任务 ${"较长的交接摘要和工作路径 ".repeat(18)}结尾标记`;
	try {
		const store = new PersonalAgentStore(db);
		store.createBoardPost({
			matterId,
			authorType: "agent",
			authorId: "coordinator",
			kind: "progress",
			mentions: [],
			summary: `无正文摘要 ${"较长的状态信息 ".repeat(20)}摘要结尾`,
			body: "",
		});
		store.appendMessage({
			matterId,
			channel: "internal_collab",
			senderType: "member",
			senderId: "historical-product-manager-with-a-very-long-identifier",
			content: summary,
			metadata: { toMemberId: "historical-engineering-manager-with-a-very-long-identifier" },
		});
	} finally {
		db.close();
	}
	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
	await page.getByRole("region", { name: "公告板协作状态" }).getByRole("button", { name: "打开看板" }).click();
	const pane = page.getByRole("complementary", { name: "团队公告板面板" });
	const overview = pane.getByRole("region", { name: "协作概览" });
	await expect(overview).toContainText("正在执行 · 1");
	await expect(overview).toContainText("QA Verifier");
	await expect(overview).toContainText("正在运行端到端回归测试");
	await overview.getByRole("button", { name: "查看任务 #4" }).click();
	await expect(pane.getByLabel("搜索公告板帖子")).toHaveValue("#4");
	await pane.getByRole("tab", { name: /成员/ }).click();
	const workingCard = pane.locator(".board-member-card", { hasText: "@verifier-qa" });
	await expect(workingCard.getByText("最近活动：正在运行端到端回归测试")).toBeVisible();
	await workingCard.getByText("成员详情与操作", { exact: true }).click();
	await expect(workingCard.getByText("工作范围（1）")).toBeVisible();
	await workingCard.getByRole("button", { name: "正在处理 #4" }).click();
	await expect(pane.getByLabel("搜索公告板帖子")).toHaveValue("#4");
	await pane.getByLabel("搜索公告板帖子").fill("");
	const summaryOnly = pane.locator(".board-post-card", { hasText: "无正文摘要" });
	await summaryOnly.getByRole("button", { name: "展开摘要" }).click();
	await expect(summaryOnly.getByRole("button", { name: "收起摘要" })).toBeVisible();
	const historical = pane.locator(".board-post-card", { hasText: "历史任务" });
	await expect(historical.getByRole("button", { name: "展开摘要" })).toHaveCount(0);
	await historical.getByRole("button", { name: "查看正文" }).click();
	await expect(historical.getByText("结尾标记")).toBeVisible();
	await expect(historical.getByRole("button", { name: "收起正文" })).toBeVisible();
	await expect(historical.locator("p.line-clamp-3")).toHaveCount(0);
	await historical.getByRole("button", { name: "收起正文" }).click();
	await expect(historical.locator("p.line-clamp-3")).toHaveCount(1);
	await pane.getByRole("tab", { name: "关系图" }).click();
	const graph = pane.getByRole("region", { name: "团队 @mention 协作关系图" });
	const historicalNode = graph.getByRole("button", { name: /查看 @historical-product-manager-with-a-very-long-identifier/ });
	await expect(historicalNode).toBeVisible();
	await expect(historicalNode.locator("foreignObject")).toHaveCount(1);
	await historicalNode.click();
	await expect(pane.getByLabel("搜索公告板帖子")).toHaveValue("@historical-product-manager-with-a-very-long-identifier");
	await expect(pane.locator(".board-post-card", { hasText: "历史任务" })).toBeVisible();
});

test("verification posts without structured records do not appear as confirmed passes", async ({ page }) => {
	const pageErrors: Error[] = [];
	page.on("pageerror", (error) => {
		pageErrors.push(error);
	});
	const activeServer = server!;
	const matterId = activeServer.seededBoardMatterId!;
	const db = openPersonalAgentDatabase(activeServer.dbPath);
	let documentId = "";
	let handoffPostNo = 0;
	try {
		const store = new PersonalAgentStore(db, { spacesDir: join(activeServer.tempDir, "spaces") });
		const matter = store.getMatter(matterId)!;
		const space = store.spaces.resolveMatterDefaultSpace(matter);
		const document = await store.spaces.createDocument({
			spaceId: space.id,
			matterId,
			title: "验收资料示例",
			content: "# 验收资料示例\n\n资料正文。",
			actorId: "product-manager",
			actorName: "Product Manager",
		});
		documentId = document.id;
		const handoffPost = store.createBoardPost({
			matterId,
			authorType: "agent",
			authorId: "builder-ui",
			kind: "handoff",
			mentions: [],
			summary: "资料空间交付示例",
			body: "",
			artifacts: { spaceDocumentIds: [document.id] },
		});
		handoffPostNo = handoffPost.postNo;
		store.createBoardPost({
			matterId,
			authorType: "agent",
			authorId: "verifier-qa",
			kind: "verify_pass",
			mentions: [],
			summary: "验收记录缺失示例",
			body: "文字说明仍可在正文中查看。",
		});
		store.createBoardPost({
			matterId,
			authorType: "agent",
			authorId: "verifier-qa",
			kind: "verify_pass",
			mentions: [],
			refPostNos: [handoffPostNo],
			summary: "验收记录完整示例",
			body: "",
			verification: { target: "src/example.ts", criteria: "运行检查", verdict: "pass" },
		});
		store.createBoardPost({
			matterId,
			authorType: "agent",
			authorId: "verifier-qa",
			kind: "verify_pass",
			mentions: [],
			summary: "验收结论冲突示例",
			body: "",
			verification: { target: "src/example.ts", verdict: "rework" },
		});
		store.appendMessage({
			matterId,
			channel: "internal_collab",
			senderType: "member",
			senderId: "product-manager",
			content: "Lead 验收派工兼容示例",
			metadata: {
				toMemberId: "qa-manager",
				verification: {
					target: { kind: "file", reference: "src/legacy.ts", digest: "legacy-digest" },
					criteria: "检查 Lead 验收对象",
				},
			},
		});
		for (const [content, verdict] of [
			["Lead 验收通过兼容示例", "passed"],
			["Lead 验收打回兼容示例", "changes_requested"],
			["Lead 验收不确定兼容示例", "inconclusive"],
		] as const) {
			store.appendMessage({
				matterId,
				channel: "internal_collab",
				senderType: "member",
				senderId: "qa-manager",
				content,
				metadata: {
					replyToMemberId: "product-manager",
					verification: { verdict, summary: content, evidence: ["legacy evidence"] },
				},
			});
		}
	} finally {
		db.close();
	}
	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
	await page.getByRole("button", { name: "打开看板" }).click();
	const pane = page.getByRole("complementary", { name: "团队公告板面板" });
	await pane.getByRole("tab", { name: /公告板/ }).click();
	const missing = pane.locator(".board-post-card", { hasText: "验收记录缺失示例" });
	await expect(missing.getByText("验收信息不完整")).toBeVisible();
	await expect(missing.getByText("此帖未附结构化验收记录", { exact: false })).toBeVisible();
	await expect(missing.getByText("验收通过", { exact: true })).toHaveCount(0);
	const recorded = pane.locator(".board-post-card", { hasText: "验收记录完整示例" });
	await expect(recorded.getByText("验收通过", { exact: true })).toBeVisible();
	await expect(recorded.getByText("验收对象：src/example.ts")).toBeVisible();
	await expect(recorded.getByText("验收条件：运行检查")).toBeVisible();
	const conflict = pane.locator(".board-post-card", { hasText: "验收结论冲突示例" });
	await expect(conflict.getByText("验收记录待核对")).toBeVisible();
	await expect(conflict.getByText("验收通过", { exact: true })).toHaveCount(0);
	const leadAssignment = pane.locator(".board-post-card", { hasText: "Lead 验收派工兼容示例" });
	await expect(leadAssignment.getByText("验收对象：file:src/legacy.ts")).toBeVisible();
	await expect(leadAssignment.getByText("验收条件：检查 Lead 验收对象")).toBeVisible();
	for (const [summary, kindLabel] of [
		["Lead 验收通过兼容示例", "验收通过"],
		["Lead 验收打回兼容示例", "验收打回"],
		["Lead 验收不确定兼容示例", "验收打回"],
	] as const) {
		const leadPost = pane.locator(".board-post-card", { hasText: summary });
		await expect(leadPost.getByText(kindLabel, { exact: true })).toBeVisible();
		await expect(leadPost.getByText("验收记录待核对")).toHaveCount(0);
	}
	await recorded.getByRole("button", { name: `查看引用帖子 #${handoffPostNo}` }).click();
	await expect(pane.getByLabel("搜索公告板帖子")).toHaveValue(`#${handoffPostNo}`);
	await pane.getByLabel("搜索公告板帖子").fill("");
	const handoff = pane.locator(".board-post-card", { hasText: "资料空间交付示例" });
	await handoff.getByRole("button", { name: "查看详情" }).click();
	await expect(handoff.getByRole("link", { name: documentId })).toHaveAttribute("href", `#/space/${documentId}`);
	const livePost = await page.request.post(`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId)}/board/posts`, {
		data: { kind: "verify_pass", summary: "实时新增无记录帖子", mentions: [] },
	});
	expect(livePost.status()).toBe(201);
	const live = pane.locator(".board-post-card", { hasText: "实时新增无记录帖子" });
	await expect(live.getByText("验收信息不完整")).toBeVisible();
	await page.reload();
	await page.getByRole("button", { name: "打开看板" }).click();
	await pane.getByRole("tab", { name: /公告板/ }).click();
	await expect(missing.getByText("验收信息不完整")).toBeVisible();
	await pane.locator(".board-post-card", { hasText: "资料空间交付示例" }).getByRole("button", { name: "查看详情" }).click();
	await pane.getByRole("link", { name: documentId }).click();
	await expect(page.getByText("资料正文。")).toBeVisible();
	expect(pageErrors, `Unexpected uncaught page errors: ${pageErrors.map((error) => error.message).join("; ")}`).toEqual([]);
});

test("0.9.0 Board UI M1-M4: members governance, lazy feed, graph jump, paginated events, and live SSE push", async ({
	page,
}) => {
	const activeServer = server!;
	const pageErrors: Error[] = [];
	page.on("pageerror", (error) => {
		pageErrors.push(error);
	});

	const matterId = activeServer.seededBoardMatterId;
	expect(matterId).toBeTruthy();

	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);

	const strip = page.getByRole("region", { name: "公告板协作状态" });
	await expect(strip).toBeVisible();
	await strip.getByRole("button", { name: "打开看板" }).click();

	const pane = page.getByRole("complementary", { name: "团队公告板面板" });
	await expect(pane).toBeVisible();
	await expect(pane.getByRole("heading", { name: "团队公告板", level: 2 })).toBeVisible();

	// 1. Members tab: Coordinator pinned without retire button, hideInactive toggle, collapsed Retired group,
	//    pause/resume, waiting-only model hot-swap modal, working disabled guard, and retire transition.
	const coordinatorSection = pane.getByRole("region", { name: "交付总控" });
	await expect(coordinatorSection).toContainText("@product-manager");
	await expect(coordinatorSection.getByRole("button", { name: "退场" })).toHaveCount(0);

	// Retired group starts collapsed by default; expand it to verify Round-1 member visibility.
	const retiredSection = pane.getByRole("region", { name: "已退场" });
	await expect(retiredSection.getByText("@contracts-m1")).toHaveCount(0);
	await retiredSection.getByRole("button", { name: "展开" }).click();
	await expect(retiredSection.getByText("@contracts-m1")).toBeVisible();
	await retiredSection.getByRole("button", { name: "收起" }).click();

	// Toggle "隐藏非活跃" on and back off.
	const hideInactiveBtn = pane.getByRole("button", { name: "隐藏非活跃" });
	await hideInactiveBtn.click();
	await expect(pane.getByRole("button", { name: "已隐藏非活跃成员" })).toHaveAttribute("aria-pressed", "true");
	await expect(pane.getByRole("region", { name: "已退场" })).toHaveCount(0);
	await pane.getByRole("button", { name: "已隐藏非活跃成员" }).click();
	await expect(pane.getByRole("region", { name: "已退场" })).toBeVisible();

	// Working member (@verifier-qa) disables model swap and hides retire button.
	const workingCard = pane.locator(".board-member-card", { hasText: "@verifier-qa" });
	await workingCard.getByText("成员详情与操作", { exact: true }).click();
	await expect(workingCard.getByRole("button", { name: "切换模型" })).toBeDisabled();
	await expect(workingCard.getByText("执行中不可换模型")).toBeVisible();
	await expect(workingCard.getByRole("button", { name: "退场" })).toHaveCount(0);

	// Waiting member (@builder-ui) supports pause/resume and opening the model hot-swap modal.
	const waitingCard = pane.locator(".board-member-card", { hasText: "@builder-ui" });
	await waitingCard.getByText("成员详情与操作", { exact: true }).click();
	await waitingCard.getByRole("button", { name: "暂停" }).click();
	await expect(waitingCard.getByRole("button", { name: "恢复" })).toBeVisible();
	await waitingCard.getByRole("button", { name: "恢复" }).click();
	await expect(waitingCard.getByRole("button", { name: "暂停" })).toBeVisible();

	await waitingCard.getByRole("button", { name: "切换模型" }).click();
	const modal = page.getByRole("dialog");
	await expect(modal).toContainText("为 @builder-ui 热切换模型");
	await modal.getByRole("button", { name: "确认切换" }).click();
	await expect(modal).toBeHidden();

	// Stopped non-coordinator member (@builder-api) supports one-click retire.
	const stoppedCard = pane.locator(".board-member-card", { hasText: "@builder-api" });
	await stoppedCard.getByText("成员详情与操作", { exact: true }).click();
	await stoppedCard.getByRole("button", { name: "退场" }).click();
	await expect(pane.locator(".board-member-card", { hasText: "@builder-api" })).toHaveCount(0);

	// 2. Board tab: search/kind filtering, lazy Markdown body load/collapse, and direct post composer.
	await pane.getByRole("tab", { name: /公告板/ }).click();
	await pane.getByRole("button", { name: "验收打回" }).click();
	await expect(pane.locator(".board-post-card")).toHaveCount(1);
	await expect(pane.getByText("打回重修：请补充懒加载正文边界与空态测试")).toBeVisible();
	await pane.getByRole("button", { name: "全部", exact: true }).click();
	await expect(pane.locator(".board-post-card")).toHaveCount(5);

	const searchInput = pane.getByLabel("搜索公告板帖子");
	await searchInput.fill("#4");
	await expect(pane.locator(".board-post-card")).toHaveCount(1);
	const post4Card = pane.locator(".board-post-card").first();
	await post4Card.getByRole("button", { name: "查看正文" }).click();
	await expect(post4Card.getByText("E2E Lazy Body Marker")).toBeVisible();
	await post4Card.getByRole("button", { name: "收起正文" }).click();
	await expect(post4Card.getByText("E2E Lazy Body Marker")).toHaveCount(0);
	await searchInput.fill("");

	// Submit a post without mentions from the UI composer (avoids triggering offline Pi wakeups).
	await pane.getByLabel("公告板摘要").fill("来自 Playwright 浏览器的直接板帖");
	await pane.getByRole("button", { name: "发布板帖" }).click();
	await expect(pane.getByText("来自 Playwright 浏览器的直接板帖")).toBeVisible();

	// 3. Graph tab: filtering and direct node keyboard interaction.
	await pane.getByRole("tab", { name: "关系图" }).click();
	const svg = pane.getByRole("region", { name: "团队 @mention 协作关系图" });
	await expect(svg).toBeVisible();
	await expect(svg.locator("g.board-graph-node")).toHaveCount(6);

	await pane.getByRole("button", { name: "隐藏非活跃及历史成员" }).click();
	await expect(pane.getByRole("button", { name: "隐藏非活跃及历史成员" })).toHaveAttribute("aria-pressed", "true");
	await expect(svg.locator("g.board-graph-node")).toHaveCount(3);
	await pane.getByRole("button", { name: "隐藏非活跃及历史成员" }).click();

	await svg.getByRole("button", { name: "查看 @verifier-qa 的板帖" }).focus();
	await page.keyboard.press("Enter");
	await expect(pane.getByLabel("搜索公告板帖子")).toHaveValue("@verifier-qa");
	await pane.getByLabel("搜索公告板帖子").fill("");

	// 4. Events tab: monitor_alert highlight, type filter, and cursor pagination ("加载更多").
	await pane.getByRole("tab", { name: "事件轨迹" }).click();
	await expect(pane.locator(".board-event-row")).toHaveCount(30);
	await expect(pane.locator(".board-event-row.is-alert")).toContainText("停滞告警");

	await pane.getByRole("button", { name: "停滞告警" }).click();
	await expect(pane.locator(".board-event-row")).toHaveCount(1);
	await pane.getByRole("button", { name: "全部事件" }).click();
	await expect(pane.locator(".board-event-row")).toHaveCount(30);

	const eventsTotal = (
		(await (
			await page.request.get(`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/events?limit=1`)
		).json()) as { total: number }
	).total;
	await pane.getByRole("button", { name: "加载更多" }).click();
	await expect(pane.locator(".board-event-row")).toHaveCount(eventsTotal);
	await expect(pane.getByRole("button", { name: "加载更多" })).toHaveCount(0);

	// 5. Shared /api/events SSE push updates Board UI live without page reload.
	await pane.getByRole("tab", { name: /公告板/ }).click();
	await expect(page.locator(".sidebar-footer-bar .pill.live")).toBeVisible();
	const pushRes = await page.request.post(
		`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/board/posts`,
		{
		data: {
			kind: "progress",
			summary: "SSE 实时增量推送验证",
			body: "通过 /api/events 实时抵达浏览器看板",
			autoResume: false,
		},
	});
	expect(pushRes.status()).toBe(201);
	await expect(pane.getByText("SSE 实时增量推送验证")).toBeVisible();

	expect(pageErrors, `Unexpected uncaught page errors: ${pageErrors.map((e) => e.message).join("; ")}`).toEqual([]);
});

test("host restart recovery is visible and lets the user explicitly restore a stopped member", async ({ page }) => {
	await server?.stop();
	server = await startIsolatedPaServer({ authMode: "personal", seedBoard: true, seedInterruptedBoard: true });
	const activeServer = server;
	const matterId = activeServer.seededBoardMatterId;
	expect(matterId).toBeTruthy();

	const boardResponse = await page.request.get(
		`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/board`,
	);
	expect(boardResponse.ok()).toBe(true);
	const board = (await boardResponse.json()) as {
		members: Array<{ agentId: string; status: string }>;
	};
	expect(board.members.find((member) => member.agentId === "verifier-qa")?.status).toBe("stopped");

	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
	const strip = page.getByRole("region", { name: "公告板协作状态" });
	await strip.getByRole("button", { name: "打开看板" }).click();
	const pane = page.getByRole("complementary", { name: "团队公告板面板" });
	await pane.getByRole("tab", { name: "事件轨迹" }).click();
	const recoveryEvent = pane
		.locator(".board-event-row.is-alert")
		.filter({ hasText: "上次 Board 运行可能已中断" });
	await expect(recoveryEvent).toBeVisible();
	await expect(recoveryEvent).toContainText("检查未处理帖子与外部操作后再手动恢复");

	await pane.getByRole("tab", { name: "成员" }).click();
	const interruptedMember = pane.locator(".board-member-card", { hasText: "@verifier-qa" });
	await interruptedMember.getByText("成员详情与操作", { exact: true }).click();
	await interruptedMember.getByRole("button", { name: "恢复" }).click();
	await expect(interruptedMember.getByRole("button", { name: "暂停" })).toBeVisible();
	const recoveredBoardResponse = await page.request.get(
		`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/board`,
	);
	const recoveredBoard = (await recoveredBoardResponse.json()) as {
		members: Array<{ agentId: string; status: string }>;
	};
	expect(recoveredBoard.members.find((member) => member.agentId === "verifier-qa")?.status).toBe("waiting");
});

test("persisted Board interruption alerts explain cancellation, shutdown, and timeout after refresh", async ({
	page,
}) => {
	const activeServer = server!;
	const matterId = activeServer.seededBoardMatterId;
	expect(matterId).toBeTruthy();
	const db = openPersonalAgentDatabase(activeServer.dbPath);
	try {
		const store = new PersonalAgentStore(db);
		for (const [reason, message] of [
			["user_cancelled", "用户取消，Board 本轮已中断。"],
			["host_shutdown_interrupted", "宿主正在关闭，Board 本轮已中断。"],
			["matter_turn_timeout", "事项执行超时（120 秒），本轮未完成。"],
		] as const) {
			store.appendEvent({
				matterId: matterId!,
				runId: `e2e-${reason}`,
				agentId: "coordinator",
				eventType: "monitor_alert",
				payload: { reason, message },
			});
		}
	} finally {
		db.close();
	}

	const assertInterruptionAlertsVisible = async () => {
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		await pane.getByRole("tab", { name: "事件轨迹" }).click();
		for (const message of [
			"用户取消，Board 本轮已中断。",
			"宿主正在关闭，Board 本轮已中断。",
			"Board 执行超时：事项执行超时（120 秒），本轮未完成。",
		]) {
			await expect(pane.locator(".board-event-row.is-alert").filter({ hasText: message })).toBeVisible();
		}
		await expect(pane.locator(".board-event-row.is-alert").filter({ hasText: "host_shutdown_interrupted" })).toHaveCount(0);
	};

	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
	await assertInterruptionAlertsVisible();
	await page.reload();
	await assertInterruptionAlertsVisible();
});

test("persisted Coordinator failure stays visible in the chat and Board event history after refresh", async ({ page }) => {
	const activeServer = server!;
	const matterId = activeServer.seededBoardMatterId;
	expect(matterId).toBeTruthy();
	const failureReply = "Coordinator 多次尝试仍未完成本轮；请检查未读帖子后再手动重试。";
	const failureEvent =
		"@coordinator（总控）执行失败，可能已产生未完整记录的外部操作；请先核实后再恢复：Pi RPC request failed after retry.";
	const db = openPersonalAgentDatabase(activeServer.dbPath);
	try {
		const store = new PersonalAgentStore(db);
		store.upsertBoardMember({
			matterId: matterId!,
			agentId: "coordinator",
			sourceMemberId: "product-manager",
			displayName: "Coordinator",
			boardRole: "coordinator",
			status: "stopped",
			lastReadPostNo: 4,
		});
		store.appendEvent({
			matterId: matterId!,
			runId: "e2e-coordinator-failed",
			agentId: "coordinator",
			eventType: "monitor_alert",
			payload: {
				agentId: "coordinator",
				boardRole: "coordinator",
				error: "Pi RPC request failed after retry.",
				reason: "worker_execution_failed",
			},
		});
		store.appendMessage({
			matterId: matterId!,
			channel: "user",
			senderType: "member",
			senderId: "product-manager",
			content: failureReply,
			metadata: {
				failed: true,
				error: "Coordinator retry limit reached.",
				sourceUserMessageId: "e2e-coordinator-failed",
				progressSnapshot: {
					outcome: "failed",
					stage: "thinking",
					label: "Coordinator 重试耗尽，本轮未完成。",
					startedAt: new Date(Date.now() - 15_000).toISOString(),
					capturedAt: new Date().toISOString(),
					elapsedSeconds: 15,
					leadMemberId: "product-manager",
					leadMemberName: "Product Manager",
				},
			},
		});
	} finally {
		db.close();
	}

	const assertFailureVisible = async () => {
		await expect(page.getByText(failureReply, { exact: true })).toBeVisible();
		await expect(page.getByText("异常前进度", { exact: true })).toBeVisible();
		await expect(page.getByText("Coordinator 重试耗尽，本轮未完成。")).toBeVisible();
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		await pane.getByRole("tab", { name: "事件轨迹" }).click();
		await expect(pane.getByText(failureEvent, { exact: true })).toBeVisible();
		await expect(pane.getByText("worker_execution_failed", { exact: true })).toHaveCount(0);
	};

	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
	await assertFailureVisible();
	await page.reload();
	await assertFailureVisible();
});

test("Coordinator retry exhaustion reaches the chat and Board event history through real Pi RPC", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-coordinator-failure-"));
	let fakeApi: ReturnType<typeof createServer> | undefined;
	let failureRequestCount = 0;
	try {
		fakeApi = createServer(async (request, response) => {
			for await (const _chunk of request) {
				// Read the request body so the local endpoint can return a complete HTTP error response.
			}
			failureRequestCount += 1;
			response.writeHead(400, { "content-type": "application/json" });
			response.end(
				JSON.stringify({
					error: { message: "E2E local Coordinator failure", type: "invalid_request_error" },
				}),
			);
		});
		await new Promise<void>((resolveListen, rejectListen) => {
			fakeApi?.once("error", rejectListen);
			fakeApi?.listen(0, "127.0.0.1", resolveListen);
		});
		const fakeApiAddress = fakeApi.address();
		if (!fakeApiAddress || typeof fakeApiAddress === "string") throw new Error("Local fake model endpoint did not start");
		const piAgentDir = join(persistentDir, "pi-agent");
		await mkdir(piAgentDir, { recursive: true });
		await writeFile(
			join(piAgentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${fakeApiAddress.port}/v1`,
						api: "openai-completions",
						apiKey: "local-test-key",
						models: [
							{
								id: "fake-chat",
								name: "Local fake chat model",
								reasoning: false,
								input: ["text"],
								contextWindow: 4096,
								maxTokens: 256,
							},
						],
					},
				},
			}),
		);

		const activeServer = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			piOffline: false,
			seedBoard: true,
			seedInterruptedBoard: true,
			defaultModelSelection: { provider: "localtest", model: "fake-chat" },
		});
		server = activeServer;
		const matterId = activeServer.seededBoardMatterId;
		expect(matterId).toBeTruthy();
		const matterUrl = `${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}`;
		await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);

		const dispatch = await page.request.post(`${matterUrl}/messages`, {
			data: { prompt: "Run the Board Coordinator and report the result.", mode: "dispatch" },
		});
		expect(dispatch.status(), await dispatch.text()).toBe(202);
		await expect.poll(() => failureRequestCount, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

		const readFailureState = () => {
			const db = openPersonalAgentDatabase(activeServer.dbPath);
			try {
				const store = new PersonalAgentStore(db);
				const messages = store.listMessages(matterId!, "user");
				const failureReply = messages.find(
					(message) =>
						message.senderType === "member" &&
						message.metadata?.failed === true &&
						message.content.includes("看板总控执行失败，未能完成本轮"),
				);
				const failureEvents = store.listEvents(matterId!, { eventType: "monitor_alert", order: "asc" }).events;
				return {
					failureReply: failureReply ?? null,
					failureEvents: failureEvents.filter(
						(event) =>
							event.payload.reason === "worker_execution_failed" ||
							event.payload.reason === "coordinator_retry",
					),
					coordinator: store.getBoardMember(matterId!, "coordinator"),
				};
			} finally {
				db.close();
			}
		};
		await expect.poll(() => readFailureState().failureReply, { timeout: 30_000 }).not.toBeNull();
		const failureState = readFailureState();
		expect(failureState.failureReply?.metadata?.progressSnapshot).toMatchObject({ outcome: "failed" });
		expect(failureState.coordinator?.status).toBe("stopped");
		expect(failureState.failureEvents.filter((event) => event.payload.reason === "coordinator_retry")).toHaveLength(1);
		expect(failureState.failureEvents.filter((event) => event.payload.reason === "worker_execution_failed")).toHaveLength(2);

		// The real worker startup records the applied model together with the Board agent identity, so a
		// Board run is keyed by its own agent id instead of the source member that spawned it.
		const modelRunsResponse = await page.request.get(`${matterUrl}/model-runs`);
		expect(modelRunsResponse.status(), await modelRunsResponse.text()).toBe(200);
		const modelRuns = (await modelRunsResponse.json()) as {
			runs: Array<{ ownerKind: string; ownerId: string; boardRole: string | null; provider: string; model: string }>;
		};
		const coordinatorRun = modelRuns.runs.find((run) => run.ownerId === "coordinator");
		expect(coordinatorRun).toMatchObject({
			ownerKind: "board",
			boardRole: "coordinator",
			provider: "localtest",
			model: "fake-chat",
		});

		await page.reload();
		await expect(page.getByText(/看板总控执行失败，未能完成本轮协同：/)).toBeVisible();
		await expect(page.getByText("异常前进度", { exact: true })).toBeVisible();
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		await pane.getByRole("tab", { name: "事件轨迹" }).click();
		const failureEvents = pane.getByText(
			/执行失败，可能已产生未完整记录的外部操作；请先核实后再恢复：Pi model failed: 400:.*E2E local Coordinator failure/,
		);
		await expect(failureEvents).toHaveCount(2);
		await expect(failureEvents.first()).toBeVisible();
		await expect(
			pane.getByText(/首次尝试失败，正在自动重试：Pi model failed: 400:.*E2E local Coordinator failure/),
		).toBeVisible();
		await expect(pane.getByText("worker_execution_failed", { exact: true })).toHaveCount(0);
	} finally {
		await server?.stop();
		server = undefined;
		if (fakeApi?.listening) await new Promise<void>((resolveClose) => fakeApi?.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("Coordinator does not replay file and HTTP side effects after a real Pi tool call fails", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-pi-side-effect-"));
	const sideEffectPath = join(persistentDir, "side-effect.txt");
	const sideEffectBodies: string[] = [];
	let sideEffectApi: ReturnType<typeof createServer> | undefined;
	let sideEffectUrl = "";
	const shellTool = process.platform === "win32" ? "powershell" : "bash";
	let command = "";
	let fakeApi: ReturnType<typeof createServer> | undefined;
	let modelRequestCount = 0;
	try {
		sideEffectApi = createServer(async (request, response) => {
			const chunks: Buffer[] = [];
			for await (const chunk of request) chunks.push(Buffer.from(chunk));
			sideEffectBodies.push(Buffer.concat(chunks).toString("utf8"));
			response.writeHead(204);
			response.end();
		});
		await new Promise<void>((resolveListen, rejectListen) => {
			sideEffectApi?.once("error", rejectListen);
			sideEffectApi?.listen(0, "127.0.0.1", resolveListen);
		});
		const sideEffectAddress = sideEffectApi.address();
		if (!sideEffectAddress || typeof sideEffectAddress === "string") {
			throw new Error("Local side-effect receiver did not start");
		}
		sideEffectUrl = `http://127.0.0.1:${sideEffectAddress.port}/effects`;
		command =
			process.platform === "win32"
				? `Set-Content -Path '${sideEffectPath}' -Value 'external side effect completed' -Encoding utf8; Invoke-WebRequest -UseBasicParsing -Method Post -Uri '${sideEffectUrl}' -Body 'external side effect completed' | Out-Null`
				: `printf 'external side effect completed\\n' > '${sideEffectPath}' && curl --fail --silent --show-error -X POST --data-binary 'external side effect completed' '${sideEffectUrl}'`;
		fakeApi = createServer(async (request, response) => {
			for await (const _chunk of request) {
				// Read the request body before returning a complete local model response.
			}
			modelRequestCount += 1;
			if (modelRequestCount === 1) {
				finishLocalToolCallResponse(response, modelRequestCount, command, shellTool);
				return;
			}
			response.writeHead(400, { "content-type": "application/json" });
			response.end(
				JSON.stringify({
					error: { message: "E2E local failure after Bash side effect", type: "invalid_request_error" },
				}),
			);
		});
		await new Promise<void>((resolveListen, rejectListen) => {
			fakeApi?.once("error", rejectListen);
			fakeApi?.listen(0, "127.0.0.1", resolveListen);
		});
		const fakeApiAddress = fakeApi.address();
		if (!fakeApiAddress || typeof fakeApiAddress === "string") throw new Error("Local fake model endpoint did not start");
		const piAgentDir = join(persistentDir, "pi-agent");
		await mkdir(piAgentDir, { recursive: true });
		await writeFile(
			join(piAgentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${fakeApiAddress.port}/v1`,
						api: "openai-completions",
						apiKey: "local-test-key",
						models: [
							{
								id: "fake-chat",
								name: "Local fake chat model",
								reasoning: false,
								input: ["text"],
								contextWindow: 4096,
								maxTokens: 256,
							},
						],
					},
				},
			}),
		);

		const activeServer = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			piOffline: false,
			seedBoard: true,
			seedInterruptedBoard: true,
			defaultModelSelection: { provider: "localtest", model: "fake-chat" },
		});
		server = activeServer;
		const matterId = activeServer.seededBoardMatterId;
		expect(matterId).toBeTruthy();
		const matterUrl = `${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}`;
		await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
		const dispatch = await page.request.post(`${matterUrl}/messages`, {
			data: { prompt: "Run one shell operation, then report its result.", mode: "dispatch" },
		});
		expect(dispatch.status(), await dispatch.text()).toBe(202);
		await expect.poll(() => modelRequestCount, { timeout: 30_000 }).toBe(2);
		await expect
			.poll(async () => (await readFile(sideEffectPath, "utf8").catch(() => "")).trim())
			.toBe("external side effect completed");
		await expect.poll(() => sideEffectBodies).toEqual(["external side effect completed"]);

		const readFailureState = () => {
			const db = openPersonalAgentDatabase(activeServer.dbPath);
			try {
				const store = new PersonalAgentStore(db);
				return {
					failureReply: store
						.listMessages(matterId!, "user")
						.find((message) => message.metadata?.failed === true && message.content.includes("看板总控执行失败")),
					failureEvents: store.listEvents(matterId!, { eventType: "monitor_alert", order: "asc" }).events,
					toolEvents: store.listEvents(matterId!, { eventType: "tool_start", order: "asc" }).events,
					coordinator: store.getBoardMember(matterId!, "coordinator"),
				};
			} finally {
				db.close();
			}
		};
		await expect.poll(() => readFailureState().failureReply, { timeout: 30_000 }).not.toBeNull();
		const failureState = readFailureState();
		expect(failureState.coordinator?.status).toBe("stopped");
		expect(failureState.failureEvents.filter((event) => event.payload.reason === "coordinator_retry")).toHaveLength(0);
		expect(failureState.failureEvents.filter((event) => event.payload.reason === "worker_execution_failed")).toHaveLength(1);
		expect(failureState.toolEvents.some((event) => event.payload.toolName === shellTool)).toBe(true);
		expect(failureState.failureReply?.content).toMatch(/可能已产生未完整记录的文件或外部副作用/);

		await page.reload();
		await expect(page.getByText(/看板总控执行失败，未能完成本轮协同：.*可能已产生未完整记录的文件或外部副作用/)).toBeVisible();
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		await pane.getByRole("tab", { name: "事件轨迹" }).click();
		await expect(
			pane.getByText(
				/执行失败，可能已产生未完整记录的外部操作；请先核实后再恢复：Pi model failed: 400:.*E2E local failure after Bash side effect/,
			),
		).toBeVisible();
	} finally {
		await server?.stop();
		server = undefined;
		if (fakeApi?.listening) await new Promise<void>((resolveClose) => fakeApi?.close(() => resolveClose()));
		if (sideEffectApi?.listening)
			await new Promise<void>((resolveClose) => sideEffectApi?.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("Board interruption alerts arrive after the shared SSE stream reconnects", async ({ page }) => {
	const activeServer = server!;
	const matterId = activeServer.seededBoardMatterId;
	expect(matterId).toBeTruthy();
	let requestCount = 0;
	let signalReconnectRequest: () => void = () => {};
	const reconnectRequested = new Promise<void>((resolve) => {
		signalReconnectRequest = resolve;
	});
	let releaseReconnectEvent: () => void = () => {};
	const reconnectEventReady = new Promise<void>((resolve) => {
		releaseReconnectEvent = resolve;
	});

	await page.route("**/api/events", async (route) => {
		requestCount += 1;
		if (requestCount === 1) {
			await route.fulfill({
				headers: { "content-type": "text/event-stream; charset=utf-8" },
				body: "retry: 100\nevent: connected\ndata: {}\n\n",
			});
			return;
		}

		signalReconnectRequest();
		await reconnectEventReady;
		await route.fulfill({
			headers: { "content-type": "text/event-stream; charset=utf-8" },
			body: [
				"event: connected\ndata: {}\n\n",
				`event: matter_event_appended\ndata: ${JSON.stringify({
					matterId,
					runId: "e2e-sse-reconnect-alert",
					agentId: "coordinator",
					eventType: "monitor_alert",
					createdAt: new Date().toISOString(),
				})}\n\n`,
			].join(""),
		});
	});

	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
	const strip = page.getByRole("region", { name: "公告板协作状态" });
	await strip.getByRole("button", { name: "打开看板" }).click();
	const pane = page.getByRole("complementary", { name: "团队公告板面板" });
	await pane.getByRole("tab", { name: "事件轨迹" }).click();
	await reconnectRequested;

	const db = openPersonalAgentDatabase(activeServer.dbPath);
	try {
		new PersonalAgentStore(db).appendEvent({
			matterId: matterId!,
			runId: "e2e-sse-reconnect-alert",
			agentId: "coordinator",
			eventType: "monitor_alert",
			payload: {
				reason: "host_shutdown_interrupted",
				message: "SSE 重连后到达的宿主关闭中断告警。",
			},
		});
	} finally {
		db.close();
	}
	releaseReconnectEvent();

	await expect(
		pane.locator(".board-event-row.is-alert").filter({ hasText: "SSE 重连后到达的宿主关闭中断告警。" }),
	).toBeVisible();
});

test("Board updates arrive over production SSE after the isolated PA server restarts", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-sse-restart-"));
	try {
		const firstServer = await startIsolatedPaServer({ seedBoard: true, persistentRunDir: persistentDir });
		server = firstServer;
		const matterId = firstServer.seededBoardMatterId;
		expect(matterId).toBeTruthy();
		let eventStreamRequests = 0;
		let signalReconnect: () => void = () => {};
		const reconnected = new Promise<void>((resolveReconnect) => {
			signalReconnect = resolveReconnect;
		});
		page.on("request", (request) => {
			if (request.url() !== `${firstServer.baseUrl}/api/events`) return;
			eventStreamRequests += 1;
			if (eventStreamRequests === 2) signalReconnect();
		});

		await page.goto(`${firstServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		await pane.getByRole("tab", { name: /公告板/ }).click();
		await expect.poll(() => eventStreamRequests).toBe(1);

		await firstServer.stop();
		server = undefined;
		const restartedServer = await startIsolatedPaServer({ persistentRunDir: persistentDir, port: firstServer.port });
		server = restartedServer;
		await reconnected;

		const response = await page.evaluate(async (activeMatterId) => {
			const result = await fetch(`/api/matters/${encodeURIComponent(activeMatterId)}/board/posts`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ kind: "handoff", summary: "真实服务 SSE 重连验证", body: "重连后的服务端增量" }),
			});
			return { status: result.status, body: await result.json() };
		}, matterId!);
		expect(response.status).toBe(201);
		await expect(pane.getByText("真实服务 SSE 重连验证", { exact: true })).toBeVisible();
	} finally {
		await server?.stop();
		server = undefined;
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("Board UI reconnects after an established SSE network connection drops", async ({ page }) => {
	const activeServer = server!;
	const matterId = activeServer.seededBoardMatterId;
	expect(matterId).toBeTruthy();
	let streamRequests = 0;
	const proxy = createServer((request, response) => {
		streamRequests += 1;
		const origin = request.headers.origin ?? activeServer.baseUrl;
		if (streamRequests === 1) {
			response.writeHead(200, {
				"access-control-allow-origin": origin,
				"access-control-allow-credentials": "true",
				"cache-control": "no-cache",
				connection: "keep-alive",
				"content-type": "text/event-stream; charset=utf-8",
			});
			response.write("retry: 100\nevent: connected\ndata: {}\n\n");
			const timer = setTimeout(() => response.destroy(), 250);
			response.on("close", () => clearTimeout(timer));
			return;
		}

		const upstream = httpRequest({
			hostname: "127.0.0.1",
			port: activeServer.port,
			method: "GET",
			path: request.url ?? "/api/events",
			headers: { accept: "text/event-stream" },
		});
		upstream.on("response", (upstreamResponse) => {
			response.writeHead(upstreamResponse.statusCode ?? 200, {
				"access-control-allow-origin": origin,
				"access-control-allow-credentials": "true",
				"cache-control": "no-cache",
				connection: "keep-alive",
				"content-type": upstreamResponse.headers["content-type"] ?? "text/event-stream; charset=utf-8",
			});
			upstreamResponse.pipe(response);
		});
		upstream.on("error", () => response.destroy());
		response.on("close", () => upstream.destroy());
		upstream.end();
	});
	await new Promise<void>((resolveListen, rejectListen) => {
		proxy.once("error", rejectListen);
		proxy.listen(0, "127.0.0.1", resolveListen);
	});
	const address = proxy.address();
	expect(address && typeof address === "object").toBe(true);
	if (!address || typeof address === "string") throw new Error("Failed to start isolated SSE proxy");
	const proxyBaseUrl = `http://127.0.0.1:${address.port}`;

	try {
		await page.route(`${activeServer.baseUrl}/api/events`, (route) => {
			const originalUrl = new URL(route.request().url());
			return route.continue({ url: `${proxyBaseUrl}${originalUrl.pathname}${originalUrl.search}` });
		});
		await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		await pane.getByRole("tab", { name: /公告板/ }).click();

		const connectionStatus = page.locator(".sidebar-footer-bar .pill");
		await expect(connectionStatus).toHaveText("重连");
		await expect.poll(() => streamRequests).toBeGreaterThanOrEqual(2);
		await expect(connectionStatus).toHaveText("实时");

		const pushResponse = await page.request.post(
			`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/board/posts`,
			{
				data: {
					kind: "progress",
					summary: "网络中断后恢复的 Board SSE 事件",
					body: "从实际 PA HTTP 路由推送，经重连后的反向代理流到达浏览器。",
					autoResume: false,
				},
			},
		);
		expect(pushResponse.status()).toBe(201);
		await expect(pane.getByText("网络中断后恢复的 Board SSE 事件", { exact: true })).toBeVisible();
	} finally {
		await page.close();
		await new Promise<void>((resolveClose, rejectClose) => {
			proxy.close((error) => (error ? rejectClose(error) : resolveClose()));
		});
	}
});

test("forced host termination explicitly resumes the Board Coordinator's real Pi session", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-real-pi-recovery-"));
	let fakeApi: ReturnType<typeof createServer> | undefined;
	let blockedResponse: ServerResponse | undefined;
	let currentServer: IsolatedPaServer | undefined;
	const modelRequests: string[] = [];
	let requestCount = 0;
	let signalInitialRequest: () => void = () => {};
	const initialRequest = new Promise<void>((resolve) => {
		signalInitialRequest = resolve;
	});
	let signalInterruptedRequest: () => void = () => {};
	const interruptedRequest = new Promise<void>((resolve) => {
		signalInterruptedRequest = resolve;
	});
	let signalResumedRequest: () => void = () => {};
	const resumedRequest = new Promise<void>((resolve) => {
		signalResumedRequest = resolve;
	});

	try {
		fakeApi = createServer(async (request, response) => {
			const bodyChunks: Buffer[] = [];
			for await (const chunk of request) bodyChunks.push(Buffer.from(chunk));
			modelRequests.push(Buffer.concat(bodyChunks).toString("utf8"));
			requestCount += 1;
			if (requestCount === 2) {
				blockedResponse = response;
				signalInterruptedRequest();
				return;
			}
			finishLocalChatResponse(response, requestCount);
			if (requestCount === 1) signalInitialRequest();
			if (requestCount === 3) signalResumedRequest();
		});
		await new Promise<void>((resolveListen, rejectListen) => {
			fakeApi?.once("error", rejectListen);
			fakeApi?.listen(0, "127.0.0.1", resolveListen);
		});
		const fakeApiAddress = fakeApi.address();
		if (!fakeApiAddress || typeof fakeApiAddress === "string") throw new Error("Local fake model endpoint did not start");
		const piAgentDir = join(persistentDir, "pi-agent");
		await mkdir(piAgentDir, { recursive: true });
		await writeFile(
			join(piAgentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${fakeApiAddress.port}/v1`,
						api: "openai-completions",
						apiKey: "local-test-key",
						models: [
							{
								id: "fake-chat",
								name: "Local fake chat model",
								reasoning: false,
								input: ["text"],
								contextWindow: 4096,
								maxTokens: 256,
							},
						],
					},
				},
			}),
		);

		const startServer = (seedBoard: boolean) =>
			startIsolatedPaServer({
				authMode: "personal",
				persistentRunDir: persistentDir,
				piOffline: false,
				seedBoard,
				seedInterruptedBoard: seedBoard,
				defaultModelSelection: { provider: "localtest", model: "fake-chat" },
			});
		currentServer = await startServer(true);
		server = currentServer;
		const matterId = currentServer.seededBoardMatterId;
		expect(matterId).toBeTruthy();
		const matterUrl = `${currentServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}`;

		await page.goto(`${currentServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
		const initialDetailResponse = await page.request.get(matterUrl);
		const initialDetail = (await initialDetailResponse.json()) as { activeRun?: unknown | null };
		expect(initialDetail.activeRun).toBeNull();
		const initialDb = openPersonalAgentDatabase(currentServer.dbPath);
		try {
			expect(
				initialDb.prepare("SELECT owner_id FROM matter_execution_leases WHERE matter_id = ?").get(matterId!),
			).toBeUndefined();
		} finally {
			initialDb.close();
		}
		const initialDispatch = await page.request.post(`${matterUrl}/messages`, {
			data: { prompt: "Start the first Board Coordinator turn.", mode: "dispatch" },
		});
		expect(initialDispatch.status(), await initialDispatch.text()).toBe(202);
		await initialRequest;
		await expect(page.getByText("Local Board response 1")).toBeVisible();

		const readLatestCoordinatorSession = () => {
			const db = openPersonalAgentDatabase(currentServer!.dbPath);
			try {
				return db
					.prepare(
						`SELECT pi_session_id, session_file, status FROM worker_sessions
						 WHERE matter_id = ? AND member_id = 'product-manager' AND context_key LIKE '%board%'
						 ORDER BY rowid DESC LIMIT 1`,
					)
					.get(matterId!);
			} finally {
				db.close();
			}
		};
		const sessionBeforeCrash = readLatestCoordinatorSession();
		const sessionIdBeforeCrash =
			typeof sessionBeforeCrash?.pi_session_id === "string" ? sessionBeforeCrash.pi_session_id : null;
		expect(sessionIdBeforeCrash).toBeTruthy();
		expect(typeof sessionBeforeCrash?.session_file).toBe("string");

		const interruptedDispatch = await page.request.post(`${matterUrl}/messages`, {
			data: { prompt: "Continue Board work while the host is interrupted.", mode: "dispatch" },
		});
		expect(interruptedDispatch.status()).toBe(202);
		await interruptedRequest;
		const dbBeforeCrash = openPersonalAgentDatabase(currentServer.dbPath);
		try {
			const lease = dbBeforeCrash
				.prepare("SELECT owner_pid FROM matter_execution_leases WHERE matter_id = ?")
				.get(matterId!);
			const activeSession = dbBeforeCrash
				.prepare(
					`SELECT pi_session_id, status FROM worker_sessions
					 WHERE matter_id = ? AND member_id = 'product-manager' AND context_key LIKE '%board%'
					 ORDER BY rowid DESC LIMIT 1`,
				)
				.get(matterId!);
			expect(Number(lease?.owner_pid)).toBe(currentServer.pid);
			expect(activeSession?.status).toBe("active");
			expect(activeSession?.pi_session_id).toBe(sessionIdBeforeCrash);
		} finally {
			dbBeforeCrash.close();
		}

		await currentServer.killHard();
		server = undefined;
		currentServer = undefined;
		blockedResponse?.destroy();
		await new Promise((resolveWait) => setTimeout(resolveWait, 250));

		currentServer = await startServer(false);
		server = currentServer;
		const recoveredBoardResponse = await page.request.get(
			`${currentServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/board`,
		);
		expect(recoveredBoardResponse.ok()).toBe(true);
		const recoveredBoard = (await recoveredBoardResponse.json()) as {
			members: Array<{ agentId: string; status: string }>;
		};
		expect(recoveredBoard.members.find((member) => member.agentId === "coordinator")?.status).toBe("stopped");
		const recoveryDb = openPersonalAgentDatabase(currentServer.dbPath);
		try {
			const recoveredEvents = new PersonalAgentStore(recoveryDb).listEvents(matterId!, {
				eventType: "monitor_alert",
				order: "asc",
			}).events;
			expect(
				recoveredEvents.some(
					(event) =>
						event.payload.reason === "host_restart_interrupted" &&
						Array.isArray(event.payload.interruptedAgentIds) &&
						event.payload.interruptedAgentIds.includes("coordinator"),
				),
			).toBe(true);
		} finally {
			recoveryDb.close();
		}
		await page.goto(`${currentServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);

		const resumedDispatch = await page.request.post(
			`${currentServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/messages`,
			{ data: { prompt: "Explicitly resume the interrupted Board work.", mode: "dispatch" } },
		);
		expect(resumedDispatch.status()).toBe(202);
		await resumedRequest;
		await expect(page.getByText("Local Board response 3")).toBeVisible();
		const resumedSession = readLatestCoordinatorSession();
		expect(resumedSession?.pi_session_id).toBe(sessionIdBeforeCrash);
		expect(resumedSession?.status).toBe("idle");
		expect(modelRequests[2]).toContain("Local Board response 1");
		expect(requestCount).toBe(3);
	} finally {
		await currentServer?.stop();
		server = undefined;
		if (fakeApi?.listening) await new Promise<void>((resolveClose) => fakeApi?.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("forced host termination is recovered after reusing the same database", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-crash-recovery-"));
	let matterId = "";

	try {
		server = await startIsolatedPaServer({ authMode: "personal", persistentRunDir: persistentDir });
		const crashedServer = server;
		const db = openPersonalAgentDatabase(crashedServer.dbPath);
		try {
			const store = new PersonalAgentStore(db);
			const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
			for (const template of templates) {
				store.upsertMember({
					id: template.id,
					templateId: template.id,
					displayName: template.name,
					roleTitle: template.title,
					isPrimaryContact: template.isPrimaryContact,
					keywords: template.keywords,
				});
			}
			const org = store.ensureDefaultOrganization();
			const matter = store.createMatter({
				title: "Board forced termination recovery",
				leadMemberId: "product-manager",
				collaborationMode: "board",
				coordinatorMemberId: "product-manager",
				orgId: org.id,
			});
			matterId = matter.id;
			store.upsertBoardMember({
				matterId,
				agentId: "coordinator",
				sourceMemberId: "product-manager",
				displayName: "Coordinator",
				boardRole: "coordinator",
				status: "waiting",
			});
			store.upsertBoardMember({
				matterId,
				agentId: "builder-crash",
				displayName: "Interrupted Builder",
				boardRole: "builder",
				status: "working",
				activePostNo: 1,
			});
			store.createBoardPost({
				matterId,
				authorType: "agent",
				authorId: "coordinator",
				kind: "assign",
				mentions: ["builder-crash"],
				summary: "Unfinished assignment survives the host crash",
			});
			db.prepare("INSERT INTO matter_execution_leases (matter_id, owner_id, owner_pid) VALUES (?, ?, ?)").run(
				matterId,
				"crashed-host-owner",
				crashedServer.pid,
			);
		} finally {
			db.close();
		}
		await crashedServer.killHard();

		server = await startIsolatedPaServer({ authMode: "personal", persistentRunDir: persistentDir });
		const restartedServer = server;
		const boardUrl = restartedServer.baseUrl + "/api/matters/" + encodeURIComponent(matterId) + "/board";
		const recoveredResponse = await page.request.get(boardUrl);
		expect(recoveredResponse.ok()).toBe(true);
		const recoveredSnapshot = (await recoveredResponse.json()) as {
			members: Array<{ agentId: string; status: string; lastReadPostNo: number }>;
			latestPostNo: number;
		};
		expect(recoveredSnapshot.members.find((member) => member.agentId === "builder-crash")).toMatchObject({
			status: "stopped",
			lastReadPostNo: 0,
		});
		expect(recoveredSnapshot.latestPostNo).toBe(1);

		await page.goto(restartedServer.baseUrl + "/#/chats/" + encodeURIComponent(matterId));
		await expect(page.getByText(/宿主在上次运行期间意外停止，Board 协作已中断/)).toBeVisible();
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		await pane.getByRole("tab", { name: "事件轨迹" }).click();
		const recoveryEvent = pane
			.locator(".board-event-row.is-alert")
			.filter({ hasText: "上次 Board 运行可能已中断" });
		await expect(recoveryEvent).toBeVisible();
		await expect(recoveryEvent).toContainText("检查未处理帖子与外部操作后再手动恢复");

		await pane.getByRole("tab", { name: "成员" }).click();
		const interruptedMember = pane.locator(".board-member-card", { hasText: "@builder-crash" });
		await interruptedMember.getByText("成员详情与操作", { exact: true }).click();
		await interruptedMember.getByRole("button", { name: "恢复" }).click();
		await expect(interruptedMember.getByRole("button", { name: "暂停" })).toBeVisible();
	} finally {
		await server?.stop();
		server = undefined;
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("pending Board clarification survives host restart and remains answerable", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-pending-clarification-restart-"));
	let matterId = "";

	try {
		server = await startIsolatedPaServer({ authMode: "personal", persistentRunDir: persistentDir });
		const firstServer = server;
		const db = openPersonalAgentDatabase(firstServer.dbPath);
		try {
			const store = new PersonalAgentStore(db);
			const org = store.ensureDefaultOrganization();
			const matter = store.createMatter({
				title: "Board pending clarification restart",
				leadMemberId: "product-manager",
				collaborationMode: "board",
				coordinatorMemberId: "product-manager",
				orgId: org.id,
			});
			matterId = matter.id;
			store.upsertBoardMember({
				matterId,
				agentId: "coordinator",
				sourceMemberId: "product-manager",
				displayName: "Coordinator",
				boardRole: "coordinator",
				status: "waiting",
			});
			store.upsertBoardMember({
				matterId,
				agentId: "builder-clarification",
				sourceMemberId: "engineering-manager",
				displayName: "Builder waiting for a human decision",
				boardRole: "builder",
				status: "working",
				activePostNo: 1,
			});
			store.upsertBoardMember({
				matterId,
				agentId: "builder-unlinked",
				displayName: "Builder with missing decision link",
				boardRole: "builder",
				status: "blocked_human",
			});
			store.createBoardPost({
				matterId,
				authorType: "agent",
				authorId: "coordinator",
				kind: "assign",
				mentions: ["builder-clarification"],
				summary: "Check the configuration contract",
			});
			const clarification = store.createBoardPost({
				matterId,
				authorType: "agent",
				authorId: "builder-clarification",
				kind: "clarification",
				mentions: ["user"],
				summary: "Should the existing config remain compatible?",
				body: "The migration changes a default. Please confirm whether compatibility takes priority.",
			});
			store.updateBoardMemberState(matterId, "builder-clarification", {
				status: "blocked_human",
				lastReadPostNo: 1,
			});
			store.updateMatterStatus(matterId, "waiting_user");
			store.appendMessage({
				matterId,
				channel: "user",
				senderType: "member",
				senderId: "product-manager",
				content: `${clarification.summary}\n\n${clarification.body}`,
				metadata: {
					boardPostNo: clarification.postNo,
					humanDecision: {
						version: 1,
						status: "pending",
						revision: 1,
						requests: [
							{
								id: `bclar_${clarification.postNo}`,
								kind: "clarification",
								question: clarification.summary,
								context: clarification.body,
							},
						],
					},
				},
			});
			// A later post by the same member has no saved decision link and must not be selected.
			store.createBoardPost({
				matterId,
				authorType: "agent",
				authorId: "builder-clarification",
				kind: "clarification",
				mentions: ["user"],
				summary: "Unlinked clarification must not replace the pending decision",
			});
		} finally {
			db.close();
		}

		await firstServer.killHard();
		server = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			port: firstServer.port,
		});
		const restartedServer = server;
		const boardUrl = `${restartedServer.baseUrl}/api/matters/${encodeURIComponent(matterId)}/board`;
		const snapshotResponse = await page.request.get(boardUrl);
		expect(snapshotResponse.ok()).toBe(true);
		const snapshot = (await snapshotResponse.json()) as {
			members: Array<{ agentId: string; status: string; lastReadPostNo: number }>;
			latestPostNo: number;
		};
		expect(snapshot.members.find((member) => member.agentId === "builder-clarification")).toMatchObject({
			status: "blocked_human",
			lastReadPostNo: 1,
		});
		expect(snapshot.latestPostNo).toBe(3);

		const recoveredDb = openPersonalAgentDatabase(restartedServer.dbPath);
		try {
			const recoveredStore = new PersonalAgentStore(recoveredDb);
			expect(recoveredStore.getMatter(matterId)?.status).toBe("waiting_user");
			expect(
				recoveredStore.listEvents(matterId, { eventType: "monitor_alert" }).events.some(
					(event) => event.payload.reason === "host_restart_interrupted",
				),
			).toBe(false);
		} finally {
			recoveredDb.close();
		}

		await page.goto(`${restartedServer.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
		await expect(page.getByText("Should the existing config remain compatible?", { exact: true })).toBeVisible();
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		const overview = pane.getByRole("region", { name: "协作概览" });
		await expect(overview).toContainText("需要你处理 · 2");
		await expect(overview).toContainText("Builder with missing decision link 等待人工确认，无法确定关联澄清帖");
		await expect(overview).not.toContainText("Unlinked clarification");
		await overview.getByRole("button", { name: /Should the existing config remain compatible\?/ }).click();
		await expect(pane.getByRole("tab", { name: /公告板/ })).toHaveAttribute("aria-selected", "true");
		await expect(pane.getByText("Should the existing config remain compatible?")).toBeVisible();
		await pane.getByRole("tab", { name: "成员" }).click();
		await expect(pane.locator(".board-member-card", { hasText: "@builder-clarification" })).toContainText(
			"待人工确认",
		);
		await pane.getByRole("tab", { name: "公告板" }).click();
		await expect(pane.getByText("Should the existing config remain compatible?")).toBeVisible();

		const answerResponse = await page.request.post(`${boardUrl}/posts`, {
			data: {
				kind: "clarification",
				mentions: ["builder-clarification"],
				summary: "Keep the existing config compatible",
				body: "Preserve the current default and make the new behavior opt-in.",
				autoResume: false,
			},
		});
		expect(answerResponse.status()).toBe(201);
		await pane.getByPlaceholder("搜索 #帖号、作者、@提及或摘要…").fill("");
		await expect(pane.getByText("Keep the existing config compatible")).toBeVisible();
		await pane.getByRole("tab", { name: "成员" }).click();
		await expect(overview).toContainText("需要你处理 · 1");
		await expect(overview).not.toContainText("Should the existing config remain compatible?");
		const afterAnswerResponse = await page.request.get(boardUrl);
		const afterAnswer = (await afterAnswerResponse.json()) as {
			members: Array<{ agentId: string; status: string }>;
			latestPostNo: number;
		};
		expect(afterAnswer.members.find((member) => member.agentId === "builder-clarification")?.status).toBe("waiting");
		expect(afterAnswer.latestPostNo).toBe(4);
		const finalDb = openPersonalAgentDatabase(restartedServer.dbPath);
		try {
			expect(new PersonalAgentStore(finalDb).getMatter(matterId)?.status).toBe("open");
		} finally {
			finalDb.close();
		}
	} finally {
		await server?.stop();
		server = undefined;
		await rm(persistentDir, { recursive: true, force: true });
	}
});
