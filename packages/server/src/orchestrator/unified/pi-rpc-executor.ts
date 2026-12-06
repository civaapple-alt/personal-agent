/** Real PiRpcWorker executor + loopback HTTP bridge for P-1010 unified turns. */

import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import type { TaskRunActualModel } from "@pa/contracts";
import {
	type ImageContent,
	PiRpcWorker,
	type PiRpcWorkerOptions,
	type PromptRunResult,
	type RpcExtensionUIDialogRequest,
	type RpcExtensionUIResponsePayload,
	type RunPromptOptions,
	type SessionEventListener,
} from "@pa/pi-rpc";
import { resolveRepoAssetPath } from "../../build-support.ts";
import { buildAskUserQuestionCard } from "./ask-user-question-card.ts";
import type { ReadSpaceArgs, SaveSpacePageArgs, UnifiedSpaceTools } from "./space-tools.ts";
import type { DefineSubagentArgs, InvokeSubagentArgs, ReportArtifactsArgs } from "./subagent-tools.ts";
import {
	buildUnifiedPiSpawnConfig,
	type UnifiedBackgroundCommandArgs,
	type UnifiedBackgroundCommandTools,
	type UnifiedTurnExecutionRequest,
	type UnifiedTurnExecutionResult,
	type UnifiedTurnExecutor,
	type UnifiedTurnTools,
} from "./unified-runner.ts";

const ASK_USER_QUESTION_TOOL = "ask_user_question";
const SEGMENT_SEPARATOR = "\n\n";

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
	steer?(message: string, images?: ImageContent[]): Promise<unknown>;
	clearQueue?(): Promise<{ steering: string[]; followUp: string[] }>;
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
	/** Permit Pi to auto-discover user-level skills. */
	inheritLocalPiResources?: boolean;
	/** Permit Pi to discover explicitly trusted local project resources. */
	approveProjectResources?: boolean;
	projectContextFile?: string;
	prepareWebAccess?: () => Promise<{ entry: string; tools: readonly string[]; env: Record<string, string> } | null>;
	/** Optional `--skill` directories discovered by Pi natively. */
	skillDirs?: readonly string[];
	/** Optional dialog handler bridging Pi `ctx.ui` dialogs to `DialogBroker`. */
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

/** Starts a per-turn loopback HTTP bridge (`127.0.0.1:0`) for subagent delegation and Space tools. */
export async function createUnifiedBoardHttpBridge(
	subagentTools: UnifiedTurnTools,
	signal: AbortSignal,
	spaceTools?: UnifiedSpaceTools,
	backgroundCommandTools?: UnifiedBackgroundCommandTools,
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
					if (size > 262_144) throw new Error("Unified bridge payload too large");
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
				} else if (req.url === "/subagents/define") {
					result = subagentTools.defineSubagent(body as unknown as DefineSubagentArgs);
				} else if (req.url === "/subagents/invoke") {
					result = subagentTools.invokeSubagent(body as unknown as InvokeSubagentArgs);
				} else if (req.url === "/subagents/artifacts") {
					result = subagentTools.reportArtifacts(body as unknown as ReportArtifactsArgs);
				} else if (req.url === "/background-commands") {
					if (!backgroundCommandTools) {
						throw new Error("当前 Agent 未启用 background_command（需要 bash 权限）");
					}
					result = await backgroundCommandTools.execute(body as unknown as UnifiedBackgroundCommandArgs);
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

	await new Promise<void>((resolveListen, rejectListen) => {
		server.once("error", rejectListen);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", rejectListen);
			resolveListen();
		});
	});

	const addr = server.address();
	if (!addr || typeof addr === "string") {
		server.close();
		throw new Error("Failed to bind unified HTTP bridge");
	}
	const url = `http://127.0.0.1:${addr.port}`;

	return {
		url,
		token,
		getReadyTelemetry: () => readyTelemetry,
		close: async () => {
			await Promise.allSettled(Array.from(inflight));
			await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		},
	};
}

/** Lightweight repo-chat specialists report to Main and their tab is view-only, so they get no user-facing suggestions. */
export function equipsNextSteps(request: Pick<UnifiedTurnExecutionRequest, "role" | "run">): boolean {
	return request.role === "main" || request.run.projectId !== null;
}

/** Creates a `UnifiedTurnExecutor` backed by real `PiRpcWorker` subprocesses (or an injected mock workerFactory). */
export function createPiRpcUnifiedExecutor(options: CreatePiRpcUnifiedExecutorOptions): UnifiedTurnExecutor {
	const defaultExtensionPath = options.unifiedBoardExtensionPath
		? resolve(options.unifiedBoardExtensionPath)
		: resolveRepoAssetPath("pi-extensions/unified-board/index.ts");
	const defaultSpaceExtensionPath = options.spaceExtensionPath
		? resolve(options.spaceExtensionPath)
		: resolveRepoAssetPath("pa-extensions/space/pi/index.ts");
	const defaultSpecGraphExtensionPath = options.specGraphExtensionPath
		? resolve(options.specGraphExtensionPath)
		: resolveRepoAssetPath("pi-extensions/spec-graph/index.ts");
	const askUserQuestionExtensionPath = resolveRepoAssetPath("pi-extensions/ask-user-question/index.ts");
	const defaultSpecGraphSkillDir = options.specGraphSkillDir
		? resolve(options.specGraphSkillDir)
		: resolveRepoAssetPath("pi-extensions/spec-graph/skills");
	const defaultWorkflowExtensionPath =
		options.enableWorkflowRouting === false
			? undefined
			: options.workflowExtensionPath
				? resolve(options.workflowExtensionPath)
				: resolveRepoAssetPath("pa-extensions/workflow/pi/index.ts");
	const createWorker = options.workerFactory ?? ((workerOpts: PiRpcWorkerOptions) => new PiRpcWorker(workerOpts));

	return async (request: UnifiedTurnExecutionRequest): Promise<UnifiedTurnExecutionResult> => {
		const sessionFile = request.run.piSessionFile ?? resolve(options.cwd, `.pi-unified-${request.run.id}.jsonl`);
		mkdirSync(dirname(sessionFile), { recursive: true });

		const bridge = await createUnifiedBoardHttpBridge(
			request.subagentTools,
			request.signal,
			request.spaceTools,
			request.backgroundCommandTools,
		);
		const mountUnifiedBoard = request.run.projectId !== null || Boolean(request.mountDelegationTools);
		const extensionPath = mountUnifiedBoard ? defaultExtensionPath : undefined;
		const resolvedSpecGraphExtensionPath = options.hasCodeWorkspace ? defaultSpecGraphExtensionPath : undefined;
		const resolvedSpecGraphSkillDir = options.hasCodeWorkspace ? defaultSpecGraphSkillDir : undefined;

		const webAccess = await options.prepareWebAccess?.().catch(() => null);
		const spawnConfig = buildUnifiedPiSpawnConfig({
			extraToolExtensions: [
				{ path: resolveRepoAssetPath("pa-extensions/visualize/pi/index.ts"), tools: ["visualize"] },
				...(equipsNextSteps(request)
					? [{ path: resolveRepoAssetPath("pi-extensions/next-steps/index.ts"), tools: ["suggest_next_steps"] }]
					: []),
				...(webAccess ? [{ path: webAccess.entry, tools: webAccess.tools }] : []),
			],
			role: request.role,
			inheritLocalPiResources: options.inheritLocalPiResources,
			approveProjectResources: options.approveProjectResources,
			tools: request.tools,
			sessionFile,
			unifiedBoardExtensionPath: extensionPath,
			spaceExtensionPath: request.spaceTools ? defaultSpaceExtensionPath : undefined,
			canSaveSpace: request.spaceTools?.canSaveSpace,
			specGraphExtensionPath: resolvedSpecGraphExtensionPath,
			specGraphSkillDir: resolvedSpecGraphSkillDir,
			canWriteSpecs: options.canWriteSpecs,
			workflowExtensionPath: request.role === "main" ? defaultWorkflowExtensionPath : undefined,
			askUserQuestionExtensionPath:
				request.role === "main" && options.onDialog ? askUserQuestionExtensionPath : undefined,
			bridgeUrl: bridge.url,
			bridgeToken: bridge.token,
			projectId: request.run.projectId,
			instanceName: request.instanceName,
			skillDirs: options.skillDirs,
		});

		const extraArgs: string[] = [];
		for (let i = 0; i < spawnConfig.args.length; i += 1) {
			const arg = spawnConfig.args[i]!;
			if (arg === "--mode" || arg === "--session") {
				i += 1;
				continue;
			}
			extraArgs.push(arg);
		}
		if (options.projectContextFile) extraArgs.push("--append-system-prompt", options.projectContextFile);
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
			env: { ...spawnConfig.env, ...webAccess?.env },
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
		const askArgs = new Map<string, unknown>();
		let separateNextSegment = false;
		const offEvent = worker.onEvent((event) => {
			if (event.type === "tool_execution_start" && event.toolName === ASK_USER_QUESTION_TOOL) {
				askArgs.set(String(event.toolCallId), event.args);
				return;
			}
			if (event.type === "tool_execution_end" && askArgs.has(String(event.toolCallId))) {
				const toolCallId = String(event.toolCallId);
				const card = buildAskUserQuestionCard(
					toolCallId,
					askArgs.get(toolCallId),
					event.result,
					Boolean(event.isError),
				);
				askArgs.delete(toolCallId);
				if (card) request.emitToolCard?.(card);
				return;
			}
			if (
				event.type === "message_start" &&
				(event.message as { role?: unknown } | undefined)?.role === "assistant"
			) {
				separateNextSegment = streamedChunks.length > 0;
				return;
			}
			if (event.type !== "message_update") return;
			const deltaEvent = event.assistantMessageEvent as { type?: unknown; delta?: unknown } | undefined;
			if (deltaEvent?.type === "text_delta" && typeof deltaEvent.delta === "string" && deltaEvent.delta.length > 0) {
				if (separateNextSegment) {
					separateNextSegment = false;
					streamedChunks.push(SEGMENT_SEPARATOR);
					request.emitTextDelta(SEGMENT_SEPARATOR);
				}
				streamedChunks.push(deltaEvent.delta);
				request.emitTextDelta(deltaEvent.delta);
			}
		});

		const onAbort = () => {
			void worker.abort().catch(() => {});
		};
		request.signal.addEventListener("abort", onAbort, { once: true });

		let settled = false;
		let unregisterSteer: (() => void) | undefined;

		try {
			await worker.start();

			unregisterSteer = request.registerSteerHandle?.({
				runId: request.run.id,
				chatId: request.run.chatId,
				instanceName: request.instanceName,
				async steer(message: string, images?: ImageContent[]): Promise<boolean> {
					if (settled || !worker.steer) return false;
					try {
						await worker.steer(message, images);
						return !settled;
					} catch {
						return false;
					}
				},
			});

			let actualModel: TaskRunActualModel | null = bridge.getReadyTelemetry()?.actualModel ?? null;
			const result = await worker.runPromptAndWait(request.prompt, {
				images: request.images,
				signal: request.signal,
				timeoutMs: options.timeoutMs,
			});

			settled = true;
			unregisterSteer?.();
			unregisterSteer = undefined;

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

			for (const item of result.toolExecutions) {
				if (item.toolName === "web_search") {
					const resultObject =
						item.result && typeof item.result === "object" ? (item.result as Record<string, unknown>) : {};
					const structured =
						resultObject.structuredContent && typeof resultObject.structuredContent === "object"
							? (resultObject.structuredContent as Record<string, unknown>)
							: {};
					const queries = Array.isArray(structured.queries) ? structured.queries : [];
					const links: Array<{ title: string; url: string }> = [];
					for (const query of queries) {
						if (!query || typeof query !== "object" || !Array.isArray(query.results)) continue;
						for (const hit of query.results) {
							if (!hit || typeof hit.title !== "string" || typeof hit.url !== "string") continue;
							try {
								const url = new URL(hit.url);
								if (!["http:", "https:"].includes(url.protocol)) continue;
								url.username = "";
								url.password = "";
								for (const key of [...url.searchParams.keys()]) {
									if (/^(?:key|api[_-]?key|token|access[_-]?token|auth|authorization|secret)$/i.test(key))
										url.searchParams.delete(key);
								}
								url.hash = "";
								links.push({ title: hit.title.slice(0, 200), url: url.toString() });
							} catch {
								/* Ignore invalid URLs. */
							}
						}
					}
					request.emitToolCard?.({
						toolCallId: item.toolCallId,
						toolName: "web_search",
						args: { failed: item.isError, links: links.slice(0, 20) },
					});
					continue;
				}
				if (item.isError || (item.toolName !== "visualize" && item.toolName !== "suggest_next_steps")) continue;
				if (!item.args || typeof item.args !== "object" || Array.isArray(item.args)) continue;
				request.emitToolCard?.({
					toolCallId: item.toolCallId,
					toolName: item.toolName,
					args: item.args as Record<string, unknown>,
				});
			}
			const streamedText = streamedChunks.join("");
			const finalText = streamedText.trim().length > 0 ? streamedText : result.assistantText;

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
				summaryText: result.assistantText.trim().length > 0 ? result.assistantText : finalText,
				actualModel,
			};
		} catch (error) {
			settled = true;
			unregisterSteer?.();
			unregisterSteer = undefined;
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
			settled = true;
			unregisterSteer?.();
			request.signal.removeEventListener("abort", onAbort);
			offEvent();
			// P-1010: new protocol never enqueues system messages into Pi followUp, so clearing steering queue on settle is safe.
			await worker.clearQueue?.().catch(() => {});
			await worker.stop().catch(() => {});
			await bridge.close().catch(() => {});
		}
	};
}
