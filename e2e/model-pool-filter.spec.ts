import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

/** A non-empty 常用模型池 filters every picker; an empty pool keeps the full Pi catalogue (P-0919 S3R). */

let server: IsolatedPaServer | undefined;

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

async function openOrgRolePicker(page: import("@playwright/test").Page, baseUrl: string) {
	await page.goto(baseUrl);
	await page.getByRole("button", { name: "展开工作台与设置菜单" }).click();
	await page.getByRole("menuitem", { name: /^组织/ }).click();
	await page.getByRole("tab", { name: /AI 角色与主联系人/ }).click();
	const picker = page.getByRole("button", { name: /供应商与模型 ·/ }).first();
	await picker.click();
	return page.getByRole("dialog", { name: "供应商与模型" }).last();
}

test("an empty pool offers the full catalogue and a non-empty one only its entries", async ({ page }) => {
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-pool-filter-"));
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
	const model = (id: string) => ({
		id,
		name: id,
		reasoning: true,
		input: ["text"],
		contextWindow: 4096,
		maxTokens: 256,
	});
	await writeFile(
		join(piAgentDir, "models.json"),
		JSON.stringify({
			providers: {
				localtest: {
					baseUrl: `http://127.0.0.1:${address.port}/v1`,
					api: "openai-completions",
					apiKey: "local-test-key",
					models: [model("fake-chat"), model("fake-chat-2")],
				},
			},
		}),
	);
	try {
		server = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			piOffline: false,
		});
		const host = server;

		// Empty pool: the organisation picker still offers the whole current Pi catalogue.
		const fullPicker = await openOrgRolePicker(page, host.baseUrl);
		await expect(fullPicker.getByRole("list", { name: "可选模型" })).toBeVisible();
		await expect(fullPicker.getByRole("button", { name: /fake-chat/ }).first()).toBeVisible();
		await expect(fullPicker.getByText(/仅可从此处的常用模型池选择/)).toHaveCount(0);
		await page.keyboard.press("Escape");

		// A non-empty pool narrows the same picker to its exact entries.
		const growPool = await page.request.patch(`${host.baseUrl}/api/admin/settings`, {
			data: {
				boardModelPool: {
					enabled: false,
					// Explicit level only: the picker must not offer 「由 Pi 决定」 for this entry.
					models: [{ provider: "localtest", model: "fake-chat-2", thinkingLevel: "high" }],
					builderDefault: null,
					verifierDefault: null,
				},
			},
		});
		expect(growPool.ok()).toBe(true);
		const filteredPicker = await openOrgRolePicker(page, host.baseUrl);
		await expect(filteredPicker.getByText(/仅可从此处的常用模型池选择/)).toBeVisible();
		await expect(
			filteredPicker.getByRole("list", { name: "可选模型" }).getByRole("button", { name: /^fake-chat-2/ }),
		).toHaveCount(1);
		await expect(
			filteredPicker.getByRole("list", { name: "可选模型" }).getByRole("button", { name: /^fake-chat\s*localtest$|^fake-chat[^-]/ }),
		).toHaveCount(0);
		await page.keyboard.press("Escape");

		// A saved selection outside the pool stays visible but is not offered again.
		const db = openPersonalAgentDatabase(host.dbPath);
		try {
			const store = new PersonalAgentStore(db, { spacesDir: `${host.tempDir}/spaces` });
			const orgId = store.ensureDefaultOrganization().id;
			store.setOrgAiRolesBatch(orgId, [
				{
					memberId: "engineering-manager",
					enabled: true,
					isPrimaryContact: true,
					providerOverride: "localtest",
					modelOverride: "fake-chat",
				},
			]);
		} finally {
			db.close();
		}
		const legacyPage = await openOrgRolePicker(page, host.baseUrl);
		await expect(legacyPage.getByText(/当前不在常用池/)).toBeVisible();
		await expect(
			legacyPage.getByRole("list", { name: "可选模型" }).getByRole("button", { name: /^fake-chat[^-]/ }),
		).toHaveCount(0);
	} finally {
		await server?.stop();
		server = undefined;
		if (localEndpoint.listening) await new Promise<void>((resolveClose) => localEndpoint.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("explicit-only pool models never offer an unspecified level and preselect a valid one", async ({ page }) => {
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-pool-levels-"));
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
	const model = (id: string) => ({
		id,
		name: id,
		reasoning: true,
		input: ["text"],
		contextWindow: 4096,
		maxTokens: 256,
	});
	await writeFile(
		join(piAgentDir, "models.json"),
		JSON.stringify({
			providers: {
				localtest: {
					baseUrl: `http://127.0.0.1:${address.port}/v1`,
					api: "openai-completions",
					apiKey: "local-test-key",
					models: [model("fake-chat"), model("fake-chat-2")],
				},
			},
		}),
	);
	try {
		server = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			piOffline: false,
		});
		const host = server;
		// One explicit-only entry (●high) and one entry that allows any level.
		const pool = await page.request.patch(`${host.baseUrl}/api/admin/settings`, {
			data: {
				boardModelPool: {
					enabled: false,
					models: [
						{ provider: "localtest", model: "fake-chat-2", thinkingLevel: "high" },
						{ provider: "localtest", model: "fake-chat" },
					],
					builderDefault: null,
					verifierDefault: null,
				},
			},
		});
		expect(pool.ok()).toBe(true);

		const picker = await openOrgRolePicker(page, host.baseUrl);
		const list = picker.getByRole("list", { name: "可选模型" });
		// Selecting the explicit-only model preselects its only allowed level, so no 「由 Pi 决定」 remains.
		await list.getByRole("button", { name: /^fake-chat-2/ }).click();
		const explicitLevels = picker.getByLabel("思考等级");
		await expect(explicitLevels).toHaveValue("high");
		await expect(explicitLevels.getByRole("option", { name: /由 Pi 决定/ })).toHaveCount(0);
		// The unspecified-allowed entry keeps the option (the search box follows the previous pick).
		await picker.getByLabel("搜索模型").fill("fake-chat");
		await list.getByRole("button", { name: "fake-chat localtest", exact: true }).click();
		await expect(picker.getByLabel("思考等级").getByRole("option", { name: /由 Pi 决定/ })).toHaveCount(1);
	} finally {
		await server?.stop();
		server = undefined;
		if (localEndpoint.listening) await new Promise<void>((resolveClose) => localEndpoint.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("a legacy value without a level shows an explicit placeholder instead of a fake selected level", async ({
	page,
}) => {
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-pool-legacy-"));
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
						{ id: "fake-chat", name: "fake-chat", reasoning: true, input: ["text"], contextWindow: 4096, maxTokens: 256 },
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
		});
		const host = server;
		expect(
			(
				await page.request.patch(`${host.baseUrl}/api/admin/settings`, {
					data: {
						boardModelPool: {
							enabled: false,
							models: [{ provider: "localtest", model: "fake-chat", thinkingLevel: "high" }],
							builderDefault: null,
							verifierDefault: null,
						},
					},
				})
			).ok(),
		).toBe(true);
		// Legacy organisation override saved before the pool: this model, no thinking level.
		const db = openPersonalAgentDatabase(host.dbPath);
		try {
			const store = new PersonalAgentStore(db, { spacesDir: `${host.tempDir}/spaces` });
			store.setOrgAiRolesBatch(store.ensureDefaultOrganization().id, [
				{
					memberId: "engineering-manager",
					enabled: true,
					isPrimaryContact: true,
					providerOverride: "localtest",
					modelOverride: "fake-chat",
				},
			]);
		} finally {
			db.close();
		}

		const picker = await openOrgRolePicker(page, host.baseUrl);
		const levelSelect = picker.getByLabel("思考等级");
		// The native select must not present the first allowed level as if it were the saved one.
		await expect(levelSelect).toHaveValue("");
		await expect(levelSelect.getByRole("option", { name: "未指定（当前组合不在常用池）" })).toHaveCount(1);
		await expect(levelSelect.getByRole("option", { name: "未指定（当前组合不在常用池）" })).toBeDisabled();
		await expect(levelSelect.getByRole("option", { name: "high" })).toHaveCount(1);
		// The existing outside-pool warning is untouched by this state.
		await expect(picker.getByText(/当前不在常用池/)).toHaveCount(0);
		// Choosing the valid level clears the placeholder.
		await levelSelect.selectOption("high");
		await expect(levelSelect).toHaveValue("high");
		await expect(levelSelect.getByRole("option", { name: "未指定（当前组合不在常用池）" })).toHaveCount(0);
	} finally {
		await server?.stop();
		server = undefined;
		if (localEndpoint.listening) await new Promise<void>((resolveClose) => localEndpoint.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});
