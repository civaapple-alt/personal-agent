/** Live unified chat & project runtime service (P-1010 S2: SQLite pub-sub, pure-async subagents, and zero-mode-switch steer). */

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { type BackgroundCommandDto, canProjectMemberExecute, type TaskRunToolCard } from "@pa/contracts";
import type { SseEventName, SseEventPayloadMap } from "@pa/contracts/sse-events";
import type { ImageContent, RpcExtensionUIDialogRequest, RpcExtensionUIResponsePayload } from "@pa/pi-rpc";
import { resolveRepoAssetPath } from "../../build-support.ts";
import { resolveEnvFilePath } from "../../extensions/env-credentials.ts";
import { prepareWebAccessForWorker } from "../../extensions/web-access/runtime.ts";
import { resolveTrustedProjectResources } from "../../rpc/pi-resources.ts";
import { type PersonalAgentStore, UnifiedRepoError } from "../../storage/repositories.ts";
import { type BackgroundCommandOutputResult, BackgroundCommandService } from "./background-command-service.ts";
import { createPiRpcUnifiedExecutor, type UnifiedRpcWorkerLike } from "./pi-rpc-executor.ts";
import { agentBusAddress } from "./project-event-bus.ts";
import {
	type UnifiedBoardMemberRecord,
	type UnifiedBoardPostRecord,
	UnifiedRunStore,
	type UnifiedTaskRunRecord,
} from "./run-state.ts";
import { formatSettledSpecialistsPrompt, promoteAdoptedSpaceDocs, type SettledSpecialistRun } from "./space-handoff.ts";
import { createUnifiedSpaceTools, resolveUnifiedSpaceId, type UnifiedSpaceTools } from "./space-tools.ts";
import { SubagentToolHandler } from "./subagent-tools.ts";
import {
	type ActiveWorkerSteerHandle,
	buildUnifiedSystemPrompt,
	MAIN_AGGREGATION_TITLE,
	type RunUnifiedTurnResult,
	runDirectSubagentTurn,
	runUnifiedTurn,
	type UnifiedBackgroundCommandTools,
	type UnifiedTurnExecutor,
} from "./unified-runner.ts";
import { WorkspaceWriteQueue } from "./workspace-write-queue.ts";

export type UnifiedSseBroadcastFn = <K extends SseEventName>(eventName: K, payload: SseEventPayloadMap[K]) => void;

export interface UnifiedDialogBrokerLike {
	requestApproval(ctx: {
		matterId: string;
		member: { id: string; displayName: string };
		request: RpcExtensionUIDialogRequest;
	}): Promise<RpcExtensionUIResponsePayload>;
	cancelForMatter(matterId: string): number;
}

export interface UnifiedChatRuntimeOptions {
	store: PersonalAgentStore;
	broadcast: UnifiedSseBroadcastFn;
	dialogBroker?: UnifiedDialogBrokerLike;
	defaultCwd?: string;
	sessionsDir?: string;
	inheritLocalPiResources?: () => boolean;
	/** Optional injectable executor factory for offline integration tests. */
	executorFactory?: (ctx: { cwd: string; chatId: string; projectId: string | null }) => UnifiedTurnExecutor;
	/** Optional injectable worker factory passed to `createPiRpcUnifiedExecutor`. */
	workerFactory?: (options: import("@pa/pi-rpc").PiRpcWorkerOptions) => UnifiedRpcWorkerLike;
}

export interface UnifiedFileAttachmentInput {
	kind: "file" | "pasted_text";
	name: string;
	content: string;
}

export interface StartUnifiedChatTurnInput {
	chatId: string;
	userId: string;
	orgId?: string | null;
	prompt: string;
	images?: ImageContent[];
	files?: UnifiedFileAttachmentInput[];
	workspaceId?: string | null;
	confirmFallbackToMain?: boolean;
}

export interface StartUnifiedChatTurnResult {
	chatId: string;
	projectId: string | null;
	accepted: true;
	delivery: "started" | "steered" | "direct" | "fallback_direct";
	notice?: string;
}

function composePromptWithFiles(prompt: string, files?: UnifiedFileAttachmentInput[]): string {
	const trimmed = prompt.trim();
	if (!files || files.length === 0) return trimmed;
	const blocks = files.map((file) => {
		const tag = file.kind === "pasted_text" ? "pasted_text" : "attached_file";
		return `<${tag} name="${file.name}">\n${file.content}\n</${tag}>`;
	});
	return [trimmed || "请结合以下附件内容回复。", ...blocks].join("\n\n");
}

interface ActiveUnifiedRun {
	controller: AbortController;
	promise: Promise<void>;
}

const DEFAULT_MAIN_TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"];
/** Same cap as Project Main rounds (user turn + specialist aggregation rounds). */
const MAX_PERSONAL_MAIN_ROUNDS = 8;

/** Orchestrates live unified chats (personal single-repo and multi-agent Projects) with SSE broadcast and subagent steer. */
export class UnifiedChatRuntime {
	private readonly store: PersonalAgentStore;
	private readonly runStore: UnifiedRunStore;
	private readonly broadcast: UnifiedSseBroadcastFn;
	private readonly dialogBroker?: UnifiedDialogBrokerLike;
	private readonly writeQueue = new WorkspaceWriteQueue();
	private readonly backgroundCommands: BackgroundCommandService;
	private readonly activeRuns = new Map<string, ActiveUnifiedRun>();
	private readonly activeSteerHandles = new Map<string, ActiveWorkerSteerHandle>();
	private readonly defaultCwd: string;
	private readonly sessionsDir: string;
	private readonly inheritLocalPiResources: () => boolean;
	private readonly executorFactory?: UnifiedChatRuntimeOptions["executorFactory"];
	private readonly workerFactory?: UnifiedChatRuntimeOptions["workerFactory"];

	constructor(options: UnifiedChatRuntimeOptions) {
		this.store = options.store;
		this.runStore = new UnifiedRunStore(options.store.getDatabase());
		this.runStore.recoverInterruptedRunsOnRestart();
		this.broadcast = options.broadcast;
		this.dialogBroker = options.dialogBroker;
		this.defaultCwd = options.defaultCwd ?? process.cwd();
		this.sessionsDir = options.sessionsDir ?? resolve(this.defaultCwd, ".unified-sessions");
		this.inheritLocalPiResources = options.inheritLocalPiResources ?? (() => false);
		this.executorFactory = options.executorFactory;
		this.workerFactory = options.workerFactory;
		this.backgroundCommands = new BackgroundCommandService({
			onSettled: (cmd, outputTail) => {
				if (cmd.projectId) {
					try {
						this.runStore.events.publish({
							projectId: cmd.projectId,
							eventType: "command.settled",
							producer: "background_command",
							consumer: "main",
							runId: null,
							payload: {
								commandId: cmd.id,
								ownerInstanceName: cmd.ownerInstanceName,
								command: cmd.command,
								status: cmd.status,
								exitCode: cmd.exitCode,
								signal: cmd.signal,
								outputTruncated: cmd.outputTruncated,
								outputTail,
							},
						});
					} catch {
						// Best-effort event publication.
					}
					this.broadcast("unified_board_updated", {
						projectId: cmd.projectId,
						chatId: cmd.chatId,
						action: "post_created",
						memberName: cmd.ownerInstanceName,
						postNo: 0,
					});
				}
			},
		});
	}

	/** Exposes the session-scoped background command service (P-1010 S4). */
	getBackgroundCommands(): BackgroundCommandService {
		return this.backgroundCommands;
	}

	isRunning(chatId: string): boolean {
		return this.activeRuns.has(chatId) || this.activeSteerHandles.has(chatId);
	}

	/** Exposes the underlying run store for inspection / testing. */
	getRunStore(): UnifiedRunStore {
		return this.runStore;
	}

	private registerSteerHandle = (handle: ActiveWorkerSteerHandle): (() => void) => {
		this.activeSteerHandles.set(handle.chatId, handle);
		return () => {
			if (this.activeSteerHandles.get(handle.chatId) === handle) {
				this.activeSteerHandles.delete(handle.chatId);
			}
		};
	};

	/**
	 * Starts a unified turn or routes a subagent tab message without UI mode switching:
	 * - Running subagent: publishes `task.steered` and delivers best-effort `steer()`; if the turn settles mid-race,
	 *   automatically falls back to a standalone `user_direct_subagent` turn with an explicit notice.
	 * - Idle subagent: starts a standalone `user_direct_subagent` turn (never wakes Main).
	 * - Main / Personal chat: starts a Main unified turn or personal direct turn.
	 */
	async startTurn(input: StartUnifiedChatTurnInput): Promise<StartUnifiedChatTurnResult> {
		const hasImages = Boolean(input.images && input.images.length > 0);
		const hasFiles = Boolean(input.files && input.files.length > 0);
		const rawPrompt = input.prompt.trim();
		if (!rawPrompt && !hasImages && !hasFiles) {
			throw new UnifiedRepoError(400, "消息内容或附件不能为空");
		}
		const prompt = composePromptWithFiles(rawPrompt || (hasImages ? "请结合图片附件内容回复。" : ""), input.files);
		const chat = this.store.unified.getChat(input.chatId);
		if (!chat) {
			throw new UnifiedRepoError(404, `未找到对话：${input.chatId}`);
		}
		if (chat.projectId) {
			const role = this.store.unified.getProjectMemberRole(chat.projectId, input.userId);
			if (!role || !canProjectMemberExecute(role)) {
				throw new UnifiedRepoError(403, "当前用户无权在该 Project 中执行任务");
			}
		} else if (chat.ownerUserId !== input.userId) {
			throw new UnifiedRepoError(403, "无权访问其他用户的个人对话");
		}

		// Zero-mode-switch subagent tab routing: running -> steer (with race fallback), idle -> user_direct_subagent.
		let fellBackFromSteer = false;
		if (chat.chatRole === "subagent" && chat.projectId && chat.instanceName) {
			const activeSteer = this.activeSteerHandles.get(chat.id);
			if (activeSteer) {
				this.runStore.events.publish({
					projectId: chat.projectId,
					eventType: "task.steered",
					producer: "user",
					consumer: agentBusAddress(chat.instanceName),
					runId: activeSteer.runId,
					payload: { message: prompt },
				});
				const delivered = await activeSteer.steer(prompt, input.images);
				if (delivered) {
					return {
						chatId: chat.id,
						projectId: chat.projectId,
						accepted: true,
						delivery: "steered",
						notice: "已投递纠偏",
					};
				}
				fellBackFromSteer = true;
			}
		}

		if (this.activeRuns.has(chat.id)) {
			throw new UnifiedRepoError(409, "当前对话正在运行中，请等待完成或先中止");
		}

		const workspaceId = input.workspaceId ?? chat.workspaceId;
		const workspace = workspaceId ? this.store.getWorkspace(workspaceId) : null;
		const hasCodeWorkspace = Boolean(workspace?.repoPath);
		const cwd = workspace?.repoPath ? resolve(workspace.repoPath) : this.defaultCwd;
		const inheritLocal = this.inheritLocalPiResources();
		const resources = resolveTrustedProjectResources(workspace);
		const trustedWorkspace = resources.trusted;
		mkdirSync(this.sessionsDir, { recursive: true });

		const spaceToolsFactory = (ctx: {
			role: "main" | "subagent";
			instanceName: string;
			tools: readonly string[];
			activeRunId?: string | null;
		}): UnifiedSpaceTools | undefined => {
			const isMain = ctx.role === "main";
			const resolvedSpaceId = resolveUnifiedSpaceId(this.store, {
				projectId: chat.projectId,
				workspaceId,
				userId: input.userId,
				isSubagent: !isMain,
			});
			if (!resolvedSpaceId) return undefined;
			const allowedOwnerDir = isMain ? "main" : `agents/${ctx.instanceName}`;
			return createUnifiedSpaceTools({
				store: this.store,
				spaceId: resolvedSpaceId,
				cwd,
				orgId: input.orgId ?? workspace?.orgId ?? null,
				workspaceId,
				actorId: ctx.instanceName,
				actorName: isMain ? "Main Agent" : `@${ctx.instanceName}`,
				allowedOwnerDir,
				canSaveSpace: true,
				onSpacePageUpdated: (payload) => {
					if (ctx.activeRunId) {
						const docMeta = this.store.spaces.getDocumentMeta(payload.documentId);
						if (docMeta) {
							try {
								this.runStore.appendTaskRunArtifacts(ctx.activeRunId, [
									{
										kind: "space_doc",
										label: docMeta.title,
										path: docMeta.filePath,
										docId: docMeta.id,
									},
								]);
							} catch {
								// Best-effort artifact linkage.
							}
						}
					}
					this.broadcast("space_page_updated", {
						spaceId: payload.spaceId,
						documentId: payload.documentId,
					});
				},
			});
		};

		const controller = new AbortController();
		const baseExecutor =
			this.executorFactory?.({ cwd, chatId: chat.id, projectId: chat.projectId }) ??
			createPiRpcUnifiedExecutor({
				cwd,
				hasCodeWorkspace,
				prepareWebAccess: () =>
					prepareWebAccessForWorker({ store: this.store, envFilePath: resolveEnvFilePath(this.defaultCwd) }),
				inheritLocalPiResources: inheritLocal,
				approveProjectResources: trustedWorkspace && inheritLocal,
				projectContextFile: !inheritLocal ? resources.contextFile : undefined,
				workerFactory: this.workerFactory,
				skillDirs: [
					resolveRepoAssetPath("pa-extensions/workflow/skills"),
					resolveRepoAssetPath("pa-extensions/self-inspect/skills"),
					resolveRepoAssetPath("pi-extensions/skills"),
					...(!inheritLocal ? resources.skillDirs : []),
				],
				onDialog: this.dialogBroker
					? (dialogCtx) =>
							this.dialogBroker!.requestApproval({
								matterId: dialogCtx.chatId,
								member: {
									id: dialogCtx.instanceName,
									displayName: dialogCtx.instanceName === "main" ? "Main Agent" : `@${dialogCtx.instanceName}`,
								},
								request: dialogCtx.request,
							})
					: undefined,
			});

		const broadcastingExecutor: UnifiedTurnExecutor = async (req) => {
			this.broadcast("unified_chat_started", {
				chatId: req.run.chatId,
				projectId: req.run.projectId,
				runId: req.run.id,
				instanceName: req.instanceName,
				role: req.role,
				title: req.run.title,
				triggerSource: req.run.triggerSource,
			});
			const bgTools: UnifiedBackgroundCommandTools | undefined = req.tools.includes("bash")
				? {
						execute: async (args) => {
							if (args.action === "start") {
								const started = this.backgroundCommands.start({
									projectId: req.run.projectId,
									chatId: req.run.chatId,
									ownerInstanceName: req.instanceName,
									command: args.command ?? "",
									cwd,
								});
								if (req.run.projectId) {
									this.broadcast("unified_board_updated", {
										projectId: req.run.projectId,
										chatId: req.run.chatId,
										action: "post_created",
										memberName: req.instanceName,
										postNo: 0,
									});
								}
								return { command: started };
							}
							if (args.action === "list") {
								return {
									commands: this.backgroundCommands.list(
										req.run.projectId ? { projectId: req.run.projectId } : { chatId: req.run.chatId },
									),
								};
							}
							if (args.action === "output") {
								if (!args.id) throw new Error("background_command output 需要提供 id");
								return this.backgroundCommands.output(args.id, { tailBytes: args.tailBytes });
							}
							if (args.action === "stop") {
								if (!args.id) throw new Error("background_command stop 需要提供 id");
								const stopped = await this.backgroundCommands.stop(args.id);
								if (req.run.projectId) {
									this.broadcast("unified_board_updated", {
										projectId: req.run.projectId,
										chatId: req.run.chatId,
										action: "post_created",
										memberName: req.instanceName,
										postNo: 0,
									});
								}
								return { command: stopped };
							}
							throw new Error(`未知 background_command action: ${String(args.action)}`);
						},
					}
				: undefined;

			const wrappedReq = {
				...req,
				backgroundCommandTools: req.backgroundCommandTools ?? bgTools,
				emitTextDelta: (delta: string) => {
					req.emitTextDelta(delta);
					this.broadcast("unified_chat_delta", {
						chatId: req.run.chatId,
						projectId: req.run.projectId,
						runId: req.run.id,
						instanceName: req.instanceName,
						delta,
					});
				},
				emitToolCard: (card: TaskRunToolCard) => {
					req.emitToolCard?.(card);
					const stored = this.runStore
						.getTaskRun(req.run.id)
						?.toolCards?.find((item) => item.toolCallId === card.toolCallId);
					if (!stored) return;
					this.broadcast("unified_chat_tool_card", {
						chatId: req.run.chatId,
						projectId: req.run.projectId,
						runId: req.run.id,
						instanceName: req.instanceName,
						card: stored,
					});
				},
				subagentTools: {
					...req.subagentTools,
					invokeSubagent: (args: Parameters<typeof req.subagentTools.invokeSubagent>[0]) => {
						const res = req.subagentTools.invokeSubagent(args);
						if (req.run.projectId) {
							this.broadcast("unified_board_updated", {
								projectId: req.run.projectId,
								chatId: req.run.chatId,
								action: "member_added",
								memberName: res.instanceName,
								postNo: 0,
							});
						}
						return res;
					},
				},
			};
			return await baseExecutor(wrappedReq);
		};

		const isDirectSubagent = chat.chatRole === "subagent" && Boolean(chat.projectId) && Boolean(chat.instanceName);

		const promise = (async () => {
			try {
				if (isDirectSubagent && chat.projectId && chat.instanceName) {
					const settledRun = await runDirectSubagentTurn({
						store: this.runStore,
						projectId: chat.projectId,
						chatId: chat.id,
						instanceName: chat.instanceName,
						initiatorUserId: input.userId,
						orgId: input.orgId ?? null,
						userPrompt: prompt,
						images: input.images,
						spaceToolsFactory,
						workspacePaths: workspace?.repoPath ? [workspace.repoPath] : [],
						writeQueue: this.writeQueue,
						signal: controller.signal,
						executor: broadcastingExecutor,
						registerSteerHandle: this.registerSteerHandle,
					});
					this.broadcast("unified_chat_settled", {
						chatId: chat.id,
						projectId: chat.projectId,
						finalReply: settledRun.outputText,
						cancelled: settledRun.status === "cancelled",
						circuitBroken: false,
						usedBoardCollaboration: false,
						...(settledRun.status === "failed" ? { errorMessage: settledRun.errorMessage } : {}),
					});
				} else if (chat.projectId) {
					const result: RunUnifiedTurnResult = await runUnifiedTurn({
						store: this.runStore,
						projectId: chat.projectId,
						chatId: chat.id,
						initiatorUserId: input.userId,
						orgId: input.orgId ?? null,
						userPrompt: prompt,
						images: input.images,
						spaceToolsFactory,
						mainSessionFile: resolve(this.sessionsDir, `project-${chat.projectId}-main.jsonl`),
						mainRequestedModel: chat.modelSelection,
						allowReviewerProfiles: true,
						allowWriteProfiles: true,
						confirmFallbackToMain: input.confirmFallbackToMain,
						workspaceDir: workspace?.repoPath ?? undefined,
						writeQueue: this.writeQueue,
						signal: controller.signal,
						executor: broadcastingExecutor,
						registerSteerHandle: this.registerSteerHandle,
					});
					this.broadcast("unified_chat_settled", {
						chatId: chat.id,
						projectId: chat.projectId,
						finalReply: result.finalReply,
						cancelled: result.cancelled,
						circuitBroken: result.circuitBroken,
						usedBoardCollaboration: result.usedSubagents,
					});
				} else {
					await this.runPersonalDirectTurn({
						chatId: chat.id,
						userId: input.userId,
						prompt,
						images: input.images,
						spaceTools: spaceToolsFactory({ role: "main", instanceName: "main", tools: DEFAULT_MAIN_TOOLS }),
						sessionFile: resolve(this.sessionsDir, `chat-${chat.id}-main.jsonl`),
						signal: controller.signal,
						executor: broadcastingExecutor,
					});
				}
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				this.broadcast("unified_chat_settled", {
					chatId: chat.id,
					projectId: chat.projectId,
					finalReply: "",
					cancelled: controller.signal.aborted,
					circuitBroken: false,
					usedBoardCollaboration: false,
					errorMessage: message,
				});
			} finally {
				this.activeRuns.delete(chat.id);
			}
		})();

		this.activeRuns.set(chat.id, { controller, promise });
		if (fellBackFromSteer) {
			return {
				chatId: chat.id,
				projectId: chat.projectId,
				accepted: true,
				delivery: "fallback_direct",
				notice: "原回合已结算，已作为新追问发出",
			};
		}
		return {
			chatId: chat.id,
			projectId: chat.projectId,
			accepted: true,
			delivery: isDirectSubagent ? "direct" : "started",
		};
	}

	private async runPersonalDirectTurn(input: {
		chatId: string;
		userId: string;
		prompt: string;
		images?: ImageContent[];
		spaceTools?: UnifiedSpaceTools;
		sessionFile: string;
		signal: AbortSignal;
		executor: UnifiedTurnExecutor;
	}): Promise<void> {
		const chat = this.store.unified.getChat(input.chatId);
		const profiles = this.runStore.listAgentProfiles().filter((p) => p.enabled);
		const systemPrompt = buildUnifiedSystemPrompt({ role: "main", profiles });
		let usedLightweightDelegation = false;
		let roundSpecialists: Promise<SettledSpecialistRun | null>[] = [];

		const toolHandler = new SubagentToolHandler(
			this.runStore,
			{
				onEphemeralSpecialistDispatched: (info) => {
					usedLightweightDelegation = true;
					const turn = this.runEphemeralSpecialistTurn({
						chatId: input.chatId,
						userId: input.userId,
						runId: info.run.id,
						task: info.task,
						profileName: info.profileName,
						executor: input.executor,
						parentSignal: input.signal,
					});
					roundSpecialists.push(turn.catch(() => null));
					return "running";
				},
				onArtifactsReported: (runId, artifacts) => {
					this.broadcast("unified_chat_started", {
						chatId: input.chatId,
						projectId: null,
						runId,
						instanceName: this.runStore.getTaskRun(runId)?.instanceName ?? "main",
						role: "subagent",
					});
					void artifacts;
				},
			},
			{
				allowReviewerProfiles: true,
				allowWriteProfiles: true,
				resolveSessionFile: (_projectId, instanceName) =>
					resolve(this.sessionsDir, `chat-${input.chatId}-${instanceName}.jsonl`),
			},
		);

		// Like Project mode, the chat turn stays active while this round's specialists run, then Main is woken once.
		let prompt = input.prompt;
		let handedOff: SettledSpecialistRun[] = [];
		let updated: UnifiedTaskRunRecord | null = null;
		let finalStatus: "completed" | "failed" | "cancelled" = "completed";
		for (let round = 0; round < MAX_PERSONAL_MAIN_ROUNDS; round += 1) {
			const run = this.runStore.createTaskRun({
				chatId: input.chatId,
				projectId: null,
				parentRunId: null,
				instanceName: "main",
				profileId: null,
				tools: DEFAULT_MAIN_TOOLS,
				initiatorUserId: input.userId,
				title: round === 0 ? input.prompt.trim().slice(0, 80) : MAIN_AGGREGATION_TITLE,
				triggerSource: "user_main",
				requestedModel: chat?.modelSelection ?? null,
				piSessionFile: input.sessionFile,
			});
			this.runStore.transitionTaskRunStatus(run.id, "running");
			const callerCtx = {
				projectId: null as string | null,
				chatId: input.chatId,
				authorName: "main",
				initiatorUserId: input.userId,
				activeRunId: run.id,
			};

			const outcome = await input.executor({
				run: this.runStore.getTaskRun(run.id) ?? run,
				role: "main",
				instanceName: "main",
				tools: DEFAULT_MAIN_TOOLS,
				systemPrompt,
				prompt,
				images: round === 0 ? input.images : undefined,
				signal: input.signal,
				mountDelegationTools: true,
				emitTextDelta: (delta) => this.runStore.appendTaskRunOutputText(run.id, delta),
				emitToolCard: (card) => this.runStore.appendToolCard(run.id, card),
				subagentTools: {
					defineSubagent: (args) => toolHandler.defineSubagent(callerCtx, args),
					invokeSubagent: (args) => toolHandler.invokeSubagent(callerCtx, args),
					reportArtifacts: (args) => toolHandler.reportArtifacts(callerCtx, args),
				},
				spaceTools: input.spaceTools,
				markWaitingHuman: () => {
					this.runStore.transitionTaskRunStatus(run.id, "waiting_human");
				},
			});

			const latestText = this.runStore.getTaskRun(run.id)?.outputText ?? "";
			const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;
			finalStatus =
				input.signal.aborted || outcome.status === "cancelled"
					? "cancelled"
					: outcome.status === "failed"
						? "failed"
						: "completed";
			updated = this.runStore.transitionTaskRunStatus(run.id, finalStatus, {
				outputText: finalOutput,
				errorMessage: outcome.errorMessage ?? null,
				actualModel: outcome.actualModel,
			});
			if (finalStatus === "completed" && handedOff.length > 0) {
				promoteAdoptedSpaceDocs(
					this.runStore,
					run.id,
					handedOff.flatMap((s) => s.run.artifacts ?? []),
				);
				updated = this.runStore.getTaskRun(run.id) ?? updated;
			}

			const dispatched = roundSpecialists;
			roundSpecialists = [];
			if (finalStatus !== "completed" || dispatched.length === 0) break;
			handedOff = (await Promise.all(dispatched)).filter((s): s is SettledSpecialistRun => s !== null);
			if (input.signal.aborted || handedOff.length === 0) break;
			prompt = formatSettledSpecialistsPrompt(handedOff);
		}
		this.broadcast("unified_chat_settled", {
			chatId: input.chatId,
			projectId: null,
			finalReply: updated?.outputText ?? "",
			cancelled: finalStatus === "cancelled",
			circuitBroken: false,
			usedBoardCollaboration: usedLightweightDelegation,
			...(finalStatus === "failed" ? { errorMessage: updated?.errorMessage ?? null } : {}),
		});
	}

	/** Lightweight specialist turn on a personal/repo chat (no steer / no follow-up); resolves with the settled run for Main's handoff. */
	private async runEphemeralSpecialistTurn(input: {
		chatId: string;
		userId: string;
		runId: string;
		task: string;
		profileName: string;
		executor: UnifiedTurnExecutor;
		parentSignal: AbortSignal;
	}): Promise<SettledSpecialistRun | null> {
		const run = this.runStore.getTaskRun(input.runId);
		if (!run) return null;
		let summaryText: string | undefined;
		const chat = this.store.unified.getChat(input.chatId);
		const workspaceId = chat?.workspaceId ?? null;
		const workspace = workspaceId ? this.store.getWorkspace(workspaceId) : null;
		const cwd = workspace?.repoPath ? resolve(workspace.repoPath) : this.defaultCwd;

		const controller = new AbortController();
		const onParentAbort = () => controller.abort(input.parentSignal.reason);
		if (input.parentSignal.aborted) controller.abort(input.parentSignal.reason);
		else input.parentSignal.addEventListener("abort", onParentAbort, { once: true });

		this.runStore.transitionTaskRunStatus(run.id, "running", {
			piSessionFile:
				run.piSessionFile ?? resolve(this.sessionsDir, `chat-${input.chatId}-${run.instanceName}.jsonl`),
		});

		const profile = this.runStore.getAgentProfileByName(input.profileName);
		const systemPrompt = buildUnifiedSystemPrompt({
			role: "subagent",
			subagentProfile: profile ?? undefined,
		});
		const spaceId = resolveUnifiedSpaceId(this.store, {
			projectId: null,
			workspaceId,
			userId: input.userId,
			isSubagent: true,
		});
		const spaceTools = spaceId
			? createUnifiedSpaceTools({
					store: this.store,
					spaceId,
					cwd,
					orgId: workspace?.orgId ?? null,
					workspaceId,
					actorId: run.instanceName,
					actorName: `@${run.instanceName}`,
					allowedOwnerDir: `agents/${run.instanceName}`,
					canSaveSpace: true,
					onSpacePageUpdated: (payload) => {
						const docMeta = this.store.spaces.getDocumentMeta(payload.documentId);
						if (docMeta) {
							try {
								this.runStore.appendTaskRunArtifacts(run.id, [
									{
										kind: "space_doc",
										label: docMeta.title,
										path: docMeta.filePath,
										docId: docMeta.id,
									},
								]);
							} catch {
								// best-effort
							}
						}
						this.broadcast("space_page_updated", {
							spaceId: payload.spaceId,
							documentId: payload.documentId,
						});
					},
				})
			: undefined;

		const toolHandler = new SubagentToolHandler(this.runStore);
		try {
			const outcome = await input.executor({
				run: this.runStore.getTaskRun(run.id) ?? run,
				role: "subagent",
				instanceName: run.instanceName,
				tools: run.tools,
				systemPrompt,
				prompt: input.task,
				signal: controller.signal,
				mountDelegationTools: true,
				emitTextDelta: (delta) => this.runStore.appendTaskRunOutputText(run.id, delta),
				emitToolCard: (card) => this.runStore.appendToolCard(run.id, card),
				subagentTools: {
					defineSubagent: () => {
						throw new Error("轻量子代理不可再派工");
					},
					invokeSubagent: () => {
						throw new Error("轻量子代理不可再派工");
					},
					reportArtifacts: (args) =>
						toolHandler.reportArtifacts(
							{
								projectId: null,
								chatId: input.chatId,
								authorName: run.instanceName,
								initiatorUserId: input.userId,
								activeRunId: run.id,
							},
							args,
						),
				},
				spaceTools,
				markWaitingHuman: () => {
					this.runStore.transitionTaskRunStatus(run.id, "waiting_human");
				},
			});
			const latestText = this.runStore.getTaskRun(run.id)?.outputText ?? "";
			const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;
			const finalStatus =
				controller.signal.aborted || outcome.status === "cancelled"
					? "cancelled"
					: outcome.status === "failed"
						? "failed"
						: "completed";
			this.runStore.transitionTaskRunStatus(run.id, finalStatus, {
				outputText: finalOutput,
				errorMessage: outcome.errorMessage ?? null,
				actualModel: outcome.actualModel,
			});
			summaryText = outcome.summaryText;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.runStore.transitionTaskRunStatus(run.id, controller.signal.aborted ? "cancelled" : "failed", {
				errorMessage: message,
			});
		} finally {
			input.parentSignal.removeEventListener("abort", onParentAbort);
			this.broadcast("unified_chat_settled", {
				chatId: input.chatId,
				projectId: null,
				finalReply: "",
				cancelled: controller.signal.aborted,
				circuitBroken: false,
				usedBoardCollaboration: true,
			});
		}
		const settled = this.runStore.getTaskRun(run.id);
		return settled ? { run: settled, summaryText } : null;
	}

	abortTurn(chatId: string): boolean {
		this.dialogBroker?.cancelForMatter(chatId);
		const chat = this.store.unified.getChat(chatId);
		if (chat?.projectId && chat.chatRole === "main") {
			this.runStore.events.suppressPendingWakeups(chat.projectId, "main");
		}
		const active = this.activeRuns.get(chatId);
		if (!active) return false;
		active.controller.abort(new Error("User aborted unified turn"));
		return true;
	}

	async waitForIdle(chatId: string): Promise<void> {
		const active = this.activeRuns.get(chatId);
		if (active) await active.promise;
	}

	getProjectBoard(projectId: string): {
		boardMembers: UnifiedBoardMemberRecord[];
		posts: UnifiedBoardPostRecord[];
	} {
		return {
			boardMembers: this.runStore.listBoardMembers(projectId),
			posts: this.runStore.listBoardPosts(projectId),
		};
	}

	listProjectRuns(projectId: string): UnifiedTaskRunRecord[] {
		return this.runStore.listTaskRuns(projectId);
	}

	listChatRuns(chatId: string): UnifiedTaskRunRecord[] {
		return this.runStore.listTaskRunsByChat(chatId);
	}

	listProjectBackgroundCommands(projectId: string): BackgroundCommandDto[] {
		return this.backgroundCommands.list({ projectId });
	}

	getProjectBackgroundCommandOutput(
		projectId: string,
		cmdId: string,
		tailBytes?: number,
	): BackgroundCommandOutputResult {
		const cmd = this.backgroundCommands.get(cmdId);
		if (!cmd || cmd.projectId !== projectId) {
			throw new UnifiedRepoError(404, `未找到该项目下的后台命令：${cmdId}`);
		}
		return this.backgroundCommands.output(cmdId, { tailBytes });
	}

	async stopProjectBackgroundCommand(projectId: string, cmdId: string): Promise<BackgroundCommandDto> {
		const cmd = this.backgroundCommands.get(cmdId);
		if (!cmd || cmd.projectId !== projectId) {
			throw new UnifiedRepoError(404, `未找到该项目下的后台命令：${cmdId}`);
		}
		const stopped = await this.backgroundCommands.stop(cmdId);
		this.broadcast("unified_board_updated", {
			projectId,
			chatId: cmd.chatId,
			action: "post_created",
			memberName: cmd.ownerInstanceName,
			postNo: 0,
		});
		return stopped;
	}

	/** Explicit user-initiated resume with briefing for an `interrupted` TaskRun (P-1010 S4). */
	async resumeInterruptedRun(input: {
		projectId: string;
		runId: string;
		userId: string;
		orgId?: string | null;
		note?: string;
	}): Promise<StartUnifiedChatTurnResult & { resumedFromRunId: string }> {
		const role = this.store.unified.getProjectMemberRole(input.projectId, input.userId);
		if (!role || !canProjectMemberExecute(role)) {
			throw new UnifiedRepoError(403, "当前用户无权续接该 Project 中的任务");
		}
		const run = this.runStore.getTaskRun(input.runId);
		if (!run || run.projectId !== input.projectId) {
			throw new UnifiedRepoError(404, `未找到 TaskRun：${input.runId}`);
		}
		if (run.status !== "interrupted") {
			throw new UnifiedRepoError(409, `仅支持续接 interrupted 状态的 TaskRun（当前为 ${run.status}）`);
		}

		const partialSnippet = run.outputText.trim().slice(-1200);
		const lines = [
			`[显式续接简报 · 原任务 ${run.id}]`,
			`原目标：${run.title || (run.instanceName === "main" ? "Main 对话回合" : `@${run.instanceName} 任务`)}`,
			`原执行者：${run.instanceName === "main" ? "Main Agent" : `@${run.instanceName}`}`,
		];
		if (partialSnippet) {
			lines.push(`中断前已输出片段：\n${partialSnippet}`);
		}
		if (run.instanceName === "main") {
			const unconsumed = this.runStore.events.listUnconsumedEvents(input.projectId, "main");
			if (unconsumed.length > 0) {
				lines.push(`重启/中止前未消费事件数：${unconsumed.length} 条（请结合现有产物核实后继续推进）。`);
			}
		}
		if (input.note?.trim()) {
			lines.push(`用户补充说明：${input.note.trim()}`);
		}
		lines.push("请基于上述简报与当前会话上下文继续完成未完工作。");

		const started = await this.startTurn({
			chatId: run.chatId,
			userId: input.userId,
			orgId: input.orgId,
			prompt: lines.join("\n\n"),
		});
		return {
			...started,
			resumedFromRunId: run.id,
		};
	}

	closeAll(): void {
		for (const active of this.activeRuns.values()) {
			active.controller.abort(new Error("Server shutting down"));
		}
		this.activeRuns.clear();
		this.activeSteerHandles.clear();
		void this.backgroundCommands.dispose({ timeoutMs: 1500 });
	}
}
