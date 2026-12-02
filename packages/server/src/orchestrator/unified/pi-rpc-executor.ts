/** Real PiRpcWorker executor + loopback HTTP bridge for P-1004 unified turns (F2). */

import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import type { TaskRunActualModel } from "@pa/contracts";
import {
	PiRpcWorker,
	type PiRpcWorkerOptions,
	type PromptRunResult,
	type RpcExtensionUIDialogRequest,
	type RpcExtensionUIResponsePayload,
	type RunPromptOptions,
	type SessionEventListener,
} from "@pa/pi-rpc";
import { resolveRepoAssetPath } from "../../build-support.ts";
import type { BoardAddArgs, BoardPostArgs } from "./board-tools.ts";
import type { ReadSpaceArgs, SaveSpacePageArgs, UnifiedSpaceTools } from "./space-tools.ts";
import {
	buildUnifiedPiSpawnConfig,
	type UnifiedTurnExecutionRequest,
	type UnifiedTurnExecutionResult,
	type UnifiedTurnExecutor,
	type UnifiedTurnTools,
} from "./unified-runner.ts";

export interface UnifiedReadyTelemetry {
	activeTools: string[];
	actualModel: TaskRunActualModel | null;
}

export interface UnifiedBoardHttpBridge {
	url: string;
	token: string;
	getReadyTelemetry(): UnifiedReadyTelemetry | null;
	close(): Promise<void>;
}

/** Minimal worker interface allowing real `PiRpcWorker` in production and lightweight mocks in offline tests. */
export interface UnifiedRpcWorkerLike {
	start(): Promise<void>;
	stop(): Promise<void>;
	abort(): Promise<void>;
	getState(): Promise<{
		model?: { provider?: string; id?: string; model?: string } | null;
		thinkingLevel?: string;
	}>;
	onEvent(listener: SessionEventListener): () => void;
	runPromptAndWait(message: string, options?: RunPromptOptions): Promise<PromptRunResult>;
}

export interface CreatePiRpcUnifiedExecutorOptions {
	cwd: string;
	executable?: string;
	/** Path to `pi-extensions/unified-board/index.ts` (defaults to repo builtin). */
	unifiedBoardExtensionPath?: string;
	/** Path to `pa-extensions/space/pi/index.ts` (defaults to repo builtin). */
	spaceExtensionPath?: string;
	/** Whether the current project/chat is bound to a code workspace (gates `pi-extensions/spec-graph` loading). */
	hasCodeWorkspace?: boolean;
	/** Whether the active main session may write specs (false for read-only members such as `org_viewer`). */
	canWriteSpecs?: boolean;
	/** Optional override path to `pi-extensions/spec-graph/index.ts`. */
	specGraphExtensionPath?: string;
	/** Optional override path to `pi-extensions/spec-graph/skills`. */
	specGraphSkillDir?: string;
	/** Optional override path to `pa-extensions/workflow/pi/index.ts` (mounted for `main` only). */
	workflowExtensionPath?: string;
	/** Whether to mount the 3-line `pa-workflow` section router on `main` turns (default true). */
	enableWorkflowRouting?: boolean;
	/** Optional `--skill` directories discovered by Pi natively. */
	skillDirs?: readonly string[];
	/** Optional dialog handler (bridges Pi `ctx.ui` / `skill-trust` / clarification dialogs to `DialogBroker`). */
	onDialog?: (ctx: {
		chatId: string;
		instanceName: string;
		request: RpcExtensionUIDialogRequest;
	}) => Promise<RpcExtensionUIResponsePayload>;
	/** Optional custom worker factory (defaults to real `PiRpcWorker`). */
	workerFactory?: (options: PiRpcWorkerOptions) => UnifiedRpcWorkerLike;
	/** Optional per-turn timeout in ms (defaults to PiRpcWorker default). */
	timeoutMs?: number;
}

function parseActualModel(raw: unknown): TaskRunActualModel | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const rec = raw as Record<string, unknown>;
	const provider = typeof rec.provider === "string" ? rec.provider.trim() : "";
	const model = typeof rec.model === "string" ? rec.model.trim() : typeof rec.id === "string" ? rec.id.trim() : "";
	if (!provider || !model) return null;
	const thinkingLevel =
		typeof rec.thinkingLevel === "string" && rec.thinkingLevel.trim() ? rec.thinkingLevel.trim() : undefined;
	return thinkingLevel ? { provider, model, thinkingLevel } : { provider, model };
}

/** Starts a per-turn loopback HTTP bridge (`127.0.0.1:0`) for `pi-extensions/unified-board/index.ts` and `pa-extensions/space/pi/index.ts`. */
export async function createUnifiedBoardHttpBridge(
	boardTools: UnifiedTurnTools,
	signal: AbortSignal,
	spaceTools?: UnifiedSpaceTools,
): Promise<UnifiedBoardHttpBridge> {
	const token = randomBytes(24).toString("hex");
	let readyTelemetry: UnifiedReadyTelemetry | null = null;
	const inflight = new Set<Promise<void>>();

	const server: Server = createServer((req, res) => {
		req.setTimeout(0);
		res.setTimeout(0);
		const op = (async () => {
			try {
				if (req.method !== "POST" || req.headers.authorization !== `Bearer ${token}`) {
					res.writeHead(403, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Forbidden" }));
					return;
				}
				const chunks: Buffer[] = [];
				let size = 0;
				for await (const chunk of req) {
					size += chunk.length;
					if (size > 262_144) throw new Error("Unified board bridge payload too large");
					chunks.push(chunk);
				}
				const parsed = chunks.length > 0 ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown) : {};
				if (signal.aborted) {
					res.writeHead(499, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Aborted" }));
					return;
				}
				const body =
					parsed && typeof parsed === "object" && !Array.isArray(parsed)
						? (parsed as Record<string, unknown>)
						: {};

				let result: unknown;
				if (req.url === "/ready") {
					const activeTools = Array.isArray(body.activeTools)
						? body.activeTools.filter((item): item is string => typeof item === "string")
						: [];
					readyTelemetry = {
						activeTools,
						actualModel: parseActualModel(body.actualModel),
					};
					result = { ready: true };
				} else if (req.url === "/board/add") {
					result = boardTools.boardAdd(body as unknown as BoardAddArgs);
				} else if (req.url === "/board/post") {
					result = boardTools.boardPost(body as unknown as BoardPostArgs);
				} else if (req.url === "/tool") {
					const toolName = typeof body.tool === "string" ? body.tool : "";
					const toolArgs =
						body.args && typeof body.args === "object" && !Array.isArray(body.args)
							? (body.args as Record<string, unknown>)
							: {};
					if (toolName === "read_space") {
						if (!spaceTools) throw new Error("当前 Agent 未挂载资料空间读取工具");
						result = await spaceTools.readSpace(toolArgs as unknown as ReadSpaceArgs);
					} else if (toolName === "save_space_page") {
						if (!spaceTools) throw new Error("当前 Agent 未挂载资料空间写入工具");
						result = await spaceTools.saveSpacePage(toolArgs as unknown as SaveSpacePageArgs);
					} else {
						throw new Error(`Unsupported unified bridge tool: ${toolName || "unknown"}`);
					}
				} else {
					res.writeHead(404, { "Content-Type": "application/json" }).end(
						JSON.stringify({ error: "Unknown route" }),
					);
					return;
				}

				res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ result }));
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const statusCode =
					error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number"
						? error.statusCode
						: 400;
				if (!res.writableEnded) {
					res.writeHead(statusCode, { "Content-Type": "application/json" }).end(
						JSON.stringify({ error: message }),
					);
				}
			}
		})();
		inflight.add(op);
		void op.finally(() => inflight.delete(op));
	});

	server.requestTimeout = 0;
	server.headersTimeout = 0;
	server.keepAliveTimeout = 0;

	await new Promise<void>((resolveListen, rejectListen) => {
		server.once("error", rejectListen);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", rejectListen);
			resolveListen();
		});
	});
	const address = server.address();
	if (!address || typeof address === "string") {
		server.close();
		throw new Error("Failed to bind unified board HTTP bridge");
	}

	return {
		url: `http://127.0.0.1:${address.port}`,
		token,
		getReadyTelemetry: () => readyTelemetry,
		async close(): Promise<void> {
			const closed = new Promise<void>((resolveClose) => server.close(() => resolveClose()));
			server.closeAllConnections();
			await Promise.allSettled([...inflight]);
			await closed;
		},
	};
}

/**
 * Creates a `UnifiedTurnExecutor` backed by real `PiRpcWorker` + `pi-extensions/unified-board`.
 * Preserves partial assistant output on abort (`P-0915`) and captures `runtime_ready` actual model evidence (`P-0919`).
 */
export function createPiRpcUnifiedExecutor(options: CreatePiRpcUnifiedExecutorOptions): UnifiedTurnExecutor {
	const extensionPath =
		options.unifiedBoardExtensionPath ?? resolveRepoAssetPath("pi-extensions/unified-board/index.ts");
	const defaultSpaceExtensionPath =
		options.spaceExtensionPath ?? resolveRepoAssetPath("pa-extensions/space/pi/index.ts");
	const shouldMountSpecGraph = Boolean(options.hasCodeWorkspace || options.specGraphExtensionPath);
	const resolvedSpecGraphExtensionPath = shouldMountSpecGraph
		? (options.specGraphExtensionPath ?? resolveRepoAssetPath("pi-extensions/spec-graph/index.ts"))
		: undefined;
	const resolvedSpecGraphSkillDir = shouldMountSpecGraph
		? (options.specGraphSkillDir ?? resolveRepoAssetPath("pi-extensions/spec-graph/skills"))
		: undefined;
	const defaultWorkflowExtensionPath =
		options.enableWorkflowRouting === false
			? undefined
			: (options.workflowExtensionPath ?? resolveRepoAssetPath("pa-extensions/workflow/pi/index.ts"));
	const createWorker = options.workerFactory ?? ((workerOpts: PiRpcWorkerOptions) => new PiRpcWorker(workerOpts));

	return async (request: UnifiedTurnExecutionRequest): Promise<UnifiedTurnExecutionResult> => {
		if (request.signal.aborted) {
			return { status: "cancelled", finalText: "" };
		}

		const sessionFile = request.run.piSessionFile ?? resolve(options.cwd, `.unified-${request.instanceName}.jsonl`);
		mkdirSync(dirname(sessionFile), { recursive: true });

		const bridge = await createUnifiedBoardHttpBridge(request.boardTools, request.signal, request.spaceTools);
		const spawnConfig = buildUnifiedPiSpawnConfig({
			role: request.role,
			tools: request.tools,
			sessionFile,
			unifiedBoardExtensionPath: extensionPath,
			spaceExtensionPath: request.spaceTools ? defaultSpaceExtensionPath : undefined,
			canSaveSpace: request.spaceTools?.canSaveSpace,
			specGraphExtensionPath: resolvedSpecGraphExtensionPath,
			specGraphSkillDir: resolvedSpecGraphSkillDir,
			canWriteSpecs: options.canWriteSpecs,
			workflowExtensionPath: request.role === "main" ? defaultWorkflowExtensionPath : undefined,
			bridgeUrl: bridge.url,
			bridgeToken: bridge.token,
			projectId: request.run.projectId,
			instanceName: request.instanceName,
			skillDirs: options.skillDirs,
		});

		// `PiRpcWorker` prepends `--mode rpc` and `--session <sessionFile>`, so strip those from spawnConfig.args.
		const extraArgs: string[] = [];
		for (let i = 0; i < spawnConfig.args.length; i += 1) {
			const arg = spawnConfig.args[i]!;
			if (arg === "--mode" || arg === "--session") {
				i += 1;
				continue;
			}
			extraArgs.push(arg);
		}
		if (request.systemPrompt.trim()) {
			extraArgs.push("--append-system-prompt", request.systemPrompt);
		}
		if (request.run.requestedModel?.thinkingLevel) {
			extraArgs.push("--thinking", request.run.requestedModel.thinkingLevel);
		}

		const worker = createWorker({
			cwd: options.cwd,
			executable: options.executable,
			sessionFile,
			provider: request.run.requestedModel?.provider,
			model: request.run.requestedModel?.model,
			args: extraArgs,
			env: spawnConfig.env,
			onDialog: options.onDialog
				? (dialogRequest) =>
						options.onDialog!({
							chatId: request.run.chatId,
							instanceName: request.instanceName,
							request: dialogRequest,
						})
				: undefined,
		});

		const streamedChunks: string[] = [];
		const offEvent = worker.onEvent((event) => {
			if (event.type !== "message_update") return;
			const deltaEvent = event.assistantMessageEvent as { type?: unknown; delta?: unknown } | undefined;
			if (deltaEvent?.type === "text_delta" && typeof deltaEvent.delta === "string" && deltaEvent.delta.length > 0) {
				streamedChunks.push(deltaEvent.delta);
				request.emitTextDelta(deltaEvent.delta);
			}
		});

		const onAbort = () => {
			void worker.abort().catch(() => {});
		};
		request.signal.addEventListener("abort", onAbort, { once: true });

		try {
			await worker.start();

			let actualModel: TaskRunActualModel | null = bridge.getReadyTelemetry()?.actualModel ?? null;
			const result = await worker.runPromptAndWait(request.prompt, {
				images: request.images,
				signal: request.signal,
				timeoutMs: options.timeoutMs,
			});

			actualModel = bridge.getReadyTelemetry()?.actualModel ?? actualModel;
			if (!actualModel) {
				try {
					const state = await worker.getState();
					if (state?.model) {
						actualModel = parseActualModel({
							provider: state.model.provider,
							id: state.model.id,
							thinkingLevel: state.thinkingLevel,
						});
					}
				} catch {
					// Best-effort model evidence capture.
				}
			}

			const streamedText = streamedChunks.join("");
			const finalText = result.assistantText.trim().length > 0 ? result.assistantText : streamedText;

			if (result.aborted || request.signal.aborted) {
				return {
					status: "cancelled",
					finalText,
					actualModel,
				};
			}

			return {
				status: "completed",
				finalText,
				actualModel,
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const streamedText = streamedChunks.join("");
			if (request.signal.aborted) {
				return {
					status: "cancelled",
					finalText: streamedText,
					actualModel: bridge.getReadyTelemetry()?.actualModel ?? null,
				};
			}
			return {
				status: "failed",
				finalText: streamedText,
				errorMessage: message,
				actualModel: bridge.getReadyTelemetry()?.actualModel ?? null,
			};
		} finally {
			request.signal.removeEventListener("abort", onAbort);
			offEvent();
			await worker.stop().catch(() => {});
			await bridge.close().catch(() => {});
		}
	};
}
