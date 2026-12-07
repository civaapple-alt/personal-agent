/** Live unified chat & project runtime service (P-1010 S2: SQLite pub-sub, pure-async subagents, and zero-mode-switch steer). */

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { type AgentProfileDto, type BackgroundCommandDto, canProjectMemberExecute } from "@pa/contracts";
import type { ImageContent, RpcExtensionUIDialogRequest, RpcExtensionUIResponsePayload } from "@pa/pi-rpc";
import { resolveRepoAssetPath } from "../../build-support.ts";
import { resolveEnvFilePath } from "../../extensions/env-credentials.ts";
import { prepareWebAccessForWorker } from "../../extensions/web-access/runtime.ts";
import { resolveTrustedProjectResources } from "../../rpc/pi-resources.ts";
import { type PersonalAgentStore, UnifiedRepoError } from "../../storage/repositories.ts";
import {
	assembleFileAgentProfiles,
	type FileAgentWorkspace,
	visibleFileAgentProfiles,
} from "../runtime/workspace-agent-files.ts";
import { type BackgroundCommandOutputResult, BackgroundCommandService } from "./background-command-service.ts";
import { PERSONAL_MAIN_TOOLS, type PersonalTurnContext, runPersonalDirectTurn } from "./personal-chat-turns.ts";
import { createPiRpcUnifiedExecutor, type UnifiedRpcWorkerLike } from "./pi-rpc-executor.ts";
import { agentBusAddress } from "./project-event-bus.ts";
import {
	type UnifiedBoardMemberRecord,
	type UnifiedBoardPostRecord,
	UnifiedRunStore,
	type UnifiedTaskRunRecord,
} from "./run-state.ts";
import { createBroadcastingExecutor, recordSpaceDocArtifact, type UnifiedSseBroadcastFn } from "./runtime-broadcast.ts";
import { withDelegationTask } from "./session-task.ts";
import { createUnifiedSpaceTools, resolveUnifiedSpaceId, type UnifiedSpaceTools } from "./space-tools.ts";
import {
	type ActiveWorkerSteerHandle,
	type RunUnifiedTurnResult,
	runDirectSubagentTurn,
	runUnifiedTurn,
	type UnifiedTurnExecutor,
} from "./unified-runner.ts";
import { WorkspaceWriteQueue } from "./workspace-write-queue.ts";

export type { UnifiedSseBroadcastFn };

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

	private fileProfilesForChat(chat: { projectId: string | null; workspaceId: string | null }): AgentProfileDto[] {
		const workspaces: FileAgentWorkspace[] = [];
		const seen = new Set<string>();
		const push = (workspaceId: string | null | undefined) => {
			if (!workspaceId || seen.has(workspaceId)) return;
			seen.add(workspaceId);
			const workspace = this.store.getWorkspace(workspaceId);
			if (!workspace?.repoPath) return;
			workspaces.push({ id: workspace.id, name: workspace.name, repoPath: workspace.repoPath });
		};
		if (chat.projectId) {
			for (const workspaceId of this.store.unified.listProjectWorkspaceIds(chat.projectId)) push(workspaceId);
		}
		push(chat.workspaceId);
		const files = assembleFileAgentProfiles({
			packageRoot: this.defaultCwd,
			workspaces,
			activeWorkspaceIds: workspaces.map((workspace) => workspace.id),
		});
		return visibleFileAgentProfiles(this.runStore.listAgentProfiles(), files);
	}

	private personalTurnContext(): PersonalTurnContext {
		return {
			store: this.store,
			runStore: this.runStore,
			broadcast: this.broadcast,
			sessionsDir: this.sessionsDir,
			defaultCwd: this.defaultCwd,
		};
	}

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
						recordSpaceDocArtifact(this.store, this.runStore, ctx.activeRunId, payload.documentId);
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

		const broadcastingExecutor = createBroadcastingExecutor({
			baseExecutor,
			broadcast: this.broadcast,
			backgroundCommands: this.backgroundCommands,
			runStore: this.runStore,
			cwd,
		});

		const isDirectSubagent = chat.chatRole === "subagent" && Boolean(chat.projectId) && Boolean(chat.instanceName);

		const promise = (async () => {
			try {
				const fileProfiles = this.fileProfilesForChat(chat);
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
						fileProfiles,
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
						fileProfiles,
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
					await runPersonalDirectTurn(this.personalTurnContext(), {
						chatId: chat.id,
						userId: input.userId,
						prompt,
						images: input.images,
						spaceTools: spaceToolsFactory({ role: "main", instanceName: "main", tools: PERSONAL_MAIN_TOOLS }),
						sessionFile: resolve(this.sessionsDir, `chat-${chat.id}-main.jsonl`),
						signal: controller.signal,
						executor: broadcastingExecutor,
						fileProfiles,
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
		return this.runStore.listTaskRuns(projectId).map(withDelegationTask);
	}

	listChatRuns(chatId: string): UnifiedTaskRunRecord[] {
		return this.runStore.listTaskRunsByChat(chatId).map(withDelegationTask);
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
