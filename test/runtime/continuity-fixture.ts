import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type test from "node:test";
import skillCaptureExtension from "../../pa-extensions/skill-capture/pi/index.ts";
import spaceExtension from "../../pa-extensions/space/pi/index.ts";
import type { PiHostToolExtensionApi } from "../../pa-extensions/worker-runtime/pi/bridge-client.ts";
import workerRuntimeExtension from "../../pa-extensions/worker-runtime/pi/index.ts";
import { resolveBuiltinExtensionPath } from "../../packages/server/src/extensions/builtin-paths.ts";
import type { DecisionClassifier } from "../../packages/server/src/orchestrator/architect/system-one.ts";
import { type RpcWorkerLike, TeamOrchestrator } from "../../packages/server/src/orchestrator/team-orchestrator.ts";
import { loadRoleTemplatesFromDir } from "../../packages/server/src/roles/template-loader.ts";
import type {
	PiRpcWorkerOptions,
	PromptRunResult,
	RunPromptOptions,
} from "../../packages/server/src/rpc/pi-rpc-worker.ts";
import { openPersonalAgentDatabase } from "../../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../../packages/server/src/storage/repositories.ts";
import delegationExtension from "../../pi-extensions/delegation/index.ts";
import humanQuestionExtension from "../../pi-extensions/human-question/index.ts";

type Tool = Parameters<PiHostToolExtensionApi["registerTool"]>[0];
type Responder = (worker: SessionWorker, prompt: string, options: RunPromptOptions) => Promise<string>;

/** Model fixture, but uses the shipped Pi extension, authenticated HTTP bridge and real session files. */
export class SessionWorker implements RpcWorkerLike {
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

export async function fixture(t: test.TestContext, respond: Responder, classifier?: DecisionClassifier) {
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
