/** Live 0.10.0 unified chat & project board runtime service (P-1004-F2). */

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { canProjectMemberExecute } from "@pa/contracts";
import type { SseEventName, SseEventPayloadMap } from "@pa/contracts/sse-events";
import { resolveRepoAssetPath } from "../../build-support.ts";
import { type PersonalAgentStore, UnifiedRepoError } from "../../storage/repositories.ts";
import { createPiRpcUnifiedExecutor, type UnifiedRpcWorkerLike } from "./pi-rpc-executor.ts";
import {
	type UnifiedBoardMemberRecord,
	type UnifiedBoardPostRecord,
	UnifiedRunStore,
	type UnifiedTaskRunRecord,
} from "./run-state.ts";
import {
	buildUnifiedSystemPrompt,
	type RunUnifiedTurnResult,
	runUnifiedTurn,
	type UnifiedTurnExecutor,
} from "./unified-runner.ts";
import { WorkspaceWriteQueue } from "./workspace-write-queue.ts";

export type UnifiedSseBroadcastFn = <K extends SseEventName>(eventName: K, payload: SseEventPayloadMap[K]) => void;

export interface UnifiedChatRuntimeOptions {
	store: PersonalAgentStore;
	broadcast: UnifiedSseBroadcastFn;
	defaultCwd?: string;
	sessionsDir?: string;
	/** Optional injectable executor factory for offline integration tests. */
	executorFactory?: (ctx: { cwd: string; chatId: string; projectId: string | null }) => UnifiedTurnExecutor;
	/** Optional injectable worker factory passed to `createPiRpcUnifiedExecutor`. */
	workerFactory?: (options: import("@pa/pi-rpc").PiRpcWorkerOptions) => UnifiedRpcWorkerLike;
}

export interface StartUnifiedChatTurnInput {
	chatId: string;
	userId: string;
	orgId?: string | null;
	prompt: string;
	workspaceId?: string | null;
	confirmFallbackToMain?: boolean;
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
	private readonly writeQueue = new WorkspaceWriteQueue();
	private readonly activeRuns = new Map<string, ActiveUnifiedRun>();
	private readonly defaultCwd: string;
	private readonly sessionsDir: string;
	private readonly executorFactory?: UnifiedChatRuntimeOptions["executorFactory"];
	private readonly workerFactory?: UnifiedChatRuntimeOptions["workerFactory"];

	constructor(options: UnifiedChatRuntimeOptions) {
		this.store = options.store;
		this.runStore = new UnifiedRunStore(options.store.getDatabase());
		this.broadcast = options.broadcast;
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
		const prompt = input.prompt.trim();
		if (!prompt) {
			throw new UnifiedRepoError(400, "消息内容不能为空");
		}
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
		const cwd = workspace?.repoPath ? resolve(workspace.repoPath) : this.defaultCwd;
		mkdirSync(this.sessionsDir, { recursive: true });

		const controller = new AbortController();
		const baseExecutor =
			this.executorFactory?.({ cwd, chatId: chat.id, projectId: chat.projectId }) ??
			createPiRpcUnifiedExecutor({
				cwd,
				workerFactory: this.workerFactory,
				skillDirs: [
					resolveRepoAssetPath("pa-extensions/workflow/skills"),
					resolveRepoAssetPath("pa-extensions/self-inspect/skills"),
				],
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
