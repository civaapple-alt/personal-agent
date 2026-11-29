import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

/** The organisation role reset must show the resolved default, not a non-existent "role default model". */

let server: IsolatedPaServer | undefined;

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

test("organisation AI roles say 沿用默认配置 and show the resolved platform model", async ({ page }) => {
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-org-inherit-"));
	// The catalog probe needs a reachable local endpoint; no paid provider is contacted.
	const piAgentDir = join(persistentDir, "pi-agent");
	await mkdir(piAgentDir, { recursive: true });
	const localEndpoint = createServer((_request, response) => {
		response.writeHead(200, { "content-type": "application/json" });
		response.end(JSON.stringify({ data: [] }));
	});
	await new Promise<void>((resolveListen, rejectListen) => {
		localEndpoint.once("error", rejectListen);
		localEndpoint.listen(0, "127.0.0.1", resolveListen);
	});
	const address = localEndpoint.address();
	if (!address || typeof address === "string") throw new Error("Local fake endpoint did not start");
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
	try {
		server = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			piOffline: false,
			defaultModelSelection: { provider: "platform-provider", model: "platform-model", thinkingLevel: "low" },
		});
		const host = server;
		await page.goto(host.baseUrl);
		// Open the organisation settings through the workbench menu, like a user would.
		await page.getByRole("button", { name: "展开工作台与设置菜单" }).click();
		await page.getByRole("menuitem", { name: /^组织/ }).click();
		await page.getByRole("tab", { name: /AI 角色与主联系人/ }).click();

		const inheritPicker = page.getByRole("button", { name: /沿用默认配置/ }).first();
		await expect(inheritPicker).toBeVisible();
		// The resolved platform default is shown, including its thinking level.
		await expect(inheritPicker).toContainText("platform-provider / platform-model · low");
		// The old wording claimed a role default model that does not exist.
		await expect(page.getByText("沿用角色默认模型")).toHaveCount(0);
	} finally {
		await server?.stop();
		server = undefined;
		if (localEndpoint.listening) await new Promise<void>((resolveClose) => localEndpoint.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});
