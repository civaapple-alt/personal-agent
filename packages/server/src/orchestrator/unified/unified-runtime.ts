/** Live 0.10.0 unified chat & project board runtime service (P-1004-F2). */

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { canProjectMemberExecute } from "@pa/contracts";
import type { SseEventName, SseEventPayloadMap } from "@pa/contracts/sse-events";
import type { ImageContent, RpcExtensionUIDialogRequest, RpcExtensionUIResponsePayload } from "@pa/pi-rpc";
import { resolveRepoAssetPath } from "../../build-support.ts";
import { type PersonalAgentStore, UnifiedRepoError } from "../../storage/repositories.ts";
import { createPiRpcUnifiedExecutor, type UnifiedRpcWorkerLike } from "./pi-rpc-executor.ts";
import {
	type UnifiedBoardMemberRecord,
	type UnifiedBoardPostRecord,
	UnifiedRunStore,
	type UnifiedTaskRunRecord,
} from "./run-state.ts";
import { createUnifiedSpaceTools, resolveUnifiedSpaceId, type UnifiedSpaceTools } from "./space-tools.ts";
import {
	buildUnifiedSystemPrompt,
	type RunUnifiedTurnResult,
	runUnifiedTurn,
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

/** Orchestrates live 0.10.0 unified chats (personal single-repo and multi-agent Project boards) with SSE broadcast. */
export class UnifiedChatRuntime {
	private readonly store: PersonalAgentStore;
	private readonly runStore: UnifiedRunStore;
	private readonly broadcast: UnifiedSseBroadcastFn;
	private readonly dialogBroker?: UnifiedDialogBrokerLike;
	private readonly writeQueue = new WorkspaceWriteQueue();
	private readonly activeRuns = new Map<string, ActiveUnifiedRun>();
	private readonly defaultCwd: string;
	private readonly sessionsDir: string;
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
		this.executorFactory = options.executorFactory;
		this.workerFactory = options.workerFactory;
	}

	isRunning(chatId: string): boolean {
		return this.activeRuns.has(chatId);
	}

	/** Starts a unified turn asynchronously and broadcasts incremental SSE events (`unified_chat_*`, `unified_board_updated`). */
	startTurn(input: StartUnifiedChatTurnInput): { chatId: string; projectId: string | null; accepted: true } {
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
		if (this.activeRuns.has(chat.id)) {
			throw new UnifiedRepoError(409, "当前对话正在运行中，请等待完成或先中止");
		}

		const workspaceId = input.workspaceId ?? chat.workspaceId;
		const workspace = workspaceId ? this.store.getWorkspace(workspaceId) : null;
		const hasCodeWorkspace = Boolean(workspace?.repoPath);
		const cwd = workspace?.repoPath ? resolve(workspace.repoPath) : this.defaultCwd;
		mkdirSync(this.sessionsDir, { recursive: true });

		const spaceId = resolveUnifiedSpaceId(this.store, {
			projectId: chat.projectId,
			workspaceId,
			userId: input.userId,
		});
		const spaceToolsFactory = (ctx: {
			role: "main" | "subagent";
			instanceName: string;
			tools: readonly string[];
		}): UnifiedSpaceTools | undefined => {
			const isMain = ctx.role === "main";
			const explicitRead = ctx.tools.includes("read_space");
			const explicitSave = ctx.tools.includes("save_space_page");
			if (!isMain && !explicitRead && !explicitSave) return undefined;
			return createUnifiedSpaceTools({
				store: this.store,
				spaceId,
				cwd,
				orgId: input.orgId ?? workspace?.orgId ?? null,
				workspaceId,
				actorId: ctx.instanceName,
				actorName: isMain ? "Main Agent" : `@${ctx.instanceName}`,
				canSaveSpace: isMain || explicitSave,
				onSpacePageUpdated: (payload) => {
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
				workerFactory: this.workerFactory,
				skillDirs: [
					resolveRepoAssetPath("pa-extensions/workflow/skills"),
					resolveRepoAssetPath("pa-extensions/self-inspect/skills"),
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
				chatId: chat.id,
				projectId: chat.projectId,
				runId: req.run.id,
				instanceName: req.instanceName,
				role: req.role,
			});
			const wrappedReq = {
				...req,
				emitTextDelta: (delta: string) => {
					req.emitTextDelta(delta);
					this.broadcast("unified_chat_delta", {
						chatId: chat.id,
						projectId: chat.projectId,
						runId: req.run.id,
						instanceName: req.instanceName,
						delta,
					});
				},
				boardTools: {
					boardAdd: (args: Parameters<typeof req.boardTools.boardAdd>[0]) => {
						const res = req.boardTools.boardAdd(args);
						if (chat.projectId) {
							this.broadcast("unified_board_updated", {
								projectId: chat.projectId,
								chatId: chat.id,
								action: "member_added",
								memberName: res.memberName,
								postNo: res.postNo,
							});
						}
						return res;
					},
					boardPost: (args: Parameters<typeof req.boardTools.boardPost>[0]) => {
						const res = req.boardTools.boardPost(args);
						if (chat.projectId) {
							this.broadcast("unified_board_updated", {
								projectId: chat.projectId,
								chatId: chat.id,
								action: "post_created",
								postNo: res.postNo,
								wakeTargets: res.wakeTargets,
							});
						}
						return res;
					},
				},
			};
			return await baseExecutor(wrappedReq);
		};

		const promise = (async () => {
			try {
				if (chat.projectId) {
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
						allowReviewerProfiles: true,
						allowWriteProfiles: true,
						confirmFallbackToMain: input.confirmFallbackToMain,
						workspaceDir: workspace?.repoPath ?? null,
						writeQueue: this.writeQueue,
						signal: controller.signal,
						executor: broadcastingExecutor,
					});
					this.broadcast("unified_chat_settled", {
						chatId: chat.id,
						projectId: chat.projectId,
						finalReply: result.finalReply,
						cancelled: result.cancelled,
						circuitBroken: result.circuitBroken,
						usedBoardCollaboration: result.usedBoardCollaboration,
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
		return { chatId: chat.id, projectId: chat.projectId, accepted: true };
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
		const run = this.runStore.createTaskRun({
			chatId: input.chatId,
			projectId: null,
			parentRunId: null,
			instanceName: "main",
			profileId: null,
			tools: DEFAULT_MAIN_TOOLS,
			initiatorUserId: input.userId,
			triggerPostNo: null,
			piSessionFile: input.sessionFile,
		});
		this.runStore.transitionTaskRunStatus(run.id, "running");

		const systemPrompt = buildUnifiedSystemPrompt({ role: "main", profiles: [] });
		const outcome = await input.executor({
			run: this.runStore.getTaskRun(run.id) ?? run,
			role: "main",
			instanceName: "main",
			tools: DEFAULT_MAIN_TOOLS,
			systemPrompt,
			prompt: input.prompt,
			images: input.images,
			unreadPosts: [],
			signal: input.signal,
			emitTextDelta: (delta) => this.runStore.appendTaskRunOutputText(run.id, delta),
			boardTools: {
				boardAdd: () => {
					throw new Error("个人轻量对话不支持公告板协作，请在 Project 中使用");
				},
				boardPost: () => {
					throw new Error("个人轻量对话不支持公告板协作，请在 Project 中使用");
				},
			},
			spaceTools: input.spaceTools,
			markWaitingHuman: () => {
				this.runStore.transitionTaskRunStatus(run.id, "waiting_human");
			},
		});

		const latestText = this.runStore.getTaskRun(run.id)?.outputText ?? "";
		const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;
		const finalStatus =
			input.signal.aborted || outcome.status === "cancelled"
				? "cancelled"
				: outcome.status === "failed"
					? "failed"
					: "completed";
		const updated = this.runStore.transitionTaskRunStatus(run.id, finalStatus, {
			outputText: finalOutput,
			errorMessage: outcome.errorMessage ?? null,
			actualModel: outcome.actualModel,
		});
		this.broadcast("unified_chat_settled", {
			chatId: input.chatId,
			projectId: null,
			finalReply: updated.outputText,
			cancelled: finalStatus === "cancelled",
			circuitBroken: false,
			usedBoardCollaboration: false,
			...(finalStatus === "failed" ? { errorMessage: updated.errorMessage } : {}),
		});
	}

	abortTurn(chatId: string): boolean {
		this.dialogBroker?.cancelForMatter(chatId);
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
		reviewEvidence: ReturnType<UnifiedRunStore["listReviewEvidence"]>;
	} {
		return {
			boardMembers: this.runStore.listBoardMembers(projectId),
			posts: this.runStore.listBoardPosts(projectId),
			reviewEvidence: this.runStore.listReviewEvidence(projectId),
		};
	}

	listProjectRuns(projectId: string): UnifiedTaskRunRecord[] {
		return this.runStore.listTaskRuns(projectId);
	}

	listChatRuns(chatId: string): UnifiedTaskRunRecord[] {
		return this.runStore.listTaskRunsByChat(chatId);
	}

	closeAll(): void {
		for (const active of this.activeRuns.values()) {
			active.controller.abort(new Error("Server shutting down"));
		}
		this.activeRuns.clear();
	}
}
