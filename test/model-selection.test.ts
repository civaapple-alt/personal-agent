import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import test from "node:test";
import { TeamOrchestrator } from "../packages/server/src/orchestrator/team-orchestrator.ts";
import {
	BUILTIN_ROLE_ARCHITECT_TEMPLATE,
	ROLE_ARCHITECT_MEMBER_ID,
} from "../packages/server/src/roles/role-architect.ts";
import {
	loadRoleTemplatesFromDir,
	parseRoleTemplateMarkdown,
	serializeRoleTemplateMarkdown,
} from "../packages/server/src/roles/template-loader.ts";
import type { ModelSelection, PiModelCatalog } from "../packages/server/src/rpc/model-selection.ts";
import type { ThinkingLevel } from "../packages/server/src/rpc/types.ts";
import { createPersonalAgentServer } from "../packages/server/src/server/app.ts";
import { DialogBroker } from "../packages/server/src/server/dialog-broker.ts";
import { PreviewManager } from "../packages/server/src/server/preview-manager.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";
import { invokeTool, reportReady } from "./worker-helpers.ts";

const piDefault = { provider: "opencode-go", model: "deepseek-v4.1-flash", thinkingLevel: "high" } as const;
const platformModel = { provider: "test-provider", model: "platform", thinkingLevel: "low" } as const;
const orgModel = { provider: "test-provider", model: "org-lead", thinkingLevel: "high" } as const;
const matterModel = { provider: "test-provider", model: "matter-lead", thinkingLevel: "low" } as const;
const observerModel = { provider: "test-provider", model: "org-qa", thinkingLevel: "high" } as const;
const catalog: PiModelCatalog = {
	defaultModel: piDefault,
	models: [piDefault, platformModel, orgModel, matterModel, observerModel].map(({ provider, model }) => ({
		provider,
		model,
		name: model,
		thinkingLevels: ["low", "high"],
	})),
};

test("shared role definitions accept legacy fields and omit execution settings on export", async () => {
	const raw = await readFile(resolve("pi-extensions/roles/roles/engineering-manager.md"), "utf8");
	assert.doesNotMatch(raw, /^(defaultProvider|defaultModel|thinkingLevel):/m);
	const legacy = raw.replace(/^---\n/, "---\ndefaultProvider: old\ndefaultModel: custom\nthinkingLevel: high\n");
	const modern = parseRoleTemplateMarkdown(raw);
	assert.deepEqual(parseRoleTemplateMarkdown(legacy), modern);
	assert.doesNotMatch(serializeRoleTemplateMarkdown(modern), /^(defaultProvider|defaultModel|thinkingLevel):/m);
});

test("Pi defaults, platform, organization and matter model settings resolve in order on the same Pi session", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "pa-model-selection-"));
	const db = openPersonalAgentDatabase(join(root, "state.db"));
	const store = new PersonalAgentStore(db);
	const organization = store.ensureDefaultOrganization();
	const templates = [...(await loadRoleTemplatesFromDir(resolve("roles"))), BUILTIN_ROLE_ARCHITECT_TEMPLATE];
	const executions: Array<{ member: string | undefined; selection: ModelSelection; sessionId: string }> = [];
	const sessions = new Map<string, ModelSelection>();
	const orchestrator = new TeamOrchestrator({
		store,
		templates,
		defaultCwd: root,
		readPiModels: async (selection) => ({
			...catalog,
			defaultModel: selection ? { ...selection, thinkingLevel: "high" } : piDefault,
		}),
		workerFactory(options) {
			const sessionId = options.sessionFile ? basename(options.sessionFile) : randomUUID();
			const sessionFile = options.sessionFile ?? join(root, sessionId);
			let selection = sessions.get(sessionId) ?? piDefault;
			return {
				async start() {
					if (!options.sessionFile)
						await writeFile(
							sessionFile,
							`${JSON.stringify({ type: "session", id: sessionId, cwd: options.cwd })}\n`,
						);
					await reportReady(options);
				},
				async stop() {},
				async getState() {
					return {
						sessionFile,
						sessionId,
						model: { provider: selection.provider, id: selection.model },
						thinkingLevel: selection.thinkingLevel,
					};
				},
				async setModel(provider, model) {
					selection = { provider, model };
					return { provider, id: model };
				},
				async getAvailableThinkingLevels(): Promise<ThinkingLevel[]> {
					return ["low", "high"];
				},
				async setThinkingLevel(thinkingLevel) {
					selection = { ...selection, thinkingLevel };
				},
				onNotice: () => () => {},
				setDialogHandler() {},
				async runPromptAndWait(prompt) {
					executions.push({ member: options.env?.PA_MEMBER_ID, selection, sessionId });
					sessions.set(sessionId, selection);
					if (prompt.trimEnd().endsWith("\n\nask-qa"))
						await invokeTool(options, "delegate_to_member", { memberId: "qa-manager", task: "review-model" });
					return {
						disposition: "started",
						aborted: false,
						assistantText: "done",
						assistantMessages: [],
						toolExecutions: [],
						notices: [],
						dialogs: [],
						events: [],
					};
				},
			};
		},
	});
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager: new PreviewManager(),
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	t.after(async () => {
		await orchestrator.shutdown();
		server.closeAllConnections();
		await new Promise<void>((done) => server.close(() => done()));
		db.close();
		await rm(root, { recursive: true, force: true });
	});
	const request = (path: string, method = "GET", body?: unknown) =>
		fetch(`http://127.0.0.1:${address.port}${path}`, {
			method,
			headers: { "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	const create = {
		orgId: organization.id,
		preferredMemberId: "engineering-manager",
		aiMemberIds: ["engineering-manager", "qa-manager"],
		consultMemberIds: ["qa-manager"],
		prompt: "start",
	};

	const available = (await (await request("/api/models")).json()) as PiModelCatalog & {
		platformDefault: ModelSelection | null;
	};
	assert.deepEqual(available.defaultModel, piDefault);
	assert.equal(available.platformDefault, null);
	const alternateDefault = await (await request("/api/models?provider=test-provider&model=matter-lead")).json();
	assert.deepEqual(alternateDefault, { defaultModel: { ...matterModel, thinkingLevel: "high" } });
	assert.equal(
		(await request("/api/matters", "POST", { ...create, modelSelection: { ...matterModel, thinkingLevel: "max" } }))
			.status,
		400,
	);
	const created = await request("/api/matters", "POST", create);
	assert.equal(created.status, 202);
	const { matter } = (await created.json()) as { matter: { id: string } };
	await waitUntil(() => !orchestrator.isMatterRunning(matter.id));
	assert.deepEqual(executions[0]?.selection, piDefault);

	assert.equal((await request("/api/admin/settings", "PATCH", { defaultModelSelection: platformModel })).status, 200);
	assert.deepEqual(store.getPlatformSettings().defaultModelSelection, platformModel);
	const orgPath = `/api/organizations/${organization.id}/ai-roles`;
	const setOrg = (lead: ModelSelection | null) =>
		request(orgPath, "PUT", {
			roles: [
				{ memberId: "engineering-manager", enabled: true, isPrimaryContact: true, modelSelection: lead },
				{ memberId: "qa-manager", enabled: true, modelSelection: observerModel },
			],
		});
	assert.equal((await setOrg(orgModel)).status, 200);
	const matterPath = `/api/matters/${matter.id}`;
	const setMatterModel = (modelSelection: ModelSelection | null) => request(matterPath, "PATCH", { modelSelection });
	assert.equal((await setMatterModel(matterModel)).status, 200);
	assert.deepEqual(store.getMatter(matter.id)?.modelSelection, matterModel);
	const turn = async (prompt: string) => {
		assert.equal((await request(`${matterPath}/messages`, "POST", { prompt })).status, 202);
		await waitUntil(() => !orchestrator.isMatterRunning(matter.id));
	};
	await turn("ask-qa");
	assert.deepEqual(executions[1]?.selection, matterModel);
	assert.deepEqual(executions[2]?.selection, observerModel);
	assert.equal(executions[2]?.member, "qa-manager");

	assert.equal((await setMatterModel(null)).status, 200);
	await turn("organization");
	assert.deepEqual(executions[3]?.selection, orgModel);
	assert.equal((await setOrg(null)).status, 200);
	await turn("platform");
	assert.deepEqual(executions[4]?.selection, platformModel);
	assert.equal((await request("/api/admin/settings", "PATCH", { defaultModelSelection: null })).status, 200);
	await turn("Pi again");
	assert.deepEqual(executions[5]?.selection, piDefault);
	assert.equal(
		new Set(executions.filter((item) => item.member === "engineering-manager").map(({ sessionId }) => sessionId))
			.size,
		1,
	);

	const explicit = await request("/api/matters", "POST", { ...create, modelSelection: matterModel });
	assert.equal(explicit.status, 202);
	const { matter: second } = (await explicit.json()) as { matter: { id: string; modelSelection: unknown } };
	await waitUntil(() => !orchestrator.isMatterRunning(second.id));
	assert.deepEqual(second.modelSelection, matterModel);
	assert.deepEqual(executions[6]?.selection, matterModel);

	const architect = await request("/api/matters", "POST", {
		orgId: organization.id,
		preferredMemberId: ROLE_ARCHITECT_MEMBER_ID,
		aiMemberIds: [ROLE_ARCHITECT_MEMBER_ID],
		prompt: "Plan an isolated role",
		modelSelection: matterModel,
	});
	assert.equal(architect.status, 202);
	const { matter: architectMatter } = (await architect.json()) as { matter: { id: string } };
	await waitUntil(() => !orchestrator.isMatterRunning(architectMatter.id));
	assert.equal(executions[7]?.member, ROLE_ARCHITECT_MEMBER_ID);
	// An architect that is the matter lead still receives the matter override, exactly as before.
	assert.deepEqual(executions[7]?.selection, matterModel);
	const architectPath = `/api/matters/${architectMatter.id}`;
	assert.equal((await request(architectPath, "PATCH", { modelSelection: platformModel })).status, 200);
	assert.equal((await request(`${architectPath}/messages`, "POST", { prompt: "Continue planning" })).status, 202);
	await waitUntil(() => !orchestrator.isMatterRunning(architectMatter.id));
	assert.deepEqual(executions[8]?.selection, platformModel);
	assert.equal(executions[7]?.sessionId, executions[8]?.sessionId);

	assert.equal(
		(
			await request(`/api/matters/${second.id}/messages`, "POST", {
				prompt: "Review the current roles",
				preferredMemberId: ROLE_ARCHITECT_MEMBER_ID,
			})
		).status,
		202,
	);
	await waitUntil(() => !orchestrator.isMatterRunning(second.id));
	assert.equal(executions[9]?.member, ROLE_ARCHITECT_MEMBER_ID);
	assert.deepEqual(executions[9]?.selection, piDefault);

	// The composer's 「主责模型」 applies to the matter lead only: an additional @mentioned speaker keeps its
	// own organisation configuration instead of inheriting the matter override.
	assert.equal((await setOrg(orgModel)).status, 200);
	assert.equal((await request(`/api/matters/${second.id}`, "PATCH", { discussionAiEnabled: true })).status, 200);
	const beforeDiscussion = executions.length;
	const discussionResponse = await request(`/api/matters/${second.id}/messages`, "POST", {
		mode: "discussion",
		prompt: "@engineering-manager @qa-manager Compare the two proposals",
	});
	// A discussion turn may settle inline (201) or run in the background (202).
	assert.ok([201, 202].includes(discussionResponse.status), String(discussionResponse.status));
	await waitUntil(() => !orchestrator.isMatterRunning(second.id));
	const discussionExecutions = executions.slice(beforeDiscussion);
	assert.deepEqual(discussionExecutions.map((item) => item.member).sort(), ["engineering-manager", "qa-manager"]);
	const leadExecution = discussionExecutions.find((item) => item.member === "engineering-manager");
	const mentionedExecution = discussionExecutions.find((item) => item.member === "qa-manager");
	// The matter lead still uses the matter override ...
	assert.deepEqual(leadExecution?.selection, matterModel);
	// ... while the extra mentioned speaker uses its own organisation override, never the matter override.
	assert.deepEqual(mentionedExecution?.selection, observerModel);
	assert.notDeepEqual(mentionedExecution?.selection, matterModel);
});

test("a non-empty model pool rejects new out-of-pool choices across every write path", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "pa-pool-write-"));
	const db = openPersonalAgentDatabase(join(root, "state.db"));
	const store = new PersonalAgentStore(db);
	const organization = store.ensureDefaultOrganization();
	const templates = await loadRoleTemplatesFromDir(resolve("roles"));
	const orchestrator = new TeamOrchestrator({
		store,
		templates,
		defaultCwd: root,
		readPiModels: async () => catalog,
		workerFactory: () => {
			throw new Error("model pool write tests never execute a worker");
		},
	});
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager: new PreviewManager(),
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	t.after(async () => {
		await orchestrator.shutdown();
		server.closeAllConnections();
		await new Promise<void>((done) => server.close(() => done()));
		db.close();
		await rm(root, { recursive: true, force: true });
	});
	const request = (path: string, method = "GET", body?: unknown) =>
		fetch(`http://127.0.0.1:${address.port}${path}`, {
			method,
			headers: { "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	const inPool = platformModel;
	const outside = observerModel;
	const setPool = (models: Array<typeof inPool | typeof outside>) =>
		request("/api/admin/settings", "PATCH", {
			boardModelPool: { enabled: false, models, builderDefault: null, verifierDefault: null },
		});
	assert.equal((await setPool([inPool])).status, 200);
	assert.equal(store.getPlatformSettings().boardModelPool.models.length, 1);

	// Global default, organisation roles, matter settings and Board member override all reject pool misses,
	// even though Board auto-configuration is disabled.
	const rejectedGlobal = await request("/api/admin/settings", "PATCH", { defaultModelSelection: outside });
	assert.equal(rejectedGlobal.status, 400);
	assert.match(await rejectedGlobal.text(), /常用模型池/);
	// Managing the pool itself is the explicit bypass that may add any currently available model.
	const growPool = await setPool([inPool, outside]);
	assert.equal(growPool.status, 200);
	assert.equal(store.getPlatformSettings().boardModelPool.models.length, 2);
	assert.equal((await setPool([inPool])).status, 200);

	const orgPath = `/api/organizations/${organization.id}/ai-roles`;
	const rejectedOrg = await request(orgPath, "PUT", {
		roles: [{ memberId: "engineering-manager", enabled: true, isPrimaryContact: true, modelSelection: outside }],
	});
	assert.equal(rejectedOrg.status, 400);
	assert.match(await rejectedOrg.text(), /常用模型池/);
	const acceptedOrg = await request(orgPath, "PUT", {
		roles: [{ memberId: "engineering-manager", enabled: true, isPrimaryContact: true, modelSelection: inPool }],
	});
	assert.equal(acceptedOrg.status, 200);

	// Creating a matter with an out-of-pool selection fails before any dispatch happens.
	const rejectedCreate = await request("/api/matters", "POST", {
		orgId: organization.id,
		preferredMemberId: "engineering-manager",
		aiMemberIds: ["engineering-manager"],
		prompt: "pool write path",
		modelSelection: outside,
	});
	assert.equal(rejectedCreate.status, 400);
	assert.match(await rejectedCreate.text(), /常用模型池/);
	const matter = store.createMatter({
		title: "pool write path",
		leadMemberId: "engineering-manager",
		orgId: organization.id,
	});
	const rejectedMatter = await request(`/api/matters/${matter.id}`, "PATCH", { modelSelection: outside });
	assert.equal(rejectedMatter.status, 400);
	assert.match(await rejectedMatter.text(), /常用模型池/);
	assert.equal((await request(`/api/matters/${matter.id}`, "PATCH", { modelSelection: inPool })).status, 200);
	// Unrelated updates and legacy reads keep working.
	assert.equal((await request(`/api/matters/${matter.id}`, "PATCH", { title: "renamed" })).status, 200);
	store.updateMatterModelSelection(matter.id, outside);
	const legacyRead = await request(`/api/matters/${matter.id}`);
	assert.equal(legacyRead.status, 200);
	assert.deepEqual(store.getMatter(matter.id)?.modelSelection, outside);

	const boardMatter = store.createMatter({
		title: "board pool",
		leadMemberId: "product-manager",
		collaborationMode: "board",
		coordinatorMemberId: "product-manager",
		orgId: organization.id,
	});
	store.upsertBoardMember({
		matterId: boardMatter.id,
		agentId: "builder-1",
		sourceMemberId: "engineering-manager",
		displayName: "Builder",
		boardRole: "builder",
		status: "waiting",
	});
	const memberPath = `/api/matters/${boardMatter.id}/board/members/builder-1`;
	const rejectedMember = await request(memberPath, "PATCH", { modelOverride: outside });
	assert.equal(rejectedMember.status, 400);
	assert.match(await rejectedMember.text(), /常用模型池/);
	assert.equal((await request(memberPath, "PATCH", { modelOverride: inPool })).status, 200);
	// A legacy override written before the pool existed stays readable and updateable on other fields.
	store.updateBoardMemberState(boardMatter.id, "builder-1", { modelOverride: outside });
	assert.equal((await request(memberPath, "PATCH", { action: "pause" })).status, 200);
	assert.deepEqual(store.getBoardMember(boardMatter.id, "builder-1")?.modelOverride, outside);

	// An empty pool restores the full catalogue for every write path.
	assert.equal((await setPool([])).status, 200);
	assert.equal((await request("/api/admin/settings", "PATCH", { defaultModelSelection: outside })).status, 200);
	// Model swap is only allowed while the member is waiting.
	assert.equal((await request(memberPath, "PATCH", { action: "resume" })).status, 200);
	assert.equal((await request(memberPath, "PATCH", { modelOverride: outside })).status, 200);
});

async function waitUntil(condition: () => boolean) {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (condition()) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.fail("Matter turn did not settle");
}
