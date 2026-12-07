import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findInstalledPiWebAccess } from "../packages/server/src/extensions/web-access/package.ts";
import {
	buildRuntimeOverview,
	createPersonalAgentServer,
	DialogBroker,
	openPersonalAgentDatabase,
	PersonalAgentStore,
	PreviewManager,
	type RuntimeOverviewPayload,
	resolveBuiltinExtensionPath,
} from "../packages/server/src/index.ts";

test("pi-web-access discovery uses the user package manifest and confines its entry to the package", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pa-web-access-package-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const root = join(dir, "npm", "pi-web-access");
	const manifest = join(root, "package.json");
	mkdirSync(join(root, "dist"), { recursive: true });
	writeFileSync(join(root, "dist", "index.js"), "export default () => {};");
	const writeManifest = (entry: string) =>
		writeFileSync(
			manifest,
			JSON.stringify({ name: "pi-web-access", version: "0.48.0", pi: { extensions: [entry] } }),
		);
	const printPackage = (scope: "User" | "Project") => async () =>
		`${scope} packages:\n  npm:pi-web-access@0.48.0\n    ${root}\n`;

	writeManifest("./dist");
	assert.deepEqual(await findInstalledPiWebAccess("pi", printPackage("User")), {
		entry: realpathSync(join(root, "dist", "index.js")),
		version: "0.48.0",
	});
	assert.equal(await findInstalledPiWebAccess("pi", printPackage("Project")), null);
	writeManifest("../../");
	assert.equal(await findInstalledPiWebAccess("pi", printPackage("User")), null);
});

test("GET /api/runtime reports Pi base, built-in 0.10.1 extensions, and collaborator redaction", async (t) => {
	const tempDir = mkdtempSync(join(tmpdir(), "pa-runtime-settings-"));
	t.after(() => rmSync(tempDir, { recursive: true, force: true }));

	const customExtFile = join(tempDir, "custom-audit-ext.ts");
	writeFileSync(customExtFile, "export default function customExt() {}\n", "utf8");
	const missingExtFile = join(tempDir, "missing-ext.ts");
	const prevExts = process.env.PA_PI_EXTENSIONS;
	process.env.PA_PI_EXTENSIONS = `${customExtFile},${missingExtFile},builtin:telemetry`;
	t.after(() => {
		if (prevExts === undefined) delete process.env.PA_PI_EXTENSIONS;
		else process.env.PA_PI_EXTENSIONS = prevExts;
	});

	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const owner = store.setupInitialAdmin({
		email: "owner@runtime.test",
		password: "TestPass123!",
		displayName: "Owner",
	});
	const collaborator = store.createUser({
		email: "reviewer@runtime.test",
		password: "TestPass123!",
		displayName: "Alice",
		status: "active",
	});
	const ownerToken = store.createSession(owner.id).rawToken;
	const collaboratorToken = store.createSession(collaborator.id).rawToken;

	const { server } = createPersonalAgentServer({
		store,
		previewManager: new PreviewManager(),
		dialogBroker: new DialogBroker(),
		defaultCwd: tempDir,
		dataDir: tempDir,
		requireAuth: true,
		probePiCli: async () => ({
			available: true,
			executable: "pi",
			version: "1.5.2",
			error: null,
		}),
	});

	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
	t.after(() => new Promise<void>((resolveClose) => server.close(() => resolveClose())));
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const baseUrl = `http://127.0.0.1:${address.port}`;

	const unauthRes = await fetch(`${baseUrl}/api/runtime`);
	assert.equal(unauthRes.status, 401);

	const ownerRes = await fetch(`${baseUrl}/api/runtime`, {
		headers: { Authorization: `Bearer ${ownerToken}` },
	});
	assert.equal(ownerRes.status, 200);
	const ownerPayload = (await ownerRes.json()) as RuntimeOverviewPayload;

	assert.equal(ownerPayload.base.name, "Pi CLI");
	assert.equal(ownerPayload.base.available, true);
	assert.equal(ownerPayload.base.version, "1.5.2");
	assert.equal(ownerPayload.base.pathsRedacted, false);
	assert.equal(ownerPayload.base.defaultCwd, tempDir);
	assert.deepEqual(
		ownerPayload.base.isolationModes.map((mode) => mode.id),
		["personal", "team"],
	);

	const unifiedBoardExt = ownerPayload.extensions.find((ext) => ext.id === "builtin-unified-board");
	assert.ok(unifiedBoardExt);
	assert.equal(unifiedBoardExt.status, "conditional");
	assert.ok(unifiedBoardExt.registeredTools.includes("background_command"));
	assert.match(unifiedBoardExt.description, /不持有工作区写锁/);
	assert.equal(unifiedBoardExt.fileStatus, "present");

	const spaceExt = ownerPayload.extensions.find((ext) => ext.id === "builtin-space");
	assert.ok(spaceExt);
	assert.equal(spaceExt.status, "conditional");
	assert.match(spaceExt.description, /目录式/);
	assert.deepEqual(spaceExt.registeredTools, ["read_space", "save_space_page"]);

	assert.equal(ownerPayload.extensions.find((ext) => ext.name === "visualize")?.status, "conditional");
	assert.equal(ownerPayload.extensions.find((ext) => ext.name === "next-steps")?.status, "conditional");
	assert.ok(
		["conditional", "inactive"].includes(
			ownerPayload.extensions.find((ext) => ext.name === "pi-web-access")?.status ?? "",
		),
	);
	assert.equal(ownerPayload.extensions.find((ext) => ext.name === "spec-graph")?.status, "conditional");
	assert.equal(ownerPayload.base.isolationModes[0]?.label, "个人版");
	assert.equal(ownerPayload.base.isolationModes[0]?.usage, "对照");
	assert.equal(ownerPayload.base.isolationModes[1]?.label, "团队版");
	assert.equal(ownerPayload.base.isolationModes[1]?.usage, "当前实例");
	assert.match(ownerPayload.base.isolationModes[0]?.extensionsPolicy ?? "", /Skills/);
	assert.match(ownerPayload.base.isolationModes[1]?.extensionsPolicy ?? "", /不自动带入|always/);
	assert.match(
		ownerPayload.configSections
			.find((section) => section.id === "orchestrator")
			?.items.find((item) => item.key === "writeQueue")?.value ?? "",
		/后台命令不持锁/,
	);

	const presentCustom = ownerPayload.extensions.find((ext) => ext.name === "custom-audit-ext.ts");
	assert.ok(presentCustom);
	assert.equal(presentCustom.sourceKind, "operator_env");
	assert.equal(presentCustom.status, "inactive");
	assert.equal(presentCustom.entryPath, customExtFile);

	const missingCustom = ownerPayload.extensions.find((ext) => ext.name === "missing-ext.ts");
	assert.ok(missingCustom);
	assert.equal(missingCustom.status, "error");
	assert.equal(missingCustom.fileStatus, "missing");

	const collabRes = await fetch(`${baseUrl}/api/runtime`, {
		headers: { Authorization: `Bearer ${collaboratorToken}` },
	});
	assert.equal(collabRes.status, 200);
	const collabPayload = (await collabRes.json()) as RuntimeOverviewPayload;
	assert.equal(collabPayload.base.pathsRedacted, true);
	assert.equal(
		collabPayload.extensions.find((ext) => ext.name === "custom-audit-ext.ts")?.entryPath,
		"custom-audit-ext.ts",
	);
});

test("buildRuntimeOverview lists every pi list user package for the owner only", async (t) => {
	const tempDir = mkdtempSync(join(tmpdir(), "pa-runtime-packages-"));
	t.after(() => rmSync(tempDir, { recursive: true, force: true }));
	const listing = [
		"User packages:",
		"  git:github.com/civaapple-alt/pi-extensions",
		`    ${join(tempDir, "pi-extensions")}`,
		"  git:github.com/backnotprop/pstack",
		`    ${join(tempDir, "pstack")}`,
		"  npm:pi-web-access@0.48.0 (filtered)",
		`    ${join(tempDir, "pi-web-access")}`,
		"",
		"Project packages:",
		"  npm:ignored",
		`    ${join(tempDir, "ignored")}`,
	].join("\n");
	const listPiPackages = async () => listing;
	const probePiCli = async () => ({
		available: true,
		executable: "pi",
		version: "1.0.0",
		error: null,
	});
	const config = {
		defaultCwd: tempDir,
		sessionDir: null,
		noSession: true,
		extensions: [],
	};

	const owner = await buildRuntimeOverview({ config, isOwner: true, probePiCli, listPiPackages });
	assert.deepEqual(
		owner.piUserPackages.map((pkg) => pkg.name),
		["pi-extensions", "pstack", "pi-web-access"],
	);
	assert.equal(owner.piUserPackages[0]?.id, "git:github.com/civaapple-alt/pi-extensions");
	assert.equal(owner.piUserPackages[2]?.path, join(tempDir, "pi-web-access"));
	assert.equal(
		owner.piUserPackages.some((pkg) => pkg.id === "npm:ignored"),
		false,
	);

	const collaborator = await buildRuntimeOverview({ config, isOwner: false, probePiCli, listPiPackages });
	assert.deepEqual(
		collaborator.piUserPackages.map((pkg) => ({ name: pkg.name, path: pkg.path })),
		[{ name: "pi-web-access", path: null }],
	);
});

test("buildRuntimeOverview reports missing Pi CLI and resolves all 0.10.1 builtin extensions", async (t) => {
	const tempDir = mkdtempSync(join(tmpdir(), "pa-runtime-missing-"));
	t.after(() => rmSync(tempDir, { recursive: true, force: true }));

	const payload = await buildRuntimeOverview({
		config: {
			defaultCwd: tempDir,
			sessionDir: null,
			noSession: true,
			extensions: [],
		},
		activeProfileNames: ["planner", "worker"],
		isOwner: true,
		probePiCli: async () => ({
			available: false,
			executable: "pi",
			version: null,
			error: "未在 PATH 中找到 pi 命令",
		}),
	});

	assert.equal(payload.base.available, false);
	assert.equal(payload.base.version, null);
	assert.match(payload.base.probeError ?? "", /pi/);
	assert.equal(payload.base.sessionMode, "no_session");
	assert.deepEqual(payload.piUserPackages, []);

	assert.ok(statSync(resolveBuiltinExtensionPath("unified-board")).isFile());
	assert.ok(statSync(resolveBuiltinExtensionPath("space")).isFile());
	assert.ok(statSync(resolveBuiltinExtensionPath("ask-user-question")).isFile());
	assert.ok(statSync(resolveBuiltinExtensionPath("workflow")).isFile());
	assert.ok(statSync(resolveBuiltinExtensionPath("visualize")).isFile());
});

test("web access mounts only after installation and a configured provider key", async (t) => {
	const { prepareWebAccessForWorker } = await import("../packages/server/src/extensions/web-access/runtime.ts");
	const dir = mkdtempSync(join(tmpdir(), "pa-s6-web-config-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const envFilePath = join(dir, ".env");
	const store = { getPlatformSettings: () => ({ webSearchProvider: "exa" as const }) } as Parameters<
		typeof prepareWebAccessForWorker
	>[0]["store"];
	const installed = async () => ({ entry: join(dir, "index.js"), version: "test" });
	assert.equal(await prepareWebAccessForWorker({ store, envFilePath, findPackage: async () => null }), null);
	writeFileSync(envFilePath, "EXA_API_KEY=fixture-key\n");
	const configured = await prepareWebAccessForWorker({ store, envFilePath, findPackage: installed });
	assert.equal(configured?.entry, join(dir, "index.js"));
	assert.ok(configured?.tools.includes("web_search"));
	assert.equal(configured?.env.PA_WEB_SEARCH_PROVIDER, "exa");
});

test("defaultCwd stays on host root when only defaultWorkspacesRoot is provided (web-search .env path)", async (t) => {
	const { readWebAccessEnvFromDotEnv, resolveEnvFilePath } = await import(
		"../packages/server/src/extensions/env-credentials.ts"
	);
	const rootDir = mkdtempSync(join(tmpdir(), "pa-web-env-root-"));
	const workspacesRoot = join(rootDir, ".data", "team-workspaces");
	t.after(() => rmSync(rootDir, { recursive: true, force: true }));
	mkdirSync(workspacesRoot, { recursive: true });
	writeFileSync(join(rootDir, ".env"), "DEEPSEEK_API_KEY=fixture-deepseek\n");

	assert.equal((await readWebAccessEnvFromDotEnv(resolveEnvFilePath(workspacesRoot))).DEEPSEEK_API_KEY, undefined);
	assert.equal((await readWebAccessEnvFromDotEnv(resolveEnvFilePath(rootDir))).DEEPSEEK_API_KEY, "fixture-deepseek");

	const db = openPersonalAgentDatabase(":memory:");
	t.after(() => db.close());
	const store = new PersonalAgentStore(db);
	const { server } = createPersonalAgentServer({
		store,
		previewManager: new PreviewManager(),
		dialogBroker: new DialogBroker(),
		defaultWorkspacesRoot: workspacesRoot,
		requireAuth: false,
		// Intentionally omit defaultCwd — must not inherit workspacesRoot for .env resolution.
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
	t.after(() => new Promise<void>((resolveClose) => server.close(() => resolveClose())));
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const runtimeRes = await fetch(`http://127.0.0.1:${address.port}/api/runtime`);
	assert.equal(runtimeRes.status, 200);
	const runtimePayload = (await runtimeRes.json()) as RuntimeOverviewPayload;
	assert.notEqual(runtimePayload.base.defaultCwd, workspacesRoot);
	assert.equal(runtimePayload.base.defaultCwd, process.cwd());
});
