import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

/** Superadmin 「Board 常用模型池」: choose, save, reload, and keep unavailable entries visible. */

let server: IsolatedPaServer | undefined;

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

test("superadmin saves the Board model pool and unavailable saved entries stay visible", async ({ page }) => {
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-pool-admin-"));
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
	try {
		server = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			piOffline: false,
			seedBoard: true,
		});
		const host = server;
		await page.goto(host.baseUrl);
		await page.getByRole("button", { name: "展开工作台与设置菜单" }).click();
		await page.getByRole("menuitem", { name: /超管控制台/ }).click();
		await page.getByRole("tab", { name: "平台安全边界" }).click();

		const pool = page.getByRole("region", { name: "平台安全边界" });
		await expect(pool.getByRole("heading", { name: "Board 常用模型池" })).toBeVisible();
		// The catalogue comes from the current Pi account, never from a hardcoded list.
		await expect(pool.getByText(/当前 Pi 可用模型/)).toBeVisible();
		await pool.getByRole("checkbox", { name: "启用 Board 自动配模" }).check();
		// Choose the first catalogue chip: the pool is filled from the current Pi catalogue, whose providers
		// depend on the machine, so the spec must not hardcode a model id.
		const firstChip = pool.locator("button[aria-pressed]").first();
		const chosenLabel = (await firstChip.textContent())?.trim() ?? "";
		expect(chosenLabel.length).toBeGreaterThan(0);
		await firstChip.click();
		await pool.getByLabel("Builder 默认模型").selectOption({ index: 1 });
		await pool.getByRole("button", { name: "保存平台配置" }).click();
		await expect(page.getByText("平台配置已保存")).toBeVisible();

		// Reload proves the pool round-trips through platform settings.
		await page.reload();
		await page.getByRole("button", { name: "展开工作台与设置菜单" }).click();
		await page.getByRole("menuitem", { name: /超管控制台/ }).click();
		await page.getByRole("tab", { name: "平台安全边界" }).click();
		const reloaded = page.getByRole("region", { name: "平台安全边界" });
		await expect(reloaded.getByRole("checkbox", { name: "启用 Board 自动配模" })).toBeChecked();
		await expect(
			reloaded.getByRole("list", { name: "已选常用模型" }).getByText(chosenLabel, { exact: false }).first(),
		).toBeVisible();

		// A new selection outside the current Pi catalogue is rejected by the server, not silently saved.
		const rejected = await page.request.patch(`${host.baseUrl}/api/admin/settings`, {
			data: {
				boardModelPool: {
					enabled: true,
					models: [{ provider: "ghost-provider", model: "ghost-model" }],
					builderDefault: null,
					verifierDefault: null,
				},
			},
		});
		expect(rejected.ok()).toBe(false);

		// An already saved entry that the refreshed catalogue no longer offers stays visible for correction.
		const db = openPersonalAgentDatabase(host.dbPath);
		try {
			const store = new PersonalAgentStore(db, { spacesDir: `${host.tempDir}/spaces` });
			store.updatePlatformSettings({
				boardModelPool: {
					enabled: true,
					models: [{ provider: "retired-provider", model: "retired-model" }],
					builderDefault: null,
					verifierDefault: null,
				},
			});
		} finally {
			db.close();
		}
		await page.reload();
		await page.getByRole("button", { name: "展开工作台与设置菜单" }).click();
		await page.getByRole("menuitem", { name: /超管控制台/ }).click();
		await page.getByRole("tab", { name: "平台安全边界" }).click();
		const savedEntries = page.getByRole("region", { name: "平台安全边界" }).getByRole("list", { name: "已选常用模型" });
		await expect(savedEntries.getByText("retired-provider / retired-model")).toBeVisible();
		await expect(savedEntries.getByText("当前不可用")).toBeVisible();
	} finally {
		await server?.stop();
		server = undefined;
		if (localEndpoint.listening) await new Promise<void>((resolveClose) => localEndpoint.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});
