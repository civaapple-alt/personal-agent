import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import skillCaptureExtension from "../pa-extensions/skill-capture/pi/index.ts";
import spaceExtension from "../pa-extensions/space/pi/index.ts";
import type { PiHostToolExtensionApi } from "../pa-extensions/worker-runtime/pi/bridge-client.ts";
import workerRuntimeExtension from "../pa-extensions/worker-runtime/pi/index.ts";
import { resolveBuiltinExtensionPath } from "../packages/server/src/extensions/builtin-paths.ts";
import {
	isGuideTopic,
	isWorkbenchTopic,
	readWorkbenchGuide,
	WORKBENCH_TOPICS,
} from "../packages/server/src/extensions/workbench-help/catalog.ts";
import type { DecisionClassifier } from "../packages/server/src/orchestrator/architect/system-one.ts";
import {
	type DispatchProgressEvent,
	type RpcWorkerLike,
	TeamOrchestrator,
} from "../packages/server/src/orchestrator/team-orchestrator.ts";
import { BUILTIN_ROLE_ARCHITECT_TEMPLATE } from "../packages/server/src/roles/role-architect.ts";
import { loadRoleTemplatesFromDir } from "../packages/server/src/roles/template-loader.ts";
import type {
	PiRpcWorkerOptions,
	PromptRunResult,
	RunPromptOptions,
} from "../packages/server/src/rpc/pi-rpc-worker.ts";
import { createPersonalAgentServer } from "../packages/server/src/server/app.ts";
import { DialogBroker } from "../packages/server/src/server/dialog-broker.ts";
import { PreviewManager } from "../packages/server/src/server/preview-manager.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";
import type { Matter, MatterMessage } from "../packages/server/src/storage/types.ts";
import delegationExtension from "../pi-extensions/delegation/index.ts";
import humanQuestionExtension from "../pi-extensions/human-question/index.ts";
import { invokeTool } from "./worker-helpers.ts";

type Tool = Parameters<PiHostToolExtensionApi["registerTool"]>[0];
type Responder = (worker: SessionWorker, prompt: string, options: RunPromptOptions) => Promise<string>;

/** Model fixture, but uses the shipped Pi extension, authenticated HTTP bridge and real session files. */
class SessionWorker implements RpcWorkerLike {
	readonly options: PiRpcWorkerOptions;
	readonly tools = new Map<string, Tool>();
	readonly sessionId: string;
	readonly sessionFile: string;
	toolExecutions: PromptRunResult["toolExecutions"] = [];
	assistantMessages: PromptRunResult["assistantMessages"] = [];
	priorTranscript = "";
	stopped = false;
	prompt = "";
	idleSuspendActive = false;
	idleSuspendCount = 0;
	private readonly respond: Responder;
	private readonly eventListeners = new Set<(event: { type: string; [key: string]: unknown }) => void>();
	constructor(options: PiRpcWorkerOptions, respond: Responder) {
		this.options = options;
		this.respond = respond;
		this.sessionId = options.sessionFile?.split("/").at(-1)?.replace(".jsonl", "") ?? randomUUID();
		this.sessionFile = options.sessionFile ?? join(options.sessionDir ?? options.cwd!, `${this.sessionId}.jsonl`);
	}
	async start(): Promise<void> {
		await mkdir(this.options.sessionDir ?? this.options.cwd!, { recursive: true });
		if (this.options.sessionFile) this.priorTranscript = await readFile(this.sessionFile, "utf8");
		else
			await writeFile(
				this.sessionFile,
				`${JSON.stringify({ type: "session", id: this.sessionId, cwd: this.options.cwd })}\n`,
			);
		if (this.options.env?.PA_DECISION_NAME) return;
		let onStart: (() => Promise<void>) | undefined;
		const envBefore = { ...process.env };
		Object.assign(process.env, this.options.env);
		process.env.PA_REQUIRED_TOOLS = "[]";
		try {
			const registerTool: PiHostToolExtensionApi["registerTool"] = (tool) => {
				this.tools.set(tool.name, tool);
			};
			workerRuntimeExtension({
				on: (event, handler) => {
					if (event === "session_start") onStart = handler as () => Promise<void>;
				},
				getActiveTools: () => [
					...new Set([...JSON.parse(this.options.env?.PA_REQUIRED_TOOLS ?? "[]"), ...this.tools.keys()]),
				],
				getAllTools: () =>
					[
						...new Set<string>([
							...JSON.parse(this.options.env?.PA_REQUIRED_TOOLS ?? "[]"),
							...this.tools.keys(),
						]),
					].map((name) => ({ name })),
				setActiveTools: () => {},
			});
			if (this.options.args?.includes(resolveBuiltinExtensionPath("space"))) {
				spaceExtension({ registerTool });
			}
			if (this.options.args?.includes(resolveBuiltinExtensionPath("delegation"))) {
				delegationExtension({ registerTool });
			}
			if (this.options.args?.includes(resolveBuiltinExtensionPath("skill-capture"))) {
				skillCaptureExtension({ registerTool });
			}
			if (this.options.args?.includes(resolveBuiltinExtensionPath("human-question"))) {
				humanQuestionExtension({ registerTool });
			}
		} finally {
			for (const key of Object.keys(this.options.env ?? {})) {
				if (envBefore[key] === undefined) delete process.env[key];
				else process.env[key] = envBefore[key];
			}
		}
		await onStart?.();
	}
	async getState() {
		return { sessionId: this.sessionId, sessionFile: this.sessionFile };
	}
	async stop() {
		this.stopped = true;
	}
	async abort() {}
	suspendIdleTimeout(): () => void {
		this.idleSuspendCount += 1;
		this.idleSuspendActive = true;
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.idleSuspendActive = false;
		};
	}
	onEvent(listener: (event: { type: string; [key: string]: unknown }) => void): () => void {
		this.eventListeners.add(listener);
		return () => {
			this.eventListeners.delete(listener);
		};
	}
	emitEvent(event: { type: string; [key: string]: unknown }) {
		for (const listener of this.eventListeners) listener(event);
	}
	onNotice() {
		return () => {};
	}
	private dialogHandler: Parameters<RpcWorkerLike["setDialogHandler"]>[0];
	setDialogHandler(handler: Parameters<RpcWorkerLike["setDialogHandler"]>[0]) {
		this.dialogHandler = handler;
	}
	async askDialog() {
		return await this.dialogHandler?.({
			type: "extension_ui_request",
			id: "waiting",
			method: "input",
			title: "缺失信息",
		});
	}
	async call(name: string, args: unknown, callId: string = randomUUID(), signal?: AbortSignal) {
		const tool = this.tools.get(name);
		assert.ok(tool, `Missing shipped extension tool: ${name}`);
		return await tool.execute(callId, args, signal);
	}
	async runPromptAndWait(prompt: string, options: RunPromptOptions = {}): Promise<PromptRunResult> {
		this.prompt = prompt;
		await writeFile(
			this.sessionFile,
			`${this.priorTranscript || (await readFile(this.sessionFile, "utf8"))}${JSON.stringify({ role: "user", content: prompt })}\n`,
		);
		const text = await this.respond(this, prompt, options);
		const transcript = await readFile(this.sessionFile, "utf8");
		await writeFile(this.sessionFile, `${transcript}${JSON.stringify({ role: "assistant", content: text })}\n`);
		return {
			disposition: "started",
			aborted: false,
			assistantText: text,
			assistantMessages: this.assistantMessages,
			toolExecutions: this.toolExecutions,
			notices: [],
			dialogs: [],
			events: [],
		};
	}
}

async function fixture(t: test.TestContext, respond: Responder, classifier?: DecisionClassifier) {
	const root = await mkdtemp(join(tmpdir(), "pa-continuity-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const db = openPersonalAgentDatabase(join(root, "data.db"));
	t.after(() => db.close());
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve("roles"));
	const workers: SessionWorker[] = [];
	const options = {
		store,
		templates,
		defaultCwd: root,
		classifier,
		sessionDir: join(root, "sessions"),
		workerFactory: (options: PiRpcWorkerOptions) => {
			const worker = new SessionWorker(options, respond);
			workers.push(worker);
			return worker;
		},
	};
	const orchestrator = new TeamOrchestrator(options);
	const workspace = store.upsertWorkspace({ name: "A", repoPath: root });
	return { root, db, store, templates, workers, options, orchestrator, workspace };
}

test("keeps a Solo matter on the direct execution path even with invalid persisted Board metadata", async (t) => {
	const f = await fixture(t, async () => "Solo direct response");
	const matter = f.store.createMatter({
		title: "Invalid Solo Board metadata",
		leadMemberId: "pi-default",
		collaborationMode: "board",
		coordinatorMemberId: "pi-default",
		workspaceId: f.workspace.id,
		orgId: f.workspace.orgId,
	});
	const result = await f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Run without a Board" });
	assert.equal(result.replyText, "Solo direct response");
	assert.equal(f.store.listBoardMembers(matter.id).length, 0);
});

test("persists intermediate Lead replies as ordered stage messages before the final reply", async (t) => {
	const f = await fixture(t, async (worker) => {
		worker.assistantMessages = [
			{ role: "assistant", content: "第一段阶段回复" },
			{ role: "assistant", content: "第二段阶段回复" },
			{ role: "assistant", content: "最终回复" },
		];
		return "最终回复";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "分段展示并保留回复",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	const messages = f.store.listMessages(result.matter.id, "user");
	assert.deepEqual(
		messages.map((message) => message.content),
		["分段展示并保留回复", "第一段阶段回复", "第二段阶段回复", "最终回复"],
	);
	assert.equal(messages[1]?.metadata?.turnSegment, "intermediate");
	assert.equal(messages[1]?.metadata?.segmentIndex, 1);
	assert.equal(messages[2]?.metadata?.segmentIndex, 2);
	assert.equal(messages[3]?.metadata?.matterLeadReply, true);
});

test("persists completed stage replies and the partial reply when the user stops the turn", async (t) => {
	let notifyStarted!: () => void;
	const started = new Promise<void>((resolve) => {
		notifyStarted = resolve;
	});
	const f = await fixture(t, async (worker, _prompt, options) => {
		worker.assistantMessages = [
			{ role: "assistant", content: "第一段阶段回复" },
			{ role: "assistant", content: "第二段阶段回复" },
			{ role: "assistant", content: "写到一半的回复" },
		];
		notifyStarted();
		await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
		return "写到一半的回复";
	});
	const matter = f.store.createMatter({
		title: "中断保留阶段回复",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	const running = f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "分段展示后停止" });
	await started;
	assert.equal(await f.orchestrator.abortMatter(matter.id), true);
	const result = await running;
	assert.equal(result.runResult.aborted, true);
	const messages = f.store.listMessages(matter.id, "user");
	assert.deepEqual(
		messages.map((message) => message.content),
		["分段展示后停止", "第一段阶段回复", "第二段阶段回复", "[已中断执行]\n\n写到一半的回复"],
	);
	assert.equal(messages[1]?.metadata?.turnSegment, "intermediate");
	assert.equal(messages[1]?.metadata?.segmentIndex, 1);
	assert.equal(messages[1]?.metadata?.aborted, true);
	assert.equal(messages[2]?.metadata?.turnSegment, "intermediate");
	assert.equal(messages[2]?.metadata?.segmentIndex, 2);
	assert.equal(messages[2]?.metadata?.aborted, true);
	assert.equal(messages[3]?.metadata?.aborted, true);
	assert.equal(messages[3]?.metadata?.matterLeadReply, true);
	// No text is duplicated between the last intermediate segment and the final reply.
	assert.ok(!messages[2]?.content.includes("写到一半"));
});

test("workspace writes stay in the workspace without duplicating documents", async (t) => {
	let version = 0;
	const f = await fixture(t, async (worker) => {
		assert.equal(worker.tools.has("publish_deliverable"), false);
		await assert.rejects(
			invokeTool(worker.options, "publish_deliverable", {
				type: "document",
				title: "old",
				content: "old",
				changeNote: "old",
			}),
			/Unsupported tool/,
		);
		version++;
		await writeFile(join(f.root, "plan.md"), `# Plan ${version}`);
		await writeFile(join(f.root, "code.ts"), "export const code = true;");
		worker.toolExecutions = [
			{
				toolCallId: "doc",
				toolName: version === 1 ? "write" : "edit",
				args: { path: "plan.md" },
				result: { content: [] },
				isError: false,
			},
			{ toolCallId: "code", toolName: "write", args: { path: "code.ts" }, result: { content: [] }, isError: false },
			{
				toolCallId: "failed",
				toolName: "write",
				args: { path: "missing.md" },
				result: { error: "failed" },
				isError: true,
			},
			{ toolCallId: "unfinished", toolName: "write", args: { path: "unsettled.md" }, isError: false },
		];
		return "Work complete";
	});
	const first = await f.orchestrator.dispatchMatter({ prompt: "Prepare the plan", workspaceId: f.workspace.id });
	assert.equal(await readFile(join(f.root, "plan.md"), "utf8"), "# Plan 1");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Revise the plan" });
	assert.equal(await readFile(join(f.root, "plan.md"), "utf8"), "# Plan 2");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
});

test("space pages retain draft revisions, reject stale edits, and stay inside the active matter", async (t) => {
	let createdId = "";
	const f = await fixture(t, async (worker) => {
		const created = await worker.call("save_space_page", { title: "Working plan", content: "First draft" });
		const page = (created.details as { result: { page: { id: string; revision: number } } }).result.page;
		createdId = page.id;
		assert.equal(page.revision, 1);
		const read = await worker.call("read_space", { pageId: page.id });
		assert.equal((read.details as { result: { page: { content: string } } }).result.page.content, "First draft");
		await worker.call("save_space_page", {
			pageId: page.id,
			revision: 1,
			title: "Working plan",
			content: "Revised plan",
		});
		await assert.rejects(
			worker.call("save_space_page", { pageId: page.id, revision: 1, title: "Stale", content: "Lost update" }),
			/changed/i,
		);
		await assert.rejects(worker.call("read_space", { pageId: "page_other" }), /not found/i);
		return "Plan saved";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "Save a working plan",
		preferredMemberId: "engineering-manager",
		workspaceId: f.workspace.id,
	});
	assert.ok(createdId);
	const doc = await f.store.spaces.getDocument(createdId);
	assert.equal(doc?.matterId, result.matter.id);
	assert.equal(doc?.content, "Revised plan");
	assert.equal((await f.store.spaces.listDocumentCommits(createdId)).length, 2);
});

test("a human edit during a turn preserves the saved Git revision", async (t) => {
	let pageId = "";
	const f = await fixture(t, async (worker) => {
		const saved = await worker.call("save_space_page", { title: "Shared plan", content: "Role draft" });
		pageId = (saved.details as { result: { page: { id: string } } }).result.page.id;
		assert.ok(
			await f.store.spaces.updateDocument(pageId, {
				revision: 1,
				title: "Shared plan",
				content: "Human update",
				actorId: "human",
			}),
		);
		return "Draft saved";
	});
	const result = await f.orchestrator.dispatchMatter({ prompt: "Prepare plan", workspaceId: f.workspace.id });
	assert.equal((await f.store.spaces.getDocument(pageId))?.content, "Human update");
	const commits = await f.store.spaces.listDocumentCommits(pageId);
	assert.equal(commits.length, 2);
	assert.equal((await f.store.spaces.getDocumentCommitDetail(pageId, commits[1]!.hash))?.content, "Role draft");
	assert.equal(result.matter.id, (await f.store.spaces.getDocument(pageId))?.matterId);
});

test("a later workspace edit leaves the saved space snapshot unchanged", async (t) => {
	const f = await fixture(t, async (worker) => {
		await writeFile(join(f.root, "plan.md"), "Draft");
		await worker.call("save_space_page", { title: "Shared plan", sourcePath: "plan.md" });
		await writeFile(join(f.root, "plan.md"), "Updated draft");
		worker.toolExecutions = [
			{ toolCallId: "edit", toolName: "edit", args: { path: "plan.md" }, result: { content: [] }, isError: false },
		];
		return "Updated";
	});
	const result = await f.orchestrator.dispatchMatter({ prompt: "Update the plan", workspaceId: f.workspace.id });
	const pages = f.store.spaces.listDocuments({ matterId: result.matter.id });
	assert.equal(pages.length, 1);
	assert.equal((await f.store.spaces.getDocument(pages[0]!.id))?.content, "Draft");
	assert.equal(await readFile(join(f.root, "plan.md"), "utf8"), "Updated draft");
});

test("space tools do not expose another matter's private documents", async (t) => {
	let privateId = "";
	const f = await fixture(t, async (worker) => {
		const listed = await worker.call("read_space", {});
		const pages = (listed.details as { result: { pages: Array<{ id: string }> } }).result.pages;
		assert.ok(!pages.some((page) => page.id === privateId));
		await assert.rejects(worker.call("read_space", { pageId: privateId }), /not found/i);
		await assert.rejects(
			worker.call("save_space_page", { pageId: privateId, revision: 1, title: "Secret", content: "overwrite" }),
			/not found/i,
		);
		return "Done";
	});
	const privateMatter = f.store.createMatter({
		title: "private",
		workspaceId: f.workspace.id,
		leadMemberId: "engineering-manager",
		visibility: "private",
	});
	f.store.spaces.ensureAllDefaultSpaces();
	const space = f.store.spaces.listSpaces().find((entry) => entry.workspaceId === f.workspace.id);
	assert.ok(space);
	const doc = await f.store.spaces.createDocument({
		spaceId: space.id,
		matterId: privateMatter.id,
		title: "Secret",
		content: "private content",
		actorId: "owner",
	});
	privateId = doc.id;
	await f.orchestrator.dispatchMatter({ prompt: "Inspect space", workspaceId: f.workspace.id });
	assert.equal((await f.store.spaces.getDocument(privateId))?.content, "private content");
});

test("team discussion is opt-in, preserves the roster, and uses separate Pi sessions", async (t) => {
	const failingPrompt = "@engineering-manager @qa-manager Confirm the second discussion reply";
	const f = await fixture(t, async (worker, prompt) => {
		const memberId = worker.options.env?.PA_MEMBER_ID;
		if (memberId === "qa-manager" && prompt.endsWith(failingPrompt)) throw new Error("Discussion worker failed");
		return `Reply from ${memberId}`;
	});
	const { server } = createPersonalAgentServer({
		store: f.store,
		orchestrator: f.orchestrator,
		templates: f.templates,
		uploadsDir: join(f.root, "uploads"),
		dialogBroker: new DialogBroker(),
		previewManager: new PreviewManager(),
	});
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const url = `http://127.0.0.1:${address.port}`;
	const request = async (path: string, method: "POST" | "PATCH", input: object) => {
		const response = await fetch(url + path, {
			method,
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		});
		const body = await response.json();
		assert.ok(response.ok, JSON.stringify(body));
		return body as {
			aiDiscussionTriggered?: boolean;
			aiDiscussionSkippedReason?: string;
			message: MatterMessage;
			matter: Matter;
		};
	};
	const waitForTurn = async (matterId: string) => {
		const deadline = Date.now() + 5_000;
		while (f.orchestrator.isMatterRunning(matterId) && Date.now() < deadline) {
			await new Promise((wait) => setTimeout(wait, 10));
		}
		assert.equal(f.orchestrator.isMatterRunning(matterId), false);
	};

	const first = await f.orchestrator.dispatchMatter({
		prompt: "Publish the initial design",
		preferredMemberId: "engineering-manager",
		workspaceId: f.workspace.id,
		aiMemberIds: ["engineering-manager", "qa-manager", "product-manager"],
		consultMemberIds: ["qa-manager"],
		observerMemberIds: ["qa-manager"],
	});
	const matterPath = `/api/matters/${first.matter.id}`;
	const initialWorkerCount = f.workers.length;
	const off = await request(`${matterPath}/messages`, "POST", {
		mode: "discussion",
		discussionAi: true,
		prompt: "@qa-manager Review the initial design",
	});
	assert.equal(off.aiDiscussionSkippedReason, "disabled");
	assert.equal(f.workers.length, initialWorkerCount);

	await request(matterPath, "PATCH", { consultMemberIds: [] });
	assert.deepEqual(f.store.getMatter(first.matter.id)?.observerMemberIds, ["qa-manager"]);
	assert.deepEqual(f.store.getMatter(first.matter.id)?.aiMemberIds, [
		"engineering-manager",
		"qa-manager",
		"product-manager",
	]);
	await request(matterPath, "PATCH", { discussionAiEnabled: true });
	const on = await request(`${matterPath}/messages`, "POST", {
		mode: "discussion",
		prompt: "@qa-manager @engineering-manager What should we verify?",
	});
	assert.equal(on.aiDiscussionTriggered, true);
	await waitForTurn(first.matter.id);
	const discussionWorkers = f.workers.slice(initialWorkerCount);
	assert.deepEqual(
		discussionWorkers.map((worker) => worker.options.env?.PA_MEMBER_ID),
		["qa-manager", "engineering-manager"],
	);
	assert.equal(
		discussionWorkers.every((worker) => !worker.tools.has("save_space_page")),
		true,
	);
	assert.equal(
		discussionWorkers.every((worker) => !worker.tools.has("propose_experience")),
		true,
	);
	assert.equal(discussionWorkers[1]?.options.sessionFile, undefined);
	const engineeringArgs = discussionWorkers[1]?.options.args ?? [];
	assert.equal(engineeringArgs[engineeringArgs.indexOf("--tools") + 1], "*");
	assert.match(discussionWorkers[1]?.options.env?.PA_MEMBER_CONTEXT ?? "", /Discussion chat mode/);
	assert.equal(f.store.getMatter(first.matter.id)?.leadMemberId, "engineering-manager");
	assert.equal(f.store.getMatter(first.matter.id)?.status, "open");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
	const messages = f.store.listMessages(first.matter.id, "user");
	assert.equal(messages.filter(({ content }) => content === on.message.content).length, 1);
	assert.deepEqual(
		messages
			.filter(({ metadata }) => metadata?.sourceUserMessageId === on.message.id)
			.map(({ senderId }) => senderId),
		["qa-manager", "engineering-manager"],
	);
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Continue with the verified findings" });
	const resumed = f.workers
		.slice(initialWorkerCount + 2)
		.find((worker) => worker.options.env?.PA_MEMBER_ID === "engineering-manager");
	assert.equal(resumed?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.match(resumed?.prompt ?? "", /\[Discussion reply\].*Reply from qa-manager/);

	const created = await request("/api/matters", "POST", {
		mode: "discussion",
		prompt: "@qa-manager Initial discussion",
		discussionAiEnabled: true,
		preferredMemberId: "engineering-manager",
		aiMemberIds: ["engineering-manager", "qa-manager"],
	});
	assert.equal(created.aiDiscussionTriggered, true);
	await waitForTurn(created.matter.id);
	assert.deepEqual(
		f.store
			.listMessages(created.matter.id, "user")
			.map(({ senderType, senderId }) => [senderType, senderType === "member" ? senderId : "human"]),
		[
			["user", "human"],
			["member", "qa-manager"],
		],
	);

	f.store.updateMatterStatus(first.matter.id, "open", "Published summary");
	const failingDiscussion = await request(`${matterPath}/messages`, "POST", {
		mode: "discussion",
		prompt: failingPrompt,
	});
	assert.equal(failingDiscussion.aiDiscussionTriggered, true);
	await waitForTurn(first.matter.id);
	assert.equal(f.store.getMatter(first.matter.id)?.status, "open");
	assert.equal(f.store.getMatter(first.matter.id)?.summary, "Published summary");
	const replies = f.store
		.listMessages(first.matter.id, "user")
		.filter(({ metadata }) => metadata?.sourceUserMessageId === failingDiscussion.message.id);
	assert.equal(replies[0]?.senderId, "engineering-manager");
	assert.equal(replies[1]?.metadata?.failed, true);
	assert.match(replies[1]?.content ?? "", /AI 讨论未完成/);
	assert.match(JSON.stringify(replies[1]?.metadata?.progressSnapshot), /"leadMemberId":"qa-manager"/);
	assert.equal(f.store.getMatter(first.matter.id)?.leadMemberId, "engineering-manager");

	const specialist = f.templates.find(({ id }) => id === "qa-manager")!;
	f.orchestrator.registerRoleTemplate({
		...specialist,
		id: "ux-designer",
		name: "UX & Visual Designer",
		title: "UX & Visual Designer",
		isPrimaryContact: false,
	});
	await request(matterPath, "PATCH", {
		aiMemberIds: ["engineering-manager", "qa-manager", "ux-designer"],
		consultMemberIds: ["ux-designer"],
	});
	const workerCountBeforeLookup = f.workers.length;
	const lookup = await request(`${matterPath}/messages`, "POST", { mode: "discussion", prompt: "现在成员呢" });
	const roster = f.store
		.listMessages(first.matter.id, "user")
		.find((msg) => msg.metadata?.sourceUserMessageId === lookup.message.id);
	assert.equal(lookup.aiDiscussionTriggered, false);
	assert.equal(f.workers.length, workerCountBeforeLookup);
	assert.equal(roster?.senderType, "system");
	assert.match(roster?.content ?? "", /Engineering Manager · 负责人/);
	assert.match(roster?.content ?? "", /UX & Visual Designer · 可请教/);
	assert.doesNotMatch(roster?.content ?? "", /Product Manager/);

	const assignment = await request(`${matterPath}/messages`, "POST", {
		mode: "discussion",
		prompt: "现在有哪些成员需要调整分工？",
	});
	assert.equal(assignment.aiDiscussionTriggered, true);
	await waitForTurn(first.matter.id);
	const context = f.workers.at(-1)?.options.env?.PA_TURN_CONTEXT ?? "";
	assert.match(context, /ux-designer: UX & Visual Designer/);
	assert.match(context, /Treat earlier replies, plans, and saved proposals as historical/);
});

test("one conversation entry point runs roles directly with their tools, preserves lead ownership, and keeps observers independent", async (t) => {
	const direct = "跑一下登录回归并记录结果";
	const clarify = "这一段需要你先问我方案";
	const softQuestion = "我想看一下 现在「待你决定」的使用方式";
	const observerStarted = Promise.withResolvers<void>();
	let observerInterrupted = false;
	const recordedPrompts: string[] = [];
	const f = await fixture(t, async (worker, prompt, options) => {
		recordedPrompts.push(prompt);
		if (worker.options.env?.PA_DECISION_NAME) {
			assert.equal(worker.options.noSession, true);
			assert.equal(worker.options.args?.at(-1), "");
			return '{"intent":"respond"}';
		}
		if (worker.options.env?.PA_MEMBER_CONTEXT?.includes("## Observer participation")) {
			if (prompt.includes("暂留旁听演示")) {
				observerStarted.resolve();
				try {
					await delay(3_000, undefined, { signal: options.signal });
				} catch (error) {
					observerInterrupted = options.signal?.aborted === true;
					throw error;
				}
			}
			return prompt.includes("补充配色") ? "色板要检查文字和背景对比度。" : "[SILENT]";
		}
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager" && prompt.endsWith("请教 QA 的验收意见")) {
			await worker.call("delegate_to_member", { memberId: "qa-manager", task: "核对验收口径" });
		}
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager" && prompt.includes(clarify)) {
			await worker.call("request_clarification", {
				question: "你想先改登录还是先改注册？",
				options: ["先改登录", "先改注册"],
			});
			return "我发了一张问题卡片，选定后我就继续。";
		}
		return `回复来自 ${worker.options.env?.PA_MEMBER_ID}`;
	});
	const colleague = f.store.createUser({
		email: "zhang@example.test",
		password: "TestPass123!",
		displayName: "张宁",
		status: "active",
	});
	if (f.workspace.orgId)
		f.store.upsertOrgMember({
			orgId: f.workspace.orgId,
			userId: colleague.id,
			orgRole: "org_member",
			roleTitle: "设计同事",
		});
	const { server } = createPersonalAgentServer({
		store: f.store,
		orchestrator: f.orchestrator,
		templates: f.templates,
		uploadsDir: join(f.root, "uploads"),
		dialogBroker: new DialogBroker(),
		previewManager: new PreviewManager(),
	});
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const post = async (path: string, body: object, method = "POST") => {
		const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
			method,
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		const payload = await response.json();
		assert.ok(response.ok, JSON.stringify(payload));
		return payload as { matter: Matter; message: MatterMessage; aiDiscussionTriggered?: boolean; resumed?: boolean };
	};
	const first = await post("/api/matters/conversation", {
		mode: "conversation",
		prompt: "和团队同步一下，登录流程已经整理好了。",
		preferredMemberId: "engineering-manager",
		aiMemberIds: ["engineering-manager", "qa-manager", "product-manager"],
		consultMemberIds: ["qa-manager"],
		collaboratorIds: [colleague.id],
		observersEnabled: false,
		observerMemberIds: ["product-manager"],
		discussionAiEnabled: false,
		workspaceId: f.workspace.id,
	});
	assert.equal(first.aiDiscussionTriggered, true);
	while (f.orchestrator.isMatterRunning(first.matter.id)) await new Promise((wait) => setTimeout(wait, 10));
	// Explicit preferredMemberId skips the extra classifier worker and runs the lead directly with full tools.
	assert.equal(f.workers.length, 1);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /bash/);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /save_space_page/);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);
	assert.equal(f.store.listMessages(first.matter.id, "user").at(-1)?.senderId, "engineering-manager");
	assert.equal(f.store.listMessages(first.matter.id, "user").at(-1)?.metadata?.matterLeadReply, true);
	assert.equal(first.matter.observersEnabled, false);
	assert.deepEqual(first.matter.observerMemberIds, ["product-manager"]);
	f.workers.length = 0;
	const messages = `/api/matters/${first.matter.id}/messages`;
	const send = (prompt: string) => post(`${messages}/conversation`, { prompt });
	const reply = async (message: MatterMessage) => {
		const deadline = Date.now() + 5_000;
		while (f.orchestrator.isMatterRunning(first.matter.id) && Date.now() < deadline) {
			await new Promise((wait) => setTimeout(wait, 10));
		}
		const found = f.store
			.listMessages(first.matter.id, "user")
			.find((entry) => entry.senderType === "member" && entry.metadata?.sourceUserMessageId === message.id);
		assert.ok(found, `Missing reply to ${message.content}`);
		return found;
	};

	const question = await send("@QA Manager 这条验收标准清楚吗？");
	assert.equal(question.aiDiscussionTriggered, true);
	const directedReply = await reply(question.message);
	// Explicit @AI mentions on a matter with an active lead route through the lead so it keeps full context and delegates with concrete briefs.
	assert.equal(directedReply.senderId, "engineering-manager");
	assert.equal(directedReply.metadata?.matterLeadReply, true);
	assert.ok(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /bash/);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /delegate_to_member/);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);
	assert.match(recordedPrompts.at(-1) ?? "", /explicit @mention delegation/);
	assert.match(recordedPrompts.at(-1) ?? "", /qa-manager/);
	assert.equal(f.workers.length, 1);

	await post(`/api/matters/${first.matter.id}`, { observersEnabled: true }, "PATCH");
	const execute = await send(`@QA Manager ${direct}`);
	assert.equal((await reply(execute.message)).senderId, "engineering-manager");
	assert.match(f.workers[1]?.options.env?.PA_REQUIRED_TOOLS ?? "", /bash/);
	assert.equal(f.workers[2]?.options.env?.PA_MEMBER_ID, "product-manager");
	assert.match(f.workers[2]?.options.env?.PA_MEMBER_CONTEXT ?? "", /Observer participation/);
	assert.equal(f.store.getMatter(first.matter.id)?.leadMemberId, "engineering-manager");
	await post(`/api/matters/${first.matter.id}`, { observersEnabled: false }, "PATCH");

	// The lead itself can ask a Human Question in normal conversation and resume once answered.
	const asked = await send(clarify);
	const decision = await reply(asked.message);
	assert.equal(decision.senderId, "engineering-manager");
	assert.match(JSON.stringify(decision.metadata?.humanDecision), /"kind":"planning"/);
	const accepted = await post(`${messages}/${decision.id}/human-decision`, {
		action: "answer",
		revision: 1,
		answer: "先改登录",
	});
	assert.equal(accepted.resumed, true);
	while (f.orchestrator.isMatterRunning(first.matter.id)) await new Promise((wait) => setTimeout(wait, 10));
	assert.equal(f.workers.at(-1)?.options.env?.PA_MEMBER_ID, "engineering-manager");
	assert.match(f.workers.at(-1)?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);

	const beforeUnknown = f.workers.length;
	const unknown = await send("@missing-role 跑一下登录回归");
	assert.equal(unknown.aiDiscussionTriggered, false);
	assert.equal(f.workers.length, beforeUnknown);

	const implicitQuestion = await send(softQuestion);
	assert.equal(implicitQuestion.aiDiscussionTriggered, true);
	assert.equal((await reply(implicitQuestion.message)).senderId, "engineering-manager");
	assert.match(f.workers.at(-1)?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);

	const beforeHumanOnly = f.workers.length;
	const human = await send("这个配色想请 @张宁 看一下");
	assert.equal(human.aiDiscussionTriggered, false);
	assert.equal(human.message.metadata?.mode, "conversation");
	assert.equal(f.workers.length, beforeHumanOnly);
	const together = await send("@张宁 和 @QA Manager 一起看看");
	assert.equal((await reply(together.message)).senderId, "engineering-manager");
	assert.equal(f.store.getMatter(first.matter.id)?.leadMemberId, "engineering-manager");

	const delegate = async (observersEnabled: boolean) => {
		const updated = await post(`/api/matters/${first.matter.id}`, { observersEnabled }, "PATCH");
		assert.equal(updated.matter.observersEnabled, observersEnabled);
		assert.deepEqual(updated.matter.consultMemberIds, ["qa-manager"]);
		assert.deepEqual(updated.matter.observerMemberIds, ["product-manager"]);
		const before = f.workers.length;
		const request = await send("需要补充配色和可读性，请教 QA 的验收意见");
		const mainReply = await reply(request.message);
		assert.equal(mainReply.senderId, "engineering-manager");
		const roles = f.workers
			.slice(before)
			.map(({ options }) => options.env?.PA_MEMBER_ID)
			.filter(Boolean);
		assert.deepEqual(
			roles,
			observersEnabled
				? ["engineering-manager", "qa-manager", "product-manager"]
				: ["engineering-manager", "qa-manager"],
		);
		const replies = f.store
			.listMessages(first.matter.id, "user")
			.filter(
				(message) =>
					message.senderType === "member" &&
					(message.metadata?.sourceUserMessageId === request.message.id ||
						message.metadata?.inReplyToUserMessageId === request.message.id),
			);
		assert.deepEqual(
			replies.map(({ senderId }) => senderId),
			observersEnabled ? ["engineering-manager", "product-manager"] : ["engineering-manager"],
		);
		assert.equal(Boolean(replies[1]?.metadata?.observerIntervention), observersEnabled);
	};
	await delegate(true);
	const directed = await send("@Product Manager 补充配色意见");
	assert.equal((await reply(directed.message)).senderId, "engineering-manager");
	assert.equal(
		f.store
			.listMessages(first.matter.id, "user")
			.filter(
				(message) =>
					message.metadata?.inReplyToUserMessageId === directed.message.id &&
					message.metadata?.observerIntervention,
			).length,
		0,
	);
	const beforeHuman = f.workers.length;
	const humanWithObservers = await send("@张宁 补充配色意见");
	assert.equal(humanWithObservers.aiDiscussionTriggered, false);
	assert.equal(f.workers.length, beforeHuman);
	await delegate(false);

	await post(`/api/matters/${first.matter.id}`, { observersEnabled: true }, "PATCH");
	const parkedTurn = await send("暂留旁听演示");
	await Promise.race([
		observerStarted.promise,
		delay(3_000, undefined, { ref: false }).then(() => {
			throw new Error("Observer pass did not start");
		}),
	]);
	assert.equal(f.orchestrator.isMatterRunning(first.matter.id), true);
	const humanDuringObservation = await send("@张宁 这条只请你看一下");
	assert.equal(humanDuringObservation.aiDiscussionTriggered, false);
	assert.equal(observerInterrupted, false);
	const nextTurn = await send("请继续讨论刚才的配色");
	assert.equal(nextTurn.aiDiscussionTriggered, true);
	assert.equal((await reply(nextTurn.message)).senderId, "engineering-manager");
	const parkedLeadReply = await reply(parkedTurn.message);
	assert.equal(parkedLeadReply.senderId, "engineering-manager");
	assert.equal(parkedLeadReply.metadata?.aborted, false);
	assert.equal(observerInterrupted, true);
});

test("System One drives saved conversations, workbench help, roster data and lead matching with safe fallback", async (t) => {
	const lookedUp = "这件事目前有哪些队友呀";
	const activeWork = "我想看一下日志，顺手把自动重试改成三次";
	const featureQuestion = "我想看一下 现在 由用户待定 的使用";
	const featureDemo = "请演示一下「待你决定」现在怎么用";
	const interactiveDemo = "给我一个 pa 的 待你决定 的交互演示";
	const followupDemo = "给我一个 实例 演示 有我待定的使用";
	const runtimeQuestion = "你应该能使用 的工具和扩展有哪些，包含 human question  和 request_clarification 吗";
	const howToRun = "怎么进入 正式执行轮";
	const paAndPi = "你知道 当前 agent workbench 的 pa 和 pi 吗";
	const runtimeReply = "我当前已加载 request_clarification，可直接用 Human Question 提问。";
	const howToRunReply = "角色直接使用自己配置的工具与能力，按你的消息自行判断回复或执行。";
	const paAndPiReply = "PA 管理事项和成员，Pi 通过 RPC 运行岗位的模型会话与工具。";
	const helpReplies = new Map([
		[runtimeQuestion, runtimeReply],
		[howToRun, howToRunReply],
		[paAndPi, paAndPiReply],
	]);
	const defaultHelpReply = "主责根据问题给出的答复";
	const helpQuestions = new Map([
		[featureQuestion, { topic: "decisions", match: /提交答案/ }],
		[interactiveDemo, { topic: "decisions", match: /提交答案/ }],
		[followupDemo, { topic: "decisions", match: /找回密码/ }],
		["怎么安排旁听", { topic: "collaboration", match: /查看交接/ }],
		["PA 支持自己做插件吗", { topic: "capabilities", match: /维护者开发及发布/ }],
		[runtimeQuestion, { topic: "runtime_tools", match: /本轮启动时的工具.*request_clarification/ }],
		[howToRun, { topic: "starting_work", match: /直接使用 Pi 默认运行工具/ }],
		[paAndPi, { topic: "pa_and_pi", match: /Pi 是岗位的执行底座/ }],
		["怎么看成果版本", { topic: "deliverables", match: /资料空间/ }],
		["当前事项还有什么等我决定", { topic: "pending_decisions", match: /共 0 条/ }],
	]);
	const review = "我们现有岗位之间有没有做了同一件事的";
	const piFallback = "本事项的处理进度如何";
	const rulesFallback = "跑一下测试";
	const classifier: DecisionClassifier = {
		async evaluate(request) {
			const state = request.state as { latestHumanMessage: string };
			const text = state.latestHumanMessage;
			if (text === piFallback || text === rulesFallback) throw new Error("Classifier unavailable");
			const help = helpQuestions.get(text);
			const intent = text === lookedUp ? "roster" : "respond";
			return {
				intent: { type: "choice", choice: intent },
				target: { type: "choice", choice: text === review ? "role_architect_review" : "qa-manager" },
				workbenchHelp: {
					type: "noul",
					noul: text === interactiveDemo ? 0.55 : text === featureQuestion ? 0.74 : help ? 0.97 : 0.12,
				},
				decisionPreview: { type: "noul", noul: text === interactiveDemo ? 0.95 : 0.04 },
				workbenchTopic: { type: "choice", choice: help?.topic ?? "none", confidence: 0.95 },
			} as never;
		},
	};
	const f = await fixture(
		t,
		async (worker, prompt) => {
			if (worker.options.env?.PA_DECISION_NAME) {
				const state = JSON.parse(prompt.split("\n\n---\n\n").at(-1)!) as { latestHumanMessage: string };
				return state.latestHumanMessage === piFallback ? '{"intent":"reply"}' : "Malformed decision response";
			}
			if (worker.options.env?.PA_MEMBER_ID === "role-architect") {
				return JSON.stringify({
					reply: "发现角色职责重叠",
					healthFindings: [{ severity: "warning", title: "职责重叠", description: "两个岗位需要对齐验收职责。" }],
					recommendedFormation: {
						mode: "solo",
						existingMemberIds: ["qa-manager"],
						rationale: "应保留的不是这条建议",
					},
				});
			}
			const help = [...helpQuestions].find(([question]) => prompt.endsWith(question));
			if (help) {
				const [question, { match }] = help;
				const reference = prompt
					.split("[PA workbench reference for this turn]")[1]
					?.split("[/PA workbench reference]")[0];
				assert.match(reference ?? "", match);
				assert.doesNotMatch(reference ?? "", /other_workspace_tool/);
				if (question === howToRun) {
					assert.ok(worker.priorTranscript.includes(runtimeReply));
				}
				return helpReplies.get(question) ?? defaultHelpReply;
			}
			return `Reply from ${worker.options.env?.PA_MEMBER_ID}`;
		},
		classifier,
	);
	const templates = [...f.templates, BUILTIN_ROLE_ARCHITECT_TEMPLATE];
	const orchestrator = new TeamOrchestrator({ ...f.options, templates });
	const { server } = createPersonalAgentServer({
		store: f.store,
		orchestrator,
		templates,
		uploadsDir: join(f.root, "uploads"),
		dialogBroker: new DialogBroker(),
		previewManager: new PreviewManager(),
	});
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const send = async (path: string, body: object) => {
		const result = await fetch(`http://127.0.0.1:${address.port}${path}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		assert.equal(result.status, 201);
		const { matter, message } = (await result.json()) as { matter: Matter; message: MatterMessage };
		const deadline = Date.now() + 3_000;
		while (orchestrator.isMatterRunning(matter.id) && Date.now() < deadline) {
			await new Promise((ready) => setTimeout(ready, 10));
		}
		assert.equal(orchestrator.isMatterRunning(matter.id), false);
		return {
			matter: f.store.getMatter(matter.id)!,
			message: f.store.getMessage(message.id)!,
			reply: f.store
				.listMessages(matter.id, "user")
				.find((entry) => entry.metadata?.sourceUserMessageId === message.id),
		};
	};
	const created = await send("/api/matters/conversation", {
		prompt: "可以讲讲这套方案如何验收吗",
		workspaceId: f.workspace.id,
		aiMemberIds: ["product-manager", "qa-manager"],
		observerMemberIds: ["product-manager"],
		observersEnabled: false,
		discussionAiEnabled: false,
	});
	assert.equal(created.matter.leadMemberId, "qa-manager");
	assert.deepEqual(created.matter.observerMemberIds, ["product-manager"]);
	assert.equal(created.message.metadata?.conversationDecisionSource, "system_one");
	assert.equal(created.reply?.senderId, "qa-manager");
	assert.equal(f.workers.length, 1);
	const path = `/api/matters/${created.matter.id}/messages/conversation`;
	const roster = await send(path, { prompt: lookedUp });
	assert.equal(roster.reply?.metadata?.matterRosterSnapshot, true);
	assert.match(roster.reply?.content ?? "", /QA Manager.*负责人/);
	assert.equal(f.workers.length, 1);
	const mentioned = await send(path, { prompt: "@Product Manager 可以讲讲现状吗" });
	assert.equal(mentioned.reply?.senderId, "qa-manager");
	assert.equal(mentioned.matter.leadMemberId, "qa-manager");
	const response = await send(path, { prompt: featureDemo });
	assert.equal(response.message.metadata?.conversationDecisionSource, "system_one");
	assert.equal(response.message.metadata?.mode, "conversation");
	assert.equal(response.reply?.senderId, "qa-manager");
	assert.equal(response.reply?.metadata?.humanDecision, undefined);
	assert.match(f.workers.at(-1)?.options.env?.PA_REQUIRED_TOOLS ?? "", /bash/);
	assert.match(f.workers.at(-1)?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);
	f.store.appendMessage({
		matterId: created.matter.id,
		channel: "notice",
		senderType: "system",
		senderId: "qa-manager",
		content: JSON.stringify({ method: "runtime_ready", tools: ["other_workspace_tool"] }),
		metadata: { workspaceId: "other_workspace", repoPath: join(f.root, "other"), orgId: f.workspace.orgId },
	});
	const workerCount = f.workers.length;
	for (const [prompt, { topic }] of helpQuestions) {
		const example = await send(path, { prompt });
		assert.equal(example.message.metadata?.conversationDecisionSource, "system_one");
		assert.equal(example.message.metadata?.mode, "conversation");
		assert.equal(example.reply?.senderType, "member");
		assert.equal(example.reply?.senderId, "qa-manager");
		assert.equal(example.reply?.metadata?.matterLeadReply, true);
		assert.equal(example.reply?.metadata?.workbenchHelpTopic, topic);
		assert.equal(example.reply?.metadata?.humanDecision, undefined);
		assert.equal(example.reply?.content, helpReplies.get(prompt) ?? defaultHelpReply);
	}
	assert.equal(f.workers.length, workerCount + helpQuestions.size);
	const work = await send(path, { prompt: activeWork });
	assert.equal(work.message.metadata?.mode, "conversation");
	assert.equal(work.message.metadata?.targetMemberId, "qa-manager");
	assert.equal(work.reply?.senderId, "qa-manager");
	const scopedQuestion = await send(path, { prompt: review });
	assert.equal(scopedQuestion.reply?.senderId, "qa-manager");
	assert.equal(scopedQuestion.matter.leadMemberId, "qa-manager");
	const audit = await send("/api/matters/conversation", { prompt: review, workspaceId: f.workspace.id });
	assert.equal(audit.reply?.senderId, "role-architect");
	assert.equal(audit.matter.leadMemberId, null);
	const proposal = audit.reply?.metadata?.roleProposals as {
		healthFindings?: unknown[];
		recommendedFormation?: unknown;
	};
	assert.ok(proposal.healthFindings?.length);
	assert.equal(proposal.recommendedFormation, undefined);
	const fallback = await send(path, { prompt: piFallback });
	assert.equal(fallback.message.metadata?.conversationDecisionSource, "pi");
	assert.equal(fallback.reply?.senderId, "qa-manager");
	const offline = await send(path, { prompt: rulesFallback });
	assert.equal(offline.message.metadata?.conversationDecisionSource, "rules");
	assert.equal(offline.message.metadata?.mode, "conversation");
	assert.equal(offline.reply?.senderId, "qa-manager");
	assert.equal(offline.reply?.metadata?.humanDecision, undefined);
});

test("workers receive PA_INSTALL_ROOT, deployment mode, and pending human decisions in turnContext without read_pa_help", async (t) => {
	for (const topic of Object.keys(WORKBENCH_TOPICS)) {
		if (!isWorkbenchTopic(topic) || !isGuideTopic(topic)) continue;
		assert.ok((await readWorkbenchGuide(topic, true)).content);
		assert.ok((await readWorkbenchGuide(topic, false)).content);
	}
	const f = await fixture(t, async (worker) => {
		assert.ok(worker.options.env?.PA_INSTALL_ROOT);
		assert.ok(worker.options.env?.PA_DEPLOYMENT_MODE);
		assert.equal(worker.tools.has("read_pa_help"), false);
		assert.match(worker.options.env?.PA_TURN_CONTEXT ?? "", /Pending human decisions in this matter/);
		assert.match(worker.options.env?.PA_TURN_CONTEXT ?? "", /持续跟进的审批/);
		return "已查阅工作台";
	});
	const oldWorkspace = f.workspace;
	const repoPath = join(f.root, "B");
	await mkdir(repoPath);
	const workspace = f.store.upsertWorkspace({ name: "B", repoPath });
	const matter = f.store.createMatter({
		title: "交付与审批",
		workspaceId: oldWorkspace.id,
		leadMemberId: "qa-manager",
	});
	const append = (title: string, scope: { workspaceId: string; repoPath: string; orgId: string | null }) => {
		f.store.appendMessage({
			matterId: matter.id,
			channel: "user",
			senderType: "member",
			senderId: "qa-manager",
			content: title,
			metadata: {
				...scope,
				humanDecision: {
					kind: "role_clarification",
					status: "pending",
					revision: 1,
					assignedUserId: null,
					requests: [{ question: title }],
				},
			},
		});
	};
	f.store.spaces.ensureAllDefaultSpaces();
	const publish = async (title: string, scope?: { workspaceId: string; repoPath: string; orgId: string | null }) => {
		const workspaceId = scope?.workspaceId ?? workspace.id;
		const space = f.store.spaces.listSpaces().find((item) => item.workspaceId === workspaceId);
		assert.ok(space);
		const document = await f.store.spaces.createDocument({
			spaceId: space.id,
			matterId: matter.id,
			title,
			content: "evidence",
			actorId: "qa-manager",
		});
		if (scope)
			f.store.appendMessage({
				matterId: matter.id,
				channel: "user",
				senderType: "member",
				senderId: "qa-manager",
				content: title,
				metadata: { ...scope, spaceDocuments: [{ id: document.id }] },
			});
	};
	const oldScope = { workspaceId: oldWorkspace.id, repoPath: oldWorkspace.repoPath, orgId: oldWorkspace.orgId };
	append("旧工作区审批", oldScope);
	await publish("旧工作区验收", oldScope);
	f.store.updateMatterWorkspace(matter.id, workspace.id);
	const currentScope = { workspaceId: workspace.id, repoPath, orgId: workspace.orgId };
	append("被替代的审批", currentScope);
	append("持续跟进的审批", currentScope);
	append("其他组织审批", { ...currentScope, orgId: "org_elsewhere" });
	await publish("新工作区验收", currentScope);
	await publish("仅存在于数据库");
	const response = await f.orchestrator.dispatchMatter({
		matterId: matter.id,
		prompt: "读一下工作台帮助和当前事项",
	});
	assert.equal(response.replyText, "已查阅工作台");
	assert.equal(f.store.spaces.listDocuments({ matterId: matter.id }).length, 3);
});

test("reopens exact scoped sessions after orchestrator restart, keeps lead/cwd, and separates workspaces and matters", async (t) => {
	const f = await fixture(t, async () => "讨论回复");
	const first = await f.orchestrator.dispatchMatter({
		prompt: "FIRST_PRIVATE_A",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	assert.equal(first.matter.status, "open");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
	f.store.setPrimaryContact("qa-manager");
	const restarted = new TeamOrchestrator(f.options);
	assert.equal(f.store.getPrimaryContact()?.id, "qa-manager");
	const next = await restarted.dispatchMatter({ matterId: first.matter.id, prompt: "架构代码关键词也不改变负责人" });
	assert.equal(next.assignedMember.id, "product-manager");
	assert.equal(next.workspace?.id, f.workspace.id);
	assert.equal(f.workers[1]?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.match(f.workers[1]?.priorTranscript ?? "", /FIRST_PRIVATE_A/);
	assert.doesNotMatch(f.workers[1]?.prompt ?? "", /FIRST_PRIVATE_A/);
	const otherPath = join(f.root, "B");
	await mkdir(otherPath);
	const other = f.store.upsertWorkspace({ name: "B", repoPath: otherPath });
	f.store.updateMatterWorkspace(first.matter.id, other.id);
	await restarted.dispatchMatter({ matterId: first.matter.id, prompt: "SECOND_PRIVATE_B" });
	assert.equal(f.workers[2]?.options.sessionFile, undefined);
	assert.doesNotMatch(f.workers[2]?.prompt ?? "", /FIRST_PRIVATE_A/);
	f.store.updateMatterWorkspace(first.matter.id, f.workspace.id);
	await restarted.dispatchMatter({ matterId: first.matter.id, prompt: "返回 A" });
	assert.equal(f.workers[3]?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.doesNotMatch(f.workers[3]?.prompt ?? "", /SECOND_PRIVATE_B/);
	await restarted.dispatchMatter({
		prompt: "独立事项",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	assert.equal(f.workers[4]?.options.sessionFile, undefined);
	assert.doesNotMatch(f.workers[4]?.prompt ?? "", /FIRST_PRIVATE_A|SECOND_PRIVATE_B/);
	assert.equal(f.store.spaces.listDocuments({}).length, 0);
	assert.ok(f.workers.every((worker) => worker.stopped));
	assert.ok(
		f.db
			.prepare("SELECT status FROM worker_sessions")
			.all()
			.every((row) => row.status === "idle"),
	);
});

test("resumed turns append current roster and files without changing role instructions", async (t) => {
	const f = await fixture(t, async () => "Done");
	const first = await f.orchestrator.dispatchMatter({
		prompt: "Plan the next step",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		aiMemberIds: ["product-manager", "engineering-manager"],
		consultMemberIds: ["engineering-manager"],
		observersEnabled: false,
	});
	assert.doesNotMatch(f.workers[0]?.options.env?.PA_TURN_CONTEXT ?? "", /ux-designer|design\.md/);

	const specialist = f.templates.find(({ id }) => id === "qa-manager")!;
	f.orchestrator.registerRoleTemplate({
		...specialist,
		id: "ux-designer",
		name: "UX & Visual Designer",
		title: "UX & Visual Designer",
		isPrimaryContact: false,
	});

	f.store.updateMatterAiMembers(first.matter.id, ["product-manager", "engineering-manager", "ux-designer"]);
	f.store.updateMatterConsultMembers(first.matter.id, ["engineering-manager", "ux-designer"]);
	await writeFile(join(f.root, "design.md"), "# Design\n");
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Review the updated plan" });

	const resumed = f.workers[1];
	assert.equal(resumed?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.equal(resumed?.options.env?.PA_MEMBER_CONTEXT, f.workers[0]?.options.env?.PA_MEMBER_CONTEXT);
	assert.deepEqual(resumed?.options.args, f.workers[0]?.options.args);
	const snapshot = resumed?.options.env?.PA_TURN_CONTEXT ?? "";
	assert.match(snapshot, /ux-designer: UX & Visual Designer.*\[consultable\]/);
	assert.match(snapshot, /Top-level entries: .*design\.md/);
	assert.doesNotMatch(resumed?.options.env?.PA_MEMBER_CONTEXT ?? "", /ux-designer|design\.md/);
});

test("resumed workers keep personal role snapshots scoped to the triggering user", async (t) => {
	const f = await fixture(t, async () => "Done");
	const owner = f.store.createUser({ email: "owner@example.test", displayName: "Owner", password: "fixture-pass" });
	const guest = f.store.createUser({ email: "guest@example.test", displayName: "Guest", password: "fixture-pass" });
	const specialist = f.templates.find(({ id }) => id === "qa-manager")!;
	const personal = f.orchestrator.registerRoleTemplate({
		...specialist,
		id: "owner-private-specialist",
		roleScope: "personal",
		ownerUserId: owner.id,
	});
	const first = await f.orchestrator.dispatchMatter({
		prompt: "Owner's turn",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		aiMemberIds: ["product-manager", "engineering-manager", personal.id],
		observersEnabled: false,
		actorUserId: owner.id,
	});
	assert.match(f.workers[0]?.options.env?.PA_TURN_CONTEXT ?? "", /owner-private-specialist/);

	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Guest's turn", actorUserId: guest.id });
	assert.equal(f.workers[1]?.options.sessionFile, undefined);
	assert.doesNotMatch(f.workers[1]?.options.env?.PA_TURN_CONTEXT ?? "", /owner-private-specialist/);

	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Owner resumes", actorUserId: owner.id });
	assert.equal(f.workers[2]?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.match(f.workers[2]?.options.env?.PA_TURN_CONTEXT ?? "", /owner-private-specialist/);
});

test("Lead delegation persists visible member segments under the originating request", async (t) => {
	const f = await fixture(t, async (worker, _prompt, options) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			options.onTextSegmentStart?.();
			options.onTextDelta?.("先检查接口");
			options.onTextSegmentStart?.();
			options.onTextDelta?.("已经完成实现".repeat(1000));
			return "已经完成实现";
		}
		await worker.call("delegate_to_member", { memberId: "engineering-manager", task: "完成任务" });
		return "已收到";
	});
	const emitted: string[] = [];
	const result = await f.orchestrator.dispatchMatter({
		prompt: "请工程处理",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		onMatterEventAppended: ({ event }) => {
			if (event.eventType === "member_output") emitted.push(event.id);
		},
	});
	const events = f.store.listEvents(result.matter.id, {
		eventType: "member_output",
		agentId: "engineering-manager",
		order: "asc",
	}).events;
	assert.equal(events[0]?.payload.text, "先检查接口");
	assert.equal((events[1]?.payload.text as string).length, 4000);
	assert.equal(events[1]?.payload.truncated, true);
	assert.deepEqual(
		events.map((event) => event.payload.stageIndex),
		[0, 1],
	);
	assert.equal(events[0]?.payload.requestMessageId, events[1]?.payload.requestMessageId);
	assert.equal(emitted.length, 2);
});

test("failed Lead delegation keeps its partial member output", async (t) => {
	const f = await fixture(t, async (worker, _prompt, options) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			options.onTextSegmentStart?.();
			options.onTextDelta?.("尚未完成的进展");
			throw new Error("worker failed");
		}
		await assert.rejects(
			worker.call("delegate_to_member", { memberId: "engineering-manager", task: "处理任务" }),
			/worker failed/,
		);
		return "委托失败";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "请工程处理",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	const events = f.store.listEvents(result.matter.id, {
		eventType: "member_output",
		agentId: "engineering-manager",
	}).events;
	assert.equal(events[0]?.payload.text, "尚未完成的进展");
	assert.equal(events[0]?.payload.incomplete, true);
});

test("shipped tool delegates to a real colleague execution and returns internal results, with idempotency and cycle boundaries", async (t) => {
	let engineerCalls = 0;
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			engineerCalls++;
			assert.match(worker.prompt, /用户目标/);
			assert.match(worker.prompt, /Assignment #1/);
			await assert.rejects(
				worker.call("delegate_to_member", { memberId: "product-manager", task: "call ancestor" }),
				/cycle/,
			);
			return "技术依据：采用持久会话";
		}
		const args = { memberId: "engineering-manager", task: "请针对用户目标提供技术意见" };
		const answer = await worker.call("delegate_to_member", args, "same-call");
		assert.match(JSON.stringify(answer), /技术依据/);
		assert.match(JSON.stringify(answer), /delegationNumber/);
		assert.deepEqual(await worker.call("delegate_to_member", args, "same-call"), answer);
		await worker.call("delegate_to_member", args, "different-call-same-question");
		await assert.rejects(
			worker.call("delegate_to_member", { memberId: "missing", task: "unknown" }),
			/existing team members/,
		);
		await assert.rejects(worker.call("delegate_to_member", { memberId: "product-manager", task: "self" }), /cycle/);
		return "产品方案已结合研发意见，仍需确认一个产品取舍。";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "用户目标：完善方案，先请研发提供意见",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	assert.equal(engineerCalls, 1);
	assert.equal(f.store.spaces.listDocuments({ matterId: result.matter.id }).length, 0);
	assert.equal(f.store.listMessages(result.matter.id, "user").length, 2);
	const internal = f.store.listMessages(result.matter.id, "internal_collab");
	assert.equal(internal.length, 2);
	assert.match(internal[1]?.content ?? "", /技术依据/);
	assert.ok(f.workers[0]?.options.args?.some((arg) => arg.endsWith("requirement-clarification/SKILL.md")));
	assert.match(f.workers[0]?.options.env?.PA_MEMBER_CONTEXT ?? "", /Collaboration and communication/);
});

test("saves space documents immediately, validates sources, and resumes after failure", async (t) => {
	let shouldFail = false;
	const f = await fixture(t, async (worker) => {
		await assert.rejects(
			worker.call("save_space_page", {
				type: "artifact",
				changeNote: "经验证的阶段文件",
				title: "missing",
				content: "missing.txt",
			}),
			/ENOENT/,
		);
		await assert.rejects(
			worker.call("save_space_page", {
				type: "artifact",
				changeNote: "经验证的阶段文件",
				title: "outside",
				content: `../${f.root.split("/").at(-1)}-outside.txt`,
			}),
			/workspace/,
		);
		await assert.rejects(
			worker.call("save_space_page", {
				type: "service_url",
				changeNote: "正式预览链接",
				title: "bad",
				content: "file:///etc/passwd",
			}),
			/http/,
		);
		await worker.call(
			"save_space_page",
			{
				type: "document",
				changeNote: "完成本轮设计与验证，形成阶段版本",
				title: "设计说明",
				content: "正式设计文档，含验收条件。",
			},
			"document",
		);
		await worker.call("save_space_page", {
			type: "artifact",
			changeNote: "经验证的阶段文件",
			title: "示例文件",
			content: "result.txt",
		});
		if (shouldFail) throw new Error("provider failed after staging");
		return "已整理设计与实际文件。";
	});
	// Sibling file exists but is never a valid artifact for this workspace.
	await writeFile(join(f.root, "result.txt"), "actual artifact");
	await writeFile(join(f.root, "..", `${f.root.split("/").at(-1)}-outside.txt`), "outside");
	t.after(() => rm(join(f.root, "..", `${f.root.split("/").at(-1)}-outside.txt`), { force: true }));
	const first = await f.orchestrator.dispatchMatter({ prompt: "交付正式设计", workspaceId: f.workspace.id });
	assert.equal(first.matter.status, "open");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 2);
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "再次交付" });
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 4);
	shouldFail = true;
	await assert.rejects(
		f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "失败" }),
		/provider failed/,
	);
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 6);
	assert.equal(f.store.getMatter(first.matter.id)?.status, "open");
	shouldFail = false;
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "失败后接续" });
	assert.equal(f.workers[3]?.options.sessionFile, f.workers[2]?.sessionFile);
	assert.match(f.workers[3]?.priorTranscript ?? "", /失败/);
});

test("cancellation propagates into delegated worker, rejects concurrent turns, cleans up and resumes", async (t) => {
	let notifyStarted!: () => void;
	const started = new Promise<void>((resolve) => {
		notifyStarted = resolve;
	});
	let cancelledChild = false;
	let continueNormally = false;
	const f = await fixture(t, async (worker, _prompt, options) => {
		if (continueNormally) return "继续处理完成";
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			notifyStarted();
			await new Promise<void>((_resolve, reject) =>
				options.signal?.addEventListener(
					"abort",
					() => {
						cancelledChild = true;
						reject(new Error("child aborted"));
					},
					{ once: true },
				),
			);
		}
		await worker.call(
			"delegate_to_member",
			{ memberId: "engineering-manager", task: "耗时设计" },
			"slow",
			options.signal,
		);
		return "不会到达";
	});
	const matter = f.store.createMatter({ title: "取消", leadMemberId: "product-manager", workspaceId: f.workspace.id });
	const running = f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "协作执行" });
	await started;
	const competing = new TeamOrchestrator(f.options);
	await assert.rejects(competing.dispatchMatter({ matterId: matter.id, prompt: "第二个宿主" }), /active turn/);
	await assert.rejects(f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "并发请求" }), /active turn/);
	assert.equal(await f.orchestrator.abortMatter(matter.id), true);
	const result = await running;
	assert.equal(result.runResult.aborted, true);
	assert.equal(cancelledChild, true);
	assert.ok(f.workers.every((worker) => worker.stopped));
	assert.equal(f.store.spaces.listDocuments({ matterId: matter.id }).length, 0);
	const abortedMessages = f.store.listMessages(matter.id, "user");
	assert.equal(abortedMessages.length, 2);
	const abortedSnap = abortedMessages[1]?.metadata?.progressSnapshot as
		| {
				outcome?: string;
				stage?: string;
				activeDelegations?: Array<{ memberId: string; memberName: string }>;
				recentLogs?: Array<{ memberName: string; summary: string }>;
		  }
		| undefined;
	assert.equal(abortedSnap?.outcome, "aborted");
	assert.ok(abortedSnap?.activeDelegations?.some((entry) => entry.memberId === "engineering-manager"));
	assert.ok(abortedSnap?.recentLogs?.some((entry) => /耗时设计|委托/.test(entry.summary)));
	assert.equal(await f.orchestrator.abortMatter(matter.id), false);
	continueNormally = true;
	await f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "停止后继续" });
	assert.equal(f.workers[2]?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.match(f.workers[2]?.prompt ?? "", /## Previous interruption and resume brief/);
	assert.match(f.workers[2]?.prompt ?? "", /Stopped by the user/);
	assert.match(f.workers[2]?.prompt ?? "", /Engineering Manager/);
	assert.match(f.workers[2]?.prompt ?? "", /耗时设计/);
	await f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "正常完成后的下一问" });
	assert.doesNotMatch(f.workers[3]?.prompt ?? "", /## Previous interruption and resume brief/);
});

test("announces every in-scope worker startup so live model evidence is not delayed to turn end", async (t) => {
	const f = await fixture(t, async (worker, prompt, options) => {
		const memberId = worker.options.env?.PA_MEMBER_ID;
		if (memberId === "product-manager" && prompt.includes("@engineering-manager")) {
			await worker.call(
				"delegate_to_member",
				{ memberId: "engineering-manager", task: "写一段说明" },
				"delegation-1",
				options.signal,
			);
			return "已委派";
		}
		return `来自 ${memberId} 的回报`;
	});
	const announced: Array<{ agentId: string | null; boardPostNo: number | null }> = [];
	const collect = (payload: { event: { eventType: string; agentId: string | null; boardPostNo: number | null } }) => {
		if (payload.event.eventType === "capability_ready") {
			announced.push({ agentId: payload.event.agentId, boardPostNo: payload.event.boardPostNo });
		}
	};

	// Lead turn: the lead and the delegated member each announce their own startup.
	const lead = await f.orchestrator.dispatchMatter({
		prompt: "@engineering-manager 请写一段说明",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
		onMatterEventAppended: collect,
	});
	assert.deepEqual(announced.map((entry) => entry.agentId).sort(), ["engineering-manager", "product-manager"]);
	// Exactly one announcement per persisted record: no duplicated broadcasts.
	const persistedLead = f.store.listEvents(lead.matter.id, { eventType: "capability_ready" }).events;
	assert.equal(announced.length, persistedLead.length);
	assert.equal(new Set(announced.map((entry) => entry.agentId)).size, announced.length);
	announced.length = 0;

	// Observer pass: the observer's startup is announced too, not only after the turn settles.
	const observed = f.store.createMatter({
		title: "含旁听",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
		observersEnabled: true,
		observerMemberIds: ["qa-manager"],
	});
	await f.orchestrator.dispatchMatter({
		matterId: observed.id,
		prompt: "给出结论",
		onMatterEventAppended: collect,
	});
	assert.deepEqual(announced.map((entry) => entry.agentId).sort(), ["product-manager", "qa-manager"]);
	announced.length = 0;

	// Extra @mention speakers in a discussion turn announce independently as well.
	const discussion = f.store.createMatter({
		title: "多人讨论",
		workspaceId: f.workspace.id,
		discussionAiEnabled: true,
	});
	await f.orchestrator.dispatchMatter({
		matterId: discussion.id,
		prompt: "@qa-manager @engineering-manager 你们各自回复",
		interactionMode: "discussion",
		onMatterEventAppended: collect,
	});
	const discussionAgents = announced.map((entry) => entry.agentId).sort();
	assert.deepEqual(discussionAgents, ["engineering-manager", "qa-manager"]);
	assert.equal(new Set(discussionAgents).size, discussionAgents.length);
	announced.length = 0;

	// Board keeps its own notification path: its persisted startup records are not announced twice.
	const board = f.store.createMatter({
		title: "Board 路径",
		leadMemberId: "product-manager",
		collaborationMode: "board",
		coordinatorMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	const boardEvents: Array<{ id: string; eventType: string; agentId: string | null; boardPostNo: number | null }> = [];
	const collectBoard = (payload: {
		event: { id: string; eventType: string; agentId: string | null; boardPostNo: number | null };
	}) => {
		boardEvents.push({
			id: payload.event.id,
			eventType: payload.event.eventType,
			agentId: payload.event.agentId,
			boardPostNo: payload.event.boardPostNo,
		});
	};
	await f.orchestrator.dispatchMatter({ matterId: board.id, prompt: "协调推进", onMatterEventAppended: collectBoard });

	// Board member cards obey the same 「本轮实际」 rule, so its worker startup must be announced once,
	// with the spawned agent identity that separates agents sharing one source member.
	const persistedBoard = f.store.listEvents(board.id, { eventType: "capability_ready" }).events;
	assert.ok(persistedBoard.length > 0, "Board workers still record their startup");
	const boardReady = boardEvents.filter((event) => event.eventType === "capability_ready");
	assert.equal(boardReady.length, persistedBoard.length, "exactly one announcement per persisted startup record");
	const coordinatorMember = f.store.getBoardMember(board.id, "coordinator");
	assert.ok(coordinatorMember, "the coordinator member exists");
	const coordinatorReady = boardReady.filter((event) => event.agentId === coordinatorMember.sourceMemberId);
	assert.equal(coordinatorReady.length, 1, "the coordinator startup is announced exactly once");
	assert.equal(new Set(boardEvents.map((event) => event.id)).size, boardEvents.length, "no event is announced twice");
	// The announced record carries the spawned agent identity, so the model-run projection keys it to the
	// coordinator agent instead of the source member that spawned it.
	// The announced record carries the spawned agent identity, so the projection keys it to the coordinator
	// agent rather than to the source member that spawned it.
	const coordinatorRecords = persistedBoard.filter(
		(event) => event.payload.boardAgentId === "coordinator" && event.payload.boardRole === "coordinator",
	);
	assert.equal(coordinatorRecords.length, 1, "one persisted startup is attributed to the coordinator agent");
	assert.equal(coordinatorRecords[0]?.agentId, coordinatorMember.sourceMemberId);
	assert.equal(coordinatorReady.length, 1);

	// Board-owned events (turn summaries, alerts) keep using their own path and are not doubled by the
	// worker-startup callback above.
	const boardOwnedTypes = new Set(["turn_summary", "monitor_alert", "tool_start", "tool_end"]);
	const boardOwned = boardEvents.filter((event) => boardOwnedTypes.has(event.eventType));
	assert.equal(
		boardOwned.length,
		f.store.listEvents(board.id, { order: "asc" }).events.filter((event) => boardOwnedTypes.has(event.eventType))
			.length,
		"Board-owned events keep their existing single notification path",
	);
});

function picked(
	entry: { source: string; provider: string | null; model: string | null; thinkingLevel: string | null } | undefined,
) {
	return entry;
}

test("resolves the next execution configuration per owner with its source", async (t) => {
	const f = await fixture(t, async () => "ok");
	// Platform default is the last explicit scope before Pi.
	f.store.updatePlatformSettings(
		{ defaultModelSelection: { provider: "platform-p", model: "platform-m", thinkingLevel: "medium" } },
		f.root,
	);
	// Organisation override applies to any member without a stronger scope.
	const orgId = f.store.ensureDefaultOrganization().id;
	const orgWorkspace = f.store.upsertWorkspace({ name: "org-ws", repoPath: f.root, orgId });
	f.store.setOrgAiRolesBatch(orgId, [
		{
			memberId: "engineering-manager",
			enabled: true,
			providerOverride: "org-p",
			modelOverride: "org-m",
			thinkingLevelOverride: "high",
		},
		{ memberId: "qa-manager", enabled: true },
	]);

	const matter = f.store.createMatter({
		title: "下一配置",
		leadMemberId: "product-manager",
		workspaceId: orgWorkspace.id,
		orgId,
		aiMemberIds: ["product-manager", "engineering-manager", "qa-manager"],
		consultMemberIds: ["qa-manager"],
		modelSelection: { provider: "matter-p", model: "matter-m", thinkingLevel: "low" },
	});
	const resolved = await f.orchestrator.resolveNextModelConfigurations(matter.id);
	const byOwner = new Map(resolved.map((entry) => [`${entry.ownerKind}:${entry.ownerId}`, entry]));

	// Only the matter lead picks up the matter override.
	assert.deepEqual(
		[picked(byOwner.get("member:product-manager"))?.source, picked(byOwner.get("member:product-manager"))?.provider],
		["matter", "matter-p"],
	);
	assert.equal(picked(byOwner.get("member:product-manager"))?.thinkingLevel, "low");
	// A delegated member keeps its own organisation override instead of inheriting the lead's override.
	assert.deepEqual(
		[
			picked(byOwner.get("member:engineering-manager"))?.source,
			picked(byOwner.get("member:engineering-manager"))?.model,
		],
		["org", "org-m"],
	);
	// A role without an override falls back to the platform default.
	assert.deepEqual(
		[picked(byOwner.get("member:qa-manager"))?.source, picked(byOwner.get("member:qa-manager"))?.model],
		["platform", "platform-m"],
	);
	assert.equal(picked(byOwner.get("member:qa-manager"))?.thinkingLevel, "medium");

	// Board agents: own override first, then the source member's organisation override. The matter override
	// must never reach a Board worker.
	f.store.upsertBoardMember({
		matterId: matter.id,
		agentId: "builder-1",
		sourceMemberId: "engineering-manager",
		displayName: "Builder",
		boardRole: "builder",
		status: "waiting",
		modelOverride: { provider: "board-p", model: "board-m", thinkingLevel: "high" },
	});
	f.store.upsertBoardMember({
		matterId: matter.id,
		agentId: "verifier-1",
		sourceMemberId: "engineering-manager",
		displayName: "Verifier",
		boardRole: "verifier",
		status: "waiting",
	});
	const boardResolved = await f.orchestrator.resolveNextModelConfigurations(matter.id);
	const boardByOwner = new Map(boardResolved.map((entry) => [`${entry.ownerKind}:${entry.ownerId}`, entry]));
	assert.deepEqual(
		[picked(boardByOwner.get("board:builder-1"))?.source, picked(boardByOwner.get("board:builder-1"))?.provider],
		["board", "board-p"],
	);
	assert.deepEqual(
		[picked(boardByOwner.get("board:verifier-1"))?.source, picked(boardByOwner.get("board:verifier-1"))?.model],
		["org", "org-m"],
	);

	// Changing the override only changes the next configuration, never a recorded run.
	f.store.updateBoardMemberState(matter.id, "builder-1", {
		modelOverride: { provider: "board-p2", model: "board-m2" },
	});
	const after = await f.orchestrator.resolveNextModelConfigurations(matter.id);
	assert.equal(picked(after.find((entry) => entry.ownerId === "builder-1"))?.model, "board-m2");
	assert.equal(f.store.listEvents(matter.id, { eventType: "capability_ready" }).events.length, 0);
});

test("resolves next configurations with a single Pi catalog read and template parity", async (t) => {
	const f = await fixture(t, async () => "ok");
	let probes = 0;
	const counting = new TeamOrchestrator({
		...f.options,
		readPiModels: async () => {
			probes += 1;
			return { defaultModel: { provider: "pi-p", model: "pi-m", thinkingLevel: "high" }, models: [] };
		},
	});
	t.after(() => counting.shutdown());
	f.store.updatePlatformSettings(
		{ defaultModelSelection: { provider: "platform-p", model: "platform-m", thinkingLevel: "low" } },
		f.root,
	);
	const matter = f.store.createMatter({
		title: "探测次数",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
		aiMemberIds: ["product-manager", "engineering-manager", "qa-manager"],
		modelSelection: { provider: "matter-p", model: "matter-m" },
	});
	// Owners with and without an unspecified level, plus a Board agent whose source member can be resolved.
	f.store.upsertBoardMember({
		matterId: matter.id,
		agentId: "builder-1",
		sourceMemberId: "engineering-manager",
		displayName: "Builder",
		boardRole: "builder",
		status: "waiting",
		modelOverride: { provider: "board-p", model: "board-m" },
	});
	const resolved = await counting.resolveNextModelConfigurations(matter.id);
	assert.ok(resolved.length >= 3, "several owners are resolved");
	assert.equal(probes, 1, "one shared catalog read, not one probe per owner");
	// No explicit level anywhere -> unspecified unless it equals the shared Pi default.
	const board = resolved.find((entry) => entry.ownerId === "builder-1");
	assert.equal(board?.provider, "board-p");
	assert.equal(board?.thinkingLevel, null);
	assert.equal(board?.thinkingLevelInherited, false);

	// Template thinking fills an unspecified level but never overrides an explicit one.
	const templates = f.templates.map((template) =>
		template.id === "engineering-manager" || template.id === "product-manager"
			? { ...template, thinking: "xhigh" as const }
			: template,
	);
	const withTemplate = new TeamOrchestrator({ ...f.options, templates });
	t.after(() => withTemplate.shutdown());
	const templateResolved = await withTemplate.resolveNextModelConfigurations(matter.id);
	const lead = templateResolved.find((entry) => entry.ownerId === "product-manager");
	assert.equal(lead?.source, "matter");
	// The matter override has no level, so the role template fills it.
	assert.equal(lead?.thinkingLevel, "xhigh");
	assert.equal(lead?.thinkingLevelInherited, false);
	// The organisation/platform scope sets an explicit level, so the template must not override it.
	const engineering = templateResolved.find((entry) => entry.ownerId === "engineering-manager");
	assert.equal(engineering?.source, "platform");
	assert.equal(engineering?.thinkingLevel, "low");

	// An explicitly configured lead level also wins over the template.
	f.store.updateMatterModelSelection(matter.id, { provider: "matter-p", model: "matter-m", thinkingLevel: "low" });
	const explicitLead = (await withTemplate.resolveNextModelConfigurations(matter.id)).find(
		(entry) => entry.ownerId === "product-manager",
	);
	assert.equal(explicitLead?.thinkingLevel, "low");
	assert.equal(explicitLead?.thinkingLevelInherited, false);
});

test("fails clearly for missing sessions, skills or required runtime tools and cleans up startup failures", async (t) => {
	const f = await fixture(t, async () => "ok");
	const first = await f.orchestrator.dispatchMatter({
		prompt: "会话",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	await rm(f.workers[0]!.sessionFile);
	await assert.rejects(f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "继续" }), /ENOENT/);
	assert.equal(f.workers.length, 1, "missing saved session must not silently start a new one");
	const missingSkill = new TeamOrchestrator({
		...f.options,
		templates: f.templates.map((template) => ({ ...template, skills: ["not-installed"] })),
	});
	await assert.rejects(missingSkill.dispatchMatter({ prompt: "能力" }), /not installed/);
	const missingTool = new TeamOrchestrator({
		...f.options,
		templates: f.templates.map((template) => ({ ...template, tools: ["custom_research"] })),
	});
	await missingTool.dispatchMatter({ prompt: "能力" });
	assert.ok(f.workers.every((worker) => worker.stopped));
	let stopped = false;
	const startupFailure = new TeamOrchestrator({
		...f.options,
		workerFactory: (options) => {
			const worker = new SessionWorker(options, async () => "");
			worker.start = async () => {
				throw new Error("spawn failure");
			};
			worker.stop = async () => {
				stopped = true;
			};
			return worker;
		},
	});
	await assert.rejects(startupFailure.dispatchMatter({ prompt: "启动" }), /spawn failure/);
	assert.equal(stopped, true);
});

test("internal specialists cannot publish user deliverables and the lead receives their failure", async (t) => {
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			const draft = { type: "document", changeNote: "内部讨论不应归档", title: "不完整草稿", content: "尚未验证" };
			assert.equal(worker.tools.has("save_space_page"), false);
			await assert.rejects(worker.call("save_space_page", draft), /Missing shipped extension tool/);
			// Even a forged transport request must be rejected by the host, beyond model tool filtering.
			await assert.rejects(invokeTool(worker.options, "save_space_page", draft), /Only the matter lead/);
			throw new Error("colleague provider failure");
		}
		await assert.rejects(
			worker.call("delegate_to_member", { memberId: "engineering-manager", task: "技术意见" }),
			/colleague provider failure/,
		);
		return "研发暂时未能完成，现有信息不足以确认技术方案。";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "设计咨询",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	assert.equal(f.store.spaces.listDocuments({ matterId: result.matter.id }).length, 0);
	assert.equal(result.matter.status, "open");
	assert.ok(f.store.listMessages(result.matter.id, "internal_collab").some((message) => message.metadata?.failed));
});

test("delegations enforce depth and turn budget without preventing professional handoffs", async (t) => {
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			await worker.call("delegate_to_member", { memberId: "qa-manager", task: "复核风险" });
			return "技术建议";
		}
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			if (!worker.prompt.includes("Internal delegation from Engineering Manager")) return "测试意见";
			await assert.rejects(
				worker.call("delegate_to_member", { memberId: "marketing-lead", task: "第四层委托" }),
				/depth limit/,
			);
			return "测试意见";
		}
		await worker.call("delegate_to_member", { memberId: "engineering-manager", task: "建议" });
		for (let i = 0; i < 6; i++)
			await worker.call("delegate_to_member", { memberId: "qa-manager", task: `独立问题 ${i}` });
		await assert.rejects(
			worker.call("delegate_to_member", { memberId: "qa-manager", task: "第九次" }),
			/limit reached/,
		);
		return "已整合专业意见";
	});
	const progress: DispatchProgressEvent[] = [];
	const result = await f.orchestrator.dispatchMatter({
		prompt: "协作边界",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
		onProgress: (event) => progress.push(event),
	});
	assert.equal(f.workers.length, 9);
	const [turn] = f.store.listMessages(result.matter.id, "user");
	const records = f.store.listMessages(result.matter.id, "internal_collab");
	assert.equal(records.length, 16);
	assert.ok(records.every((message) => message.metadata?.sourceUserMessageId === turn?.id));
	const [first, nested] = records.filter((message) => message.metadata?.toMemberId);
	assert.ok(first && nested);
	assert.equal(first.metadata?.delegationNumber, 1);
	assert.equal(nested.metadata?.delegationNumber, 2);
	assert.equal(nested.metadata?.parentRequestMessageId, first.id);
	assert.ok(progress.every((event) => event.sourceUserMessageId === turn?.id));
	const handoffIndex = progress.findIndex((event) => event.collabUpdated && event.activeDelegations?.length === 2);
	assert.notEqual(handoffIndex, -1);
	const handoff = progress[handoffIndex];
	assert.deepEqual(
		handoff?.activeDelegations?.map((edge) => [
			edge.kind === "delegation" && edge.requestMessageId,
			edge.fromMemberId,
			edge.memberId,
		]),
		[
			[first.id, "product-manager", "engineering-manager"],
			[nested.id, "engineering-manager", "qa-manager"],
		],
	);
	assert.equal(handoff?.activeDelegations?.[0]?.stageLabel, "等待下游回报");
	assert.ok(
		progress
			.slice(handoffIndex + 1)
			.some(
				(event) =>
					event.collabUpdated &&
					event.activeDelegations?.length === 1 &&
					event.activeDelegations[0]?.kind === "delegation" &&
					event.activeDelegations[0]?.requestMessageId === first.id,
			),
	);
});

test("delegated engineer can request independent QA and return the review chain to the lead", async (t) => {
	const f = await fixture(t, async (worker, prompt) => {
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			assert.equal(worker.options.env?.PA_BLOCK_EDIT_WRITE, "true");
			assert.equal(worker.tools.has("delegate_to_member"), false);
			const revised = prompt.includes("Reviewed version");
			return JSON.stringify({
				verdict: revised ? "passed" : "changes_requested",
				summary: revised ? "Accepted" : "Revise",
				evidence: ["Read supplied snapshot"],
			});
		}
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			await writeFile(join(f.root, "review.md"), "First version");
			const verify = () =>
				worker.call("delegate_to_member", {
					memberId: "qa-manager",
					task: "Verify the current file",
					verification: { target: { kind: "file", reference: "review.md" }, criteria: "Check version" },
				});
			await assert.rejects(
				worker.call("delegate_to_member", {
					memberId: "engineering-manager",
					task: "Self-review",
					verification: { target: { kind: "file", reference: "review.md" }, criteria: "Check" },
				}),
				/cycle/,
			);
			assert.match(JSON.stringify(await verify()), /changes_requested/);
			await writeFile(join(f.root, "review.md"), "Reviewed version");
			assert.match(JSON.stringify(await verify()), /passed/);
			return "Implemented and reviewed by QA";
		}
		const handoff = await worker.call("delegate_to_member", {
			memberId: "engineering-manager",
			task: "Implement and ask QA to verify",
		});
		assert.match(JSON.stringify(handoff), /Implemented and reviewed by QA/);
		assert.match(JSON.stringify(handoff), /changes_requested/);
		assert.match(JSON.stringify(handoff), /passed/);
		assert.match(JSON.stringify(handoff), /qa-manager/);
		return "Lead summary";
	});
	const progress: DispatchProgressEvent[] = [];
	const result = await f.orchestrator.dispatchMatter({
		prompt: "Implement and review",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
		onProgress: (event) => progress.push(event),
	});
	const records = f.store.listMessages(result.matter.id, "internal_collab");
	const parent = records.find((message) => message.metadata?.toMemberId === "engineering-manager");
	const reviews = records.filter((message) => message.metadata?.toMemberId === "qa-manager");
	assert.equal(reviews.length, 2);
	assert.ok(reviews.every((message) => message.metadata?.parentRequestMessageId === parent?.id));
	assert.ok(
		records.some((message) => JSON.stringify(message.metadata?.verification ?? null).includes("changes_requested")),
	);
	assert.ok(records.some((message) => JSON.stringify(message.metadata?.verification ?? null).includes("passed")));
	assert.ok(progress.some((event) => event.activeDelegations?.length === 2));
});

test("discussion delegates cannot request formal independent verification", async (t) => {
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			await assert.rejects(
				worker.call("delegate_to_member", {
					memberId: "qa-manager",
					task: "Review",
					verification: { target: { kind: "file", reference: "review.md" }, criteria: "Review" },
				}),
				/authorized work turn/,
			);
			return "Discussion only";
		}
		await worker.call("delegate_to_member", { memberId: "engineering-manager", task: "Discuss" });
		return "Discussion complete";
	});
	const matter = f.store.createMatter({
		title: "Discussion",
		workspaceId: f.workspace.id,
		leadMemberId: "product-manager",
		discussionAiEnabled: true,
	});
	await f.orchestrator.dispatchMatter({
		matterId: matter.id,
		prompt: "@product-manager discuss",
		interactionMode: "discussion",
	});
});

test("independent review links to a completed assignment and reviews the saved space document", async (t) => {
	const title = "Implementation report";
	const evidence = "Checked the exact supplied version and acceptance criteria";
	const f = await fixture(t, async (worker, prompt) => {
		const member = worker.options.env?.PA_MEMBER_ID;
		if (member === "engineering-manager") return "First version of report completed";
		if (member === "qa-manager") {
			assert.match(prompt, /\[Acceptance criteria\]/);
			assert.match(prompt, /\[Document snapshot\]/);
			const manifest = JSON.parse(worker.options.env?.PA_REQUIRED_TOOLS ?? "[]");
			assert.ok(["read", "bash"].every((name) => manifest.includes(name)));
			assert.ok(["edit", "write"].every((name) => !manifest.includes(name)));
			assert.equal(worker.options.env?.PA_BLOCK_EDIT_WRITE, "true");
			assert.ok(worker.options.args?.includes("--exclude-tools"));
			assert.ok(worker.options.args?.includes("builtin:mcp"));
			assert.ok(worker.options.args?.includes("/tmp/operator-extension.ts"));
			assert.equal(worker.tools.has("delegate_to_member"), false);
			assert.equal(worker.tools.has("save_space_page"), false);
			assert.equal(worker.tools.has("propose_experience"), false);
			const revised = prompt.includes("Reviewed content with checks");
			const report = JSON.stringify({
				verdict: revised ? "passed" : "changes_requested",
				summary: revised ? "OK" : "Missing checks",
				evidence: [evidence],
			});
			return revised ? `已完成核验。\n\n\`\`\`json\n${report}\n\`\`\`` : report;
		}
		await worker.call("delegate_to_member", { memberId: "engineering-manager", task: "Write the report" });
		const stage = (content: string) =>
			worker.call("save_space_page", {
				type: "document",
				title,
				content,
				changeNote: "Include check evidence",
			});
		const verify = (memberId: string) =>
			worker.call("delegate_to_member", {
				memberId,
				task: "Verify the report",
				verification: {
					assignmentNumber: 1,
					target: { kind: "draft", reference: title },
					criteria: "Include check results",
				},
			});
		await stage("First version without checks");
		await assert.rejects(verify("engineering-manager"), /cannot verify their own work/);
		assert.match(JSON.stringify(await verify("qa-manager")), /changes_requested/);
		await stage("Reviewed content with checks");
		assert.match(JSON.stringify(await verify("qa-manager")), /"verdict"\s*:\s*"passed"/);
		if (prompt.endsWith("Change after inspection")) await stage("Unreviewed different version");
		return "Report ready";
	});
	const orchestrator = new TeamOrchestrator({
		...f.options,
		extensions: ["/tmp/operator-extension.ts"],
		templates: f.templates.map((template) =>
			template.id === "qa-manager"
				? { ...template, tools: ["read", "bash", "edit", "write"], mcpDependencies: ["untrusted"] }
				: template,
		),
	});
	const result = await orchestrator.dispatchMatter({
		prompt: "Review and publish the exact report",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	const saved = f.store.spaces.listDocuments({ matterId: result.matter.id });
	assert.equal((await f.store.spaces.getDocument(saved[0]!.id))?.content, "Reviewed content with checks");
	const records = f.store.listMessages(result.matter.id, "internal_collab");
	const [work] = records;
	const reviews = records.filter(
		(entry) => entry.metadata?.verification && typeof entry.metadata?.toMemberId === "string",
	);
	assert.equal(reviews.length, 2);
	for (const entry of reviews)
		assert.match(JSON.stringify(entry.metadata?.verification), new RegExp(work?.id ?? "missing"));
	assert.notDeepEqual(reviews[0]?.metadata?.verification, reviews[1]?.metadata?.verification);
	assert.ok(
		records.some((entry) => entry.metadata?.requestMessageId === reviews[1]?.id && entry.content.includes(evidence)),
	);
	await orchestrator.dispatchMatter({ matterId: result.matter.id, prompt: "Change after inspection" });
	const latest = f.store.spaces.listDocuments({ matterId: result.matter.id });
	assert.ok(
		(await Promise.all(latest.map((entry) => f.store.spaces.getDocument(entry.id)))).some(
			(doc) => doc?.content === "Unreviewed different version",
		),
	);
});

test("file reviews detect changed snapshots and commit reviews require observed workspace checks", async (t) => {
	let revision = "";
	const f = await fixture(t, async (worker, prompt) => {
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			if (prompt.includes("[File snapshot]")) {
				assert.match(prompt, /Original fixture source/);
				await writeFile(join(f.root, "notes.md"), "Changed during the review");
			} else assert.ok(prompt.includes(revision));
			return JSON.stringify({ verdict: "passed", summary: "Checked", evidence: ["Reported result"] });
		}
		const review = (kind: "file" | "commit", reference: string) =>
			worker.call("delegate_to_member", {
				memberId: "qa-manager",
				task: "Review the pinned source",
				verification: { target: { kind, reference }, criteria: "Check contents" },
			});
		await assert.rejects(review("commit", "HEAD"), /full Git commit hash/);
		const fileReview = JSON.stringify(await review("file", "notes.md"));
		assert.match(fileReview, /inconclusive.*验收对象已变更/);
		const commitReview = JSON.stringify(await review("commit", revision));
		assert.match(commitReview, /inconclusive.*未观察到成功完成的仓库读取/);
		return "Review records saved";
	});
	const git = (...args: string[]) => execFileSync("git", args, { cwd: f.root, encoding: "utf8" });
	await writeFile(join(f.root, "notes.md"), "Original fixture source");
	git("init", "-q");
	git("add", "notes.md");
	git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Initial fixture");
	revision = git("rev-parse", "HEAD").trim();
	const result = await f.orchestrator.dispatchMatter({
		prompt: "Review the exact inputs",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	const board = f.store.listMessages(result.matter.id, "internal_collab");
	assert.equal(board.length, 4);
	assert.ok(board.some((post) => JSON.stringify(post.metadata?.verification).includes(revision)));
});

test("a changed saved session header is rejected, and the session directory alone never chooses a conversation", async (t) => {
	const f = await fixture(t, async () => "ok");
	const result = await f.orchestrator.dispatchMatter({ prompt: "私有内容", workspaceId: f.workspace.id });
	await writeFile(f.workers[0]!.sessionFile, `${JSON.stringify({ type: "session", id: "foreign", cwd: f.root })}\n`);
	await assert.rejects(
		f.orchestrator.dispatchMatter({ matterId: result.matter.id, prompt: "继续" }),
		/identity or workspace/,
	);
	const another = await f.orchestrator.dispatchMatter({ prompt: "另一事项", workspaceId: f.workspace.id });
	assert.notEqual(result.matter.id, another.matter.id);
	assert.equal(f.workers[1]?.options.sessionFile, undefined);
});

test("turn deadline cancels the entire collaboration without treating it as successful completion", async (t) => {
	const f = await fixture(t, async (_worker, _prompt, options) => {
		options.signal?.throwIfAborted();
		await new Promise<void>((_resolve, reject) =>
			options.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true }),
		);
		return "unreachable";
	});
	const matter = f.store.createMatter({
		title: "deadline",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	await assert.rejects(
		f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "执行", timeoutMs: 100 }),
		/timed out/,
	);
	assert.ok(f.workers.every((worker) => worker.stopped));
	assert.equal(f.store.getMatter(matter.id)?.status, "open");
	assert.equal(f.store.spaces.listDocuments({ matterId: matter.id }).length, 0);
});

test("shutdown cancels a host dialog wait and waits for cleanup before releasing the database", async (t) => {
	let dialogOpened!: () => void;
	const opened = new Promise<void>((resolve) => {
		dialogOpened = resolve;
	});
	const f = await fixture(t, async (worker) => {
		await worker.askDialog();
		return "not reached";
	});
	f.orchestrator.setDialogHandler(() => {
		dialogOpened();
		return new Promise(() => {});
	});
	const running = f.orchestrator.dispatchMatter({ prompt: "提问", workspaceId: f.workspace.id });
	await opened;
	await f.orchestrator.shutdown();
	const res = await running;
	assert.equal(res.runResult.aborted, true);
	assert.match(res.replyText, /服务正在关闭或重启/);
	assert.ok(f.workers.every((worker) => worker.stopped));
	assert.equal(f.db.prepare("SELECT * FROM matter_execution_leases").all().length, 0);
});

test("abortMatter waits for execution cleanup and releases the lease before reporting completion", async (t) => {
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const f = await fixture(t, async (_worker, _prompt, options) => {
		entered.resolve();
		await new Promise<void>((done) => options.signal?.addEventListener("abort", () => done(), { once: true }));
		await release.promise;
		return "已停止";
	});
	const matter = f.store.createMatter({ title: "stop then change context", workspaceId: f.workspace.id });
	const pending = f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "work" });
	await entered.promise;
	let stopped = false;
	const stopping = f.orchestrator.abortMatter(matter.id).then(() => {
		stopped = true;
	});
	try {
		await new Promise<void>((done) => setImmediate(done));
		assert.equal(stopped, false);
	} finally {
		release.resolve();
		await pending;
		await stopping;
	}
	assert.equal(f.orchestrator.isMatterRunning(matter.id), false);
	assert.equal(f.db.prepare("SELECT count(*) AS n FROM matter_execution_leases").get()?.n, 0);
});

test("legacy sessions without proven organization scope remain archived while a fresh scoped session starts", async (t) => {
	const f = await fixture(t, async () => "ok");
	const first = await f.orchestrator.dispatchMatter({ prompt: "old", workspaceId: f.workspace.id });
	f.db.exec("UPDATE worker_sessions SET context_key = NULL, message_cursor = NULL");
	f.store.appendMessage({
		matterId: first.matter.id,
		channel: "user",
		senderType: "member",
		senderId: first.assignedMember.id,
		content: "LEGACY_UNSCOPED_BACKGROUND",
	});
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "continue" });
	assert.equal(f.workers[1]?.options.sessionFile, undefined);
	assert.notEqual(f.workers[1]?.sessionFile, f.workers[0]?.sessionFile);
	assert.match(await readFile(f.workers[0]!.sessionFile, "utf8"), /old/);
	assert.doesNotMatch(f.workers[1]?.prompt ?? "", /LEGACY_UNSCOPED_BACKGROUND/);
	assert.ok(f.store.listMessages(first.matter.id).some((message) => message.content === "LEGACY_UNSCOPED_BACKGROUND"));
});

test("conversations stay in chat and a saved space document carries its change basis", async (t) => {
	const f = await fixture(t, async (worker, prompt) => {
		if (prompt.includes("发布阶段设计版本")) {
			await worker.call("save_space_page", {
				type: "document",
				title: "便笺设计",
				content: "已整合单人、本地文本范围，定义保存与恢复的验收条件。",
				changeNote: "根据前面三轮范围澄清，形成可审阅的阶段设计版本。",
				summary: "便笺阶段设计",
			});
		}
		return "已记下本次讨论。";
	});
	const first = await f.orchestrator.dispatchMatter({
		prompt: "先讨论目标",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	for (const prompt of ["澄清一个限制", "修改「便笺设计」的一个术语，先讨论不发布"]) {
		await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt });
		assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
	}
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "发布阶段设计版本" });
	const [document] = f.store.spaces.listDocuments({ matterId: first.matter.id });
	assert.ok(document);
	assert.equal(document.revision, 1);
	const reply = f.store.listMessages(first.matter.id, "user").at(-1);
	assert.match(JSON.stringify(reply?.metadata?.spaceDocuments), /前面三轮范围澄清/);
	assert.match(JSON.stringify(reply?.metadata?.spaceDocuments), new RegExp(document.id));
	assert.ok(reply?.metadata?.sourceUserMessageId);
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "随后继续讨论一个小问题" });
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 1);
});

test("delegation suspends parent idle watchdog and forwards colleague progress and collab updates", async (t) => {
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			assert.equal(f.workers[0]?.idleSuspendActive, true);
			worker.emitEvent({
				type: "tool_execution_start",
				toolName: "read",
				toolCallId: "eng-read",
				args: { path: "docs/prd.md" },
			});
			worker.emitEvent({ type: "tool_execution_end", toolName: "read", toolCallId: "eng-read" });
			return "技术方案已完成读取分析。";
		}
		assert.equal(worker.idleSuspendActive, false);
		await worker.call("delegate_to_member", {
			memberId: "engineering-manager",
			task: "分析架构与读取关键文件",
		});
		assert.equal(worker.idleSuspendActive, false);
		assert.ok(worker.idleSuspendCount >= 1);
		return "已汇总研发分析结论。";
	});
	const events: Array<{
		stage: string;
		label: string;
		collabUpdated?: boolean;
		activeNames: string[];
		recentSummaries: string[];
	}> = [];
	const result = await f.orchestrator.dispatchMatter({
		prompt: "用户目标：启动并行技术评估",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		onProgress: (evt) => {
			events.push({
				stage: evt.stage,
				label: evt.label,
				collabUpdated: evt.collabUpdated,
				activeNames: (evt.activeDelegations ?? []).map((entry) => entry.memberName),
				recentSummaries: (evt.recentLogs ?? []).map((item) => `${item.memberName}:${item.summary}`),
			});
		},
	});
	assert.match(result.replyText, /已汇总研发分析结论/);
	assert.ok(events.some((evt) => evt.collabUpdated === true && evt.activeNames.includes("Engineering Manager")));
	assert.ok(
		events.some((evt) => evt.stage === "tool" && /Engineering Manager/.test(evt.label) && /读取文件/.test(evt.label)),
	);
	assert.ok(
		events.some((evt) =>
			evt.recentSummaries.some((line) => /Engineering Manager:读取文件：docs\/prd\.md/.test(line)),
		),
	);
	assert.ok(events.some((evt) => evt.collabUpdated === true && evt.activeNames.length === 0));
});

test("failed delegation is not permanently cached so same-task retry runs a fresh worker", async (t) => {
	let engineerAttempts = 0;
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			engineerAttempts += 1;
			if (engineerAttempts === 1) throw new Error("temporary network interruption");
			return "重试后已完成评估。";
		}
		const args = { memberId: "engineering-manager", task: "核查可行性与工作量" };
		await assert.rejects(worker.call("delegate_to_member", args, "attempt-1"), /temporary network interruption/);
		const retryResult = await worker.call("delegate_to_member", args, "attempt-2");
		assert.match(JSON.stringify(retryResult), /重试后已完成评估/);
		return "已通过重试拿到研发经理评估。";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "请让研发经理核查评估",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	assert.equal(engineerAttempts, 2);
	assert.match(result.replyText, /已通过重试拿到研发经理评估/);
});

test("proactive observer chimes in with independent user bubble while silent observer writes nothing", async (t) => {
	let pmPromptCount = 0;
	let emPromptCount = 0;
	let qaPromptCount = 0;
	const f = await fixture(t, async (worker, prompt) => {
		const ctx = worker.options.env?.PA_MEMBER_CONTEXT ?? "";
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			emPromptCount += 1;
			assert.equal(worker.options.env?.PA_CAN_SAVE_SPACE, "false");
			assert.equal(worker.options.args?.includes(resolveBuiltinExtensionPath("delegation")), false);
			assert.equal(worker.options.args?.includes(resolveBuiltinExtensionPath("skill-capture")), false);
			const manifest = JSON.parse(worker.options.env?.PA_REQUIRED_TOOLS ?? "[]") as string[];
			assert.ok(["read", "bash", "edit", "write"].every((name) => manifest.includes(name)));
			assert.ok(worker.options.args?.includes("builtin:mcp"));
			assert.ok(worker.options.args?.includes("/tmp/operator-extension.ts"));
			assert.equal(worker.tools.has("save_space_page"), false);
			assert.equal(worker.tools.has("delegate_to_member"), false);
			assert.match(ctx, /## Observer participation/);
			assert.match(prompt, /方案将直接同步拉取全库 10 万条记录/);
			return "技术提醒：首屏直接同步拉取 10 万条会阻塞主线程，建议改为分页+IndexedDB 增量缓存。";
		}
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			qaPromptCount += 1;
			assert.equal(worker.options.env?.PA_CAN_SAVE_SPACE, "false");
			return "[SILENT]";
		}
		pmPromptCount += 1;
		return "好的，我们方案将直接同步拉取全库 10 万条记录，先推进需求定义。";
	});
	const orchestrator = new TeamOrchestrator({
		...f.options,
		extensions: ["/tmp/operator-extension.ts"],
		templates: f.templates.map((template) =>
			template.id === "engineering-manager"
				? { ...template, tools: ["read", "bash", "edit", "write"], mcpDependencies: ["untrusted"] }
				: template,
		),
	});
	const result = await orchestrator.dispatchMatter({
		prompt: "请评估书架首屏加载方案",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		observerMemberIds: ["engineering-manager", "qa-manager"],
	});
	assert.ok(
		f.workers
			.find((worker) => worker.options.env?.PA_MEMBER_ID === "product-manager")
			?.options.args?.includes("/tmp/operator-extension.ts"),
	);
	assert.equal(pmPromptCount, 1);
	assert.equal(emPromptCount, 1);
	assert.equal(qaPromptCount, 1);
	assert.equal(result.observerMessages?.length, 1);
	const userMessages = f.store.listMessages(result.matter.id, "user");
	assert.equal(userMessages.length, 3);
	assert.equal(userMessages[1]?.senderId, "product-manager");
	assert.equal(userMessages[2]?.senderId, "engineering-manager");
	assert.equal(userMessages[2]?.metadata?.observerIntervention, true);
	assert.equal(userMessages[2]?.metadata?.leadMemberId, "product-manager");
	assert.match(userMessages[2]?.content ?? "", /分页\+IndexedDB 增量缓存/);
	assert.equal(
		userMessages.some((msg) => msg.senderId === "qa-manager"),
		false,
	);
	assert.equal(f.store.spaces.listDocuments({ matterId: result.matter.id }).length, 0);
	assert.deepEqual(f.store.getMatter(result.matter.id)?.observerMemberIds, ["engineering-manager", "qa-manager"]);
});

test("late-joining observer receives summarized background digest rather than full historical session logs", async (t) => {
	const observerPrompts: string[] = [];
	const f = await fixture(t, async (worker, prompt) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			observerPrompts.push(prompt);
			return "[SILENT]";
		}
		if (prompt.includes("第1轮")) {
			f.store.appendMessage({
				matterId: f.store.listMatters()[0]!.id,
				channel: "internal_collab",
				senderType: "member",
				senderId: "product-manager",
				content: "INTERNAL_SECRET_TRACE_SHOULD_NOT_LEAK",
			});
			return `第1轮长篇细节：${"A".repeat(1200)}_TAIL_MARKER_IGNORED`;
		}
		return "第2轮讨论：先定边界再开发。";
	});
	const turn1 = await f.orchestrator.dispatchMatter({
		prompt: "第1轮先讨论历史方案",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	await f.orchestrator.dispatchMatter({
		matterId: turn1.matter.id,
		prompt: "第2轮把研发拉进旁听",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		observerMemberIds: ["engineering-manager"],
	});
	assert.equal(observerPrompts.length, 1);
	const seen = observerPrompts[0]!;
	assert.match(seen, /Brief background for the observer/);
	assert.doesNotMatch(seen, /INTERNAL_SECRET_TRACE_SHOULD_NOT_LEAK/);
	assert.doesNotMatch(seen, /TAIL_MARKER_IGNORED/);
	assert.match(seen, /第2轮讨论：先定边界再开发/);
});

test("aborted turn skips observer evaluation", async (t) => {
	let workerCount = 0;
	let markStarted!: () => void;
	const started = new Promise<void>((resolveStarted) => {
		markStarted = resolveStarted;
	});
	const f = await fixture(t, async (_worker, _prompt, options) => {
		workerCount += 1;
		markStarted();
		await new Promise((_resolve, reject) => {
			options.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
		});
		return "unreachable";
	});
	const matter = f.store.createMatter({
		title: "Abort observer check",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
		observerMemberIds: ["engineering-manager"],
	});
	const pending = f.orchestrator.dispatchMatter({
		matterId: matter.id,
		prompt: "开始一个将被取消的任务",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	await started;
	await f.orchestrator.abortMatter(matter.id);
	const res = await pending;
	assert.equal(res.runResult.aborted, true);
	assert.equal(workerCount, 1);
	assert.equal(res.observerMessages?.length ?? 0, 0);
});

test("dispatchMatter forwards attached images to lead and observer workers without bloating DB metadata", async (t) => {
	const receivedImagesByMember = new Map<string, Array<{ type: string; data: string; mimeType: string }>>();
	const lateObserverPrompts: string[] = [];
	const pngBase64 = Buffer.from("fake-png-bytes").toString("base64");

	const f = await fixture(t, async (worker, prompt, options) => {
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			lateObserverPrompts.push(prompt);
			return "[SILENT]";
		}
		const memberKey =
			worker.options.env?.PA_MEMBER_ID === "engineering-manager" ? "engineering-manager" : "product-manager";
		if (options.images) {
			receivedImagesByMember.set(memberKey, options.images);
		}
		if (memberKey === "engineering-manager") {
			return "[SILENT]";
		}
		return "已查看你上传的界面截图。";
	});

	const firstTurn = await f.orchestrator.dispatchMatter({
		prompt: "",
		images: [
			{
				type: "image",
				data: pngBase64,
				mimeType: "image/png",
				name: "wireframe.png",
				url: "/api/uploads/test-wireframe.png",
			},
		],
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		observerMemberIds: ["engineering-manager"],
	});

	assert.equal(firstTurn.matter.title, "图片：wireframe.png");
	assert.deepEqual(receivedImagesByMember.get("product-manager"), [
		{ type: "image", data: pngBase64, mimeType: "image/png" },
	]);
	assert.deepEqual(receivedImagesByMember.get("engineering-manager"), [
		{ type: "image", data: pngBase64, mimeType: "image/png" },
	]);

	const storedMessages = f.store.listMessages(firstTurn.matter.id, "user");
	const userMsg = storedMessages.find((msg) => msg.senderType === "user");
	assert.ok(userMsg);
	assert.equal(userMsg.content, "");
	assert.deepEqual(userMsg.metadata?.images, [
		{ url: "/api/uploads/test-wireframe.png", mimeType: "image/png", name: "wireframe.png" },
	]);
	assert.equal(JSON.stringify(userMsg.metadata).includes(pngBase64), false);

	await f.orchestrator.dispatchMatter({
		matterId: firstTurn.matter.id,
		prompt: "请结合刚才那张图补充说明",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		observerMemberIds: ["engineering-manager", "qa-manager"],
	});
	assert.equal(lateObserverPrompts.length, 1);
	assert.match(lateObserverPrompts[0]!, /\[Image attachments: 1\]/);
});

test("lead receives compact cache-stable capability index and can load full scoped evidence via read_team_roles", async (t) => {
	let checked = false;
	const f = await fixture(t, async (worker, prompt) => {
		const turn = worker.options.env?.PA_TURN_CONTEXT ?? "";
		assert.match(turn, /Team capability index/);
		assert.match(turn, /read_team_roles\(\{ includeCapabilities: true \}\)/);
		assert.match(prompt, /Current role: product-manager; session mode: lead/);
		assert.match(prompt, /Tools observed during this worker's startup handshake: .*read_space/);
		assert.match(turn, /engineering-manager.*consultable/);
		assert.match(turn, /past internal startup: recorded/);
		assert.doesNotMatch(turn, /historical_marker|outside_workspace_marker|outside_org_marker|observer_marker/);

		const response = (await invokeTool(worker.options, "read_team_roles", { includeCapabilities: true })) as {
			result?: {
				roles?: Array<{ id: string }>;
				teamCapabilities?: string;
			};
		};
		const parsed = response.result ?? {};
		assert.ok(Array.isArray(parsed.roles));
		assert.ok(!parsed.roles.some((r) => r.id === "pi-default"));
		const caps = parsed.teamCapabilities ?? "";
		assert.match(caps, /Team capability cards/);
		assert.match(caps, /engineering-manager.*consultable/);
		assert.match(caps, /Role definition — responsibilities/);
		assert.match(caps, /role tool suggestions/);
		assert.match(caps, /historical_marker/);
		assert.doesNotMatch(caps, /outside_workspace_marker|outside_org_marker|observer_marker/);
		assert.match(caps, /not live availability/);

		worker.emitEvent({ type: "tool_execution_start", toolCallId: "search-1", toolName: "web_search" });
		worker.emitEvent({ type: "tool_execution_end", toolCallId: "search-1", toolName: "web_search", isError: true });
		worker.emitEvent({ type: "tool_execution_start", toolCallId: "skill-1", toolName: "load_available_skill" });
		worker.emitEvent({
			type: "tool_execution_end",
			toolCallId: "skill-1",
			toolName: "load_available_skill",
			isError: false,
		});
		checked = true;
		return "能力已检查";
	});
	const matter = f.store.createMatter({
		title: "能力检查",
		workspaceId: f.workspace.id,
		leadMemberId: "product-manager",
	});
	const appendReady = (workspaceId: string, repoPath: string, mode: string, tool: string, orgId = f.workspace.orgId) =>
		f.store.appendMessage({
			matterId: matter.id,
			channel: "notice",
			senderType: "system",
			senderId: "engineering-manager",
			metadata: { workspaceId, repoPath, orgId, sourceUserMessageId: "earlier-turn" },
			content: JSON.stringify({ method: "runtime_ready", sessionMode: mode, discussionMode: false, tools: [tool] }),
		});
	appendReady(f.workspace.id, f.workspace.repoPath, "internal", "historical_marker");
	appendReady("other-workspace", "/elsewhere", "internal", "outside_workspace_marker");
	appendReady(f.workspace.id, f.workspace.repoPath, "internal", "outside_org_marker", "org-other");
	appendReady(f.workspace.id, f.workspace.repoPath, "observer", "observer_marker");
	await f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "了解团队能力" });
	assert.equal(checked, true);
	const snapshot = f.store.listMessages(matter.id, "user").findLast((message) => message.senderType === "member")
		?.metadata?.progressSnapshot as {
		recentLogs?: Array<{ toolName?: string; toolStatus?: string }>;
	};
	assert.ok(
		snapshot.recentLogs?.some((entry) => entry.toolName === "load_available_skill" && entry.toolStatus === "success"),
	);
	assert.ok(snapshot.recentLogs?.some((entry) => entry.toolName === "web_search" && entry.toolStatus === "error"));
});

test("GitHub fetch events report evidence and temporary lifetime without exposing the host clone path", async (t) => {
	const f = await fixture(t, async (worker) => {
		worker.emitEvent({
			type: "tool_execution_start",
			toolCallId: "fetch-1",
			toolName: "fetch_content",
			args: { url: "https://github.com/example/repo?token=hidden" },
		});
		worker.emitEvent({
			type: "tool_execution_end",
			toolCallId: "fetch-1",
			toolName: "fetch_content",
			isError: false,
			result: {
				content: [
					{
						type: "text",
						text: "Repository cloned to: /tmp/pi-github-repos/runtime-test/abc\n\n## Structure\n... (truncated at 200 entries)",
					},
				],
			},
		});
		return "看过目录与 README";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "了解仓库",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	const entries = f.store.listMessages(result.matter.id, "notice");
	const notice = entries.find((item) => item.content.includes('"method":"web_fetch_evidence"'));
	assert.ok(notice);
	assert.deepEqual(JSON.parse(notice.content), {
		method: "web_fetch_evidence",
		toolCallId: "fetch-1",
		source: "https://github.com/example/repo",
		kind: "temporary_clone",
		truncated: true,
	});
	assert.doesNotMatch(notice.content, /token|runtime-test/);
	assert.equal(notice.metadata?.workspaceId, f.workspace.id);
	assert.ok(typeof notice.metadata?.sourceUserMessageId === "string");
});
