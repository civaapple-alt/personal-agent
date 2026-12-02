import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;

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
	const switched = await page.request.patch(
		`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId)}`,
		{ data: { collaborationMode: "lead" } },
	);
	expect(switched.status()).toBe(200);
	await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
	const strip = page.getByRole("region", { name: "公告板协作状态" });
	await expect(strip.getByRole("button", { name: "切回轻量主责" })).toHaveCount(0);
	await expect(strip.getByRole("button", { name: "升级为 Board 团队交付" })).toHaveCount(0);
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
	await expect(pane.getByRole("tab", { name: "成员" })).toBeVisible();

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
	await expect(workingCard).toBeVisible();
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
	await expect(pane.getByText("Lead 委托记录", { exact: true })).toHaveCount(0);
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
	await expect(pane.getByRole("button", { name: "@coordinator", exact: true })).toHaveCount(0);
	await expect(pane.getByRole("button", { name: "@product-manager", exact: true })).toBeVisible();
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
