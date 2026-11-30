import { expect, test } from "@playwright/test";
import { createServer, type ServerResponse } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

/** Same-turn model evidence: the pane must show 「本轮实际」 from the worker startup, before the run ends. */

let server: IsolatedPaServer | undefined;

function chatChunk(id: string, delta: Record<string, string>, finishReason: string | null = null): string {
	return JSON.stringify({
		id,
		object: "chat.completion.chunk",
		created: 1,
		model: "fake-chat",
		choices: [{ index: 0, delta, finish_reason: finishReason }],
	});
}

async function streamSlowReply(response: ServerResponse, holdMs: number): Promise<void> {
	const id = "chatcmpl-e2e-model-runs";
	response.writeHead(200, {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
		connection: "keep-alive",
	});
	response.write(`data: ${chatChunk(id, { role: "assistant" })}\n\n`);
	response.write(`data: ${chatChunk(id, { content: "正在核对实际模型。" })}\n\n`);
	// Keeping the stream open leaves the turn active while the assertion runs.
	await new Promise((resolve) => setTimeout(resolve, holdMs));
	response.write(`data: ${chatChunk(id, {}, "stop")}\n\n`);
	response.end("data: [DONE]\n\n");
}

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

test("a running turn shows 本轮实际 from the worker startup SSE event", async ({ page }) => {
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-model-runs-live-"));
	const fakeApi = createServer(async (_request, response) => {
		await streamSlowReply(response, 12_000);
	});
	try {
		await new Promise<void>((resolveListen, rejectListen) => {
			fakeApi.once("error", rejectListen);
			fakeApi.listen(0, "127.0.0.1", resolveListen);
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
			seedLead: true,
			defaultModelSelection: { provider: "localtest", model: "fake-chat" },
		});
		const activeServer = server;
		const matterId = activeServer.seededLeadMatterId!;
		const matterUrl = `${activeServer.baseUrl}/api/matters/${encodeURIComponent(matterId)}`;

		// The pane is opened before any run starts, so the evidence can only arrive over SSE afterwards.
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`${activeServer.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
		await page.getByRole("button", { name: "打开侧栏" }).click();
		const pane = page.getByRole("region", { name: "事项右侧面板" });
		await pane.getByRole("button", { name: /团队公告板/ }).click();
		await pane.getByLabel("参与者 Product Manager（主责）").getByText("成员详情", { exact: true }).click();
		await pane.getByLabel("参与者 Product Manager（主责）").getByText("模型与配置", { exact: true }).click();
		const leadModel = pane.getByLabel("实际模型 Product Manager");
		await expect(leadModel).toBeVisible();
		// Seeded evidence describes an earlier turn: the headline is not 本轮实际 yet.
		await expect(leadModel).toContainText("最近实际");

		const dispatch = await page.request.post(`${matterUrl}/messages`, {
			data: { prompt: "核对本轮实际模型。", mode: "dispatch" },
		});
		expect(dispatch.status(), await dispatch.text()).toBe(202);

		// While the turn is still running, the startup event must already have updated the card.
		await expect
			.poll(
				async () => {
					const detail = (await (await page.request.get(matterUrl)).json()) as {
						activeRun?: { sourceUserMessageId?: string } | null;
					};
					const cardText = (await leadModel.textContent()) ?? "";
					return {
						running: Boolean(detail.activeRun),
						liveModel: cardText.includes("本轮实际") && cardText.includes("localtest / fake-chat"),
					};
				},
				{ timeout: 30_000, intervals: [250, 500, 1000] },
			)
			.toEqual({ running: true, liveModel: true });

		// The earlier turn stays in the per-turn history instead of being overwritten.
		await leadModel.getByText(/按回合查看实际模型/).click();
		await expect(leadModel).toContainText("opencode-go / model-b · low");
	} finally {
		// Stop the isolated server before removing its directory: it appends teardown output to its log.
		await server?.stop();
		server = undefined;
		if (fakeApi.listening) await new Promise<void>((resolveClose) => fakeApi.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});
