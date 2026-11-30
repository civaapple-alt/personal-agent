import { expect, test } from "@playwright/test";
import { createServer, request as httpRequest } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
