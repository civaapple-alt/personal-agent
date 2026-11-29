import { expect, test } from "@playwright/test";
import { createServer, type ServerResponse } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;

function chatChunk(id: string, delta: Record<string, unknown>, finishReason: string | null = null): string {
	return JSON.stringify({
		id,
		object: "chat.completion.chunk",
		created: 1,
		model: "fake-chat",
		choices: [{ index: 0, delta, finish_reason: finishReason }],
	});
}

function beginChatResponse(response: ServerResponse): string {
	response.writeHead(200, {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
		connection: "keep-alive",
	});
	const id = `chatcmpl-segments-${Date.now()}`;
	response.write(`data: ${chatChunk(id, { role: "assistant" })}\n\n`);
	return id;
}

function finishToolResponse(response: ServerResponse, responseNo: number, text: string, toolName: string): void {
	const id = beginChatResponse(response);
	const command = toolName === "powershell" ? `Write-Output 'segment-${responseNo}'` : `printf 'segment-${responseNo}\\n'`;
	response.write(`data: ${chatChunk(id, { content: text })}\n\n`);
	response.write(
		`data: ${chatChunk(id, {
			tool_calls: [
				{
					index: 0,
					id: `call-segment-${responseNo}`,
					type: "function",
					function: { name: toolName, arguments: JSON.stringify({ command }) },
				},
			],
		})}\n\n`,
	);
	response.write(`data: ${chatChunk(id, {}, "tool_calls")}\n\n`);
	response.end("data: [DONE]\n\n");
}

function startFinalResponse(response: ServerResponse, text: string): string {
	const id = beginChatResponse(response);
	response.write(`data: ${chatChunk(id, { content: text })}\n\n`);
	return id;
}

function finishFinalResponse(response: ServerResponse, id: string): void {
	response.write(`data: ${chatChunk(id, {}, "stop")}\n\n`);
	response.end("data: [DONE]\n\n");
}

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

test("keeps assistant segments separate during streaming, refresh, and final history", async ({ page }) => {
	test.setTimeout(60_000);
	const pageErrors: Error[] = [];
	page.on("pageerror", (error) => pageErrors.push(error));
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-streaming-segments-"));
	let fakeApi: ReturnType<typeof createServer> | undefined;
	let blockedResponse: ServerResponse | undefined;
	let finalResponseId = "";
	let modelRequestCount = 0;
	let signalFinalRequest: () => void = () => {};
	const finalRequestStarted = new Promise<void>((resolve) => {
		signalFinalRequest = resolve;
	});
	const toolName = process.platform === "win32" ? "powershell" : "bash";

	try {
		fakeApi = createServer(async (request, response) => {
			for await (const _chunk of request) {
				// Consume the request before writing a complete local model response.
			}
			modelRequestCount += 1;
			if (modelRequestCount === 1) {
				finishToolResponse(response, modelRequestCount, "第一段阶段回复。", toolName);
				return;
			}
			if (modelRequestCount === 2) {
				finishToolResponse(response, modelRequestCount, "第二段阶段回复。", toolName);
				return;
			}
			if (modelRequestCount === 3) {
				blockedResponse = response;
				finalResponseId = startFinalResponse(response, "最终回复。");
				signalFinalRequest();
			}
		});
		await new Promise<void>((resolveListen, rejectListen) => {
			fakeApi?.once("error", rejectListen);
			fakeApi?.listen(0, "127.0.0.1", resolveListen);
		});
		const address = fakeApi.address();
		if (!address || typeof address === "string") throw new Error("Local fake model endpoint did not start");
		const piAgentDir = join(persistentDir, "pi-agent");
		await mkdir(piAgentDir, { recursive: true });
		await writeFile(
			join(piAgentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${address.port}/v1`,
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

		server = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			piOffline: false,
			defaultModelSelection: { provider: "localtest", model: "fake-chat" },
		});
		const activeServer = server;
		const created = await page.request.post(`${activeServer.baseUrl}/api/matters`, {
			data: {
				mode: "discussion",
				title: "流式阶段回复分段验证",
				prompt: "准备验证分段回复",
				collaborationMode: "lead",
			},
		});
		expect(created.status()).toBe(201);
		const { matter } = (await created.json()) as { matter: { id: string } };
		await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matter.id)}`);
		await expect(page.locator(".sidebar-footer-bar .pill.live")).toBeVisible();
		const dispatch = await page.request.post(`${activeServer.baseUrl}/api/matters/${encodeURIComponent(matter.id)}/messages`, {
			data: { prompt: "分两段整理后给出最终回复", mode: "dispatch" },
		});
		expect(dispatch.status()).toBe(202);

		await finalRequestStarted;
		await expect(page.getByText("阶段回复 1", { exact: true })).toBeVisible();
		await expect(page.getByText("阶段回复 2", { exact: true })).toBeVisible();
		await expect(page.getByText("第一段阶段回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("第二段阶段回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("最终回复。", { exact: true })).toBeVisible();

		await page.reload();
		await expect(page.getByText("阶段回复 1", { exact: true })).toBeVisible();
		await expect(page.getByText("阶段回复 2", { exact: true })).toBeVisible();
		await expect(page.getByText("第一段阶段回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("第二段阶段回复。", { exact: true })).toBeVisible();

		if (!blockedResponse) throw new Error("Final model response was not paused");
		finishFinalResponse(blockedResponse, finalResponseId);
		blockedResponse = undefined;
		await expect(page.getByText("最终回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("第一段阶段回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("第二段阶段回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("阶段回复 1", { exact: true })).toBeVisible();
		await expect(page.getByText("阶段回复 2", { exact: true })).toBeVisible();

		await page.reload();
		await expect(page.getByText("最终回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("第一段阶段回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("第二段阶段回复。", { exact: true })).toBeVisible();
		await expect(page.getByText("阶段回复 1", { exact: true })).toBeVisible();
		await expect(page.getByText("阶段回复 2", { exact: true })).toBeVisible();
		expect(modelRequestCount).toBe(3);
		expect(pageErrors, `Unexpected uncaught page errors: ${pageErrors.map((error) => error.message).join("; ")}`).toEqual([]);
	} finally {
		blockedResponse?.destroy();
		await server?.stop();
		server = undefined;
		if (fakeApi?.listening) await new Promise<void>((resolveClose) => fakeApi?.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});
