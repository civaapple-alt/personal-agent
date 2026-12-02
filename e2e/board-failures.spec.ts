import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";
import { finishLocalToolCallResponse } from "./fixtures/board-model.ts";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;

test.beforeEach(async () => {
	server = await startIsolatedPaServer({ authMode: "personal", seedBoard: true });
});

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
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
	await expect(interruptedMember).toContainText("已暂停");
	await interruptedMember.getByText("成员详情", { exact: true }).click();
	// Pure-observation card exposes no manual pause/resume buttons; explicit API resume transitions status to waiting.
	await expect(interruptedMember.getByRole("button", { name: "暂停" })).toHaveCount(0);
	const resumeResp = await page.request.patch(
		`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/board/members/verifier-qa`,
		{ data: { action: "resume" } },
	);
	expect(resumeResp.ok()).toBe(true);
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
