/** SSE-broadcasting executor wrapper and Space artifact linkage shared by `UnifiedChatRuntime` turns. */

import type { TaskRunToolCard } from "@pa/contracts";
import type { SseEventName, SseEventPayloadMap } from "@pa/contracts/sse-events";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { BackgroundCommandService } from "./background-command-service.ts";
import type { UnifiedRunStore } from "./run-state.ts";
import type { UnifiedBackgroundCommandTools, UnifiedTurnExecutor } from "./unified-turn-types.ts";

export type UnifiedSseBroadcastFn = <K extends SseEventName>(eventName: K, payload: SseEventPayloadMap[K]) => void;

/** Links a saved Space document to a TaskRun as a `space_doc` artifact (best-effort). */
export function recordSpaceDocArtifact(
	store: PersonalAgentStore,
	runStore: UnifiedRunStore,
	runId: string,
	documentId: string,
): void {
	const docMeta = store.spaces.getDocumentMeta(documentId);
	if (!docMeta) return;
	try {
		runStore.appendTaskRunArtifacts(runId, [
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

/**
 * Wraps a base executor so every turn broadcasts `unified_chat_*` / `unified_board_updated` SSE events
 * and gets a session-scoped `background_command` tool when `bash` is mounted.
 */
export function createBroadcastingExecutor(input: {
	baseExecutor: UnifiedTurnExecutor;
	broadcast: UnifiedSseBroadcastFn;
	backgroundCommands: BackgroundCommandService;
	runStore: UnifiedRunStore;
	cwd: string;
}): UnifiedTurnExecutor {
	const { baseExecutor, broadcast, backgroundCommands, runStore, cwd } = input;
	return async (req) => {
		broadcast("unified_chat_started", {
			chatId: req.run.chatId,
			projectId: req.run.projectId,
			runId: req.run.id,
			instanceName: req.instanceName,
			role: req.role,
			title: req.run.title,
			promptText: req.run.promptText,
			roleDescription: req.run.roleDescription,
			triggerSource: req.run.triggerSource,
		});
		const bgTools: UnifiedBackgroundCommandTools | undefined = req.tools.includes("bash")
			? {
					execute: async (args) => {
						if (args.action === "start") {
							const started = backgroundCommands.start({
								projectId: req.run.projectId,
								chatId: req.run.chatId,
								ownerInstanceName: req.instanceName,
								command: args.command ?? "",
								cwd,
							});
							if (req.run.projectId) {
								broadcast("unified_board_updated", {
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
								commands: backgroundCommands.list(
									req.run.projectId ? { projectId: req.run.projectId } : { chatId: req.run.chatId },
								),
							};
						}
						if (args.action === "output") {
							if (!args.id) throw new Error("background_command output 需要提供 id");
							return backgroundCommands.output(args.id, { tailBytes: args.tailBytes });
						}
						if (args.action === "stop") {
							if (!args.id) throw new Error("background_command stop 需要提供 id");
							const stopped = await backgroundCommands.stop(args.id);
							if (req.run.projectId) {
								broadcast("unified_board_updated", {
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
				broadcast("unified_chat_delta", {
					chatId: req.run.chatId,
					projectId: req.run.projectId,
					runId: req.run.id,
					instanceName: req.instanceName,
					delta,
				});
			},
			emitToolCard: (card: TaskRunToolCard) => {
				req.emitToolCard?.(card);
				const stored = runStore
					.getTaskRun(req.run.id)
					?.toolCards?.find((item) => item.toolCallId === card.toolCallId);
				if (!stored) return;
				broadcast("unified_chat_tool_card", {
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
						broadcast("unified_board_updated", {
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
}
