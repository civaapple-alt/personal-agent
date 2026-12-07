/** Personal / repo chat turns: Main rounds with lightweight (ephemeral) specialist delegation and single-batch handoff. */

import { resolve } from "node:path";
import type { AgentProfileDto } from "@pa/contracts";
import type { ImageContent } from "@pa/pi-rpc";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import { mergePromptProfiles } from "../runtime/workspace-agent-files.ts";
import type { UnifiedRunStore, UnifiedTaskRunRecord } from "./run-state.ts";
import { recordSpaceDocArtifact, type UnifiedSseBroadcastFn } from "./runtime-broadcast.ts";
import { skillLinkedAgentsForPrompt } from "./skill-linked-agents.ts";
import { formatSettledSpecialistsPrompt, promoteAdoptedSpaceDocs, type SettledSpecialistRun } from "./space-handoff.ts";
import { createUnifiedSpaceTools, resolveUnifiedSpaceId, type UnifiedSpaceTools } from "./space-tools.ts";
import { SubagentToolHandler } from "./subagent-tools.ts";
import { buildUnifiedSystemPrompt } from "./unified-pi-config.ts";
import { MAIN_AGGREGATION_TITLE } from "./unified-runner.ts";
import type { UnifiedTurnExecutor } from "./unified-turn-types.ts";

export const PERSONAL_MAIN_TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"];
/** Same cap as Project Main rounds (user turn + specialist aggregation rounds). */
const MAX_PERSONAL_MAIN_ROUNDS = 8;

export interface PersonalTurnContext {
	store: PersonalAgentStore;
	runStore: UnifiedRunStore;
	broadcast: UnifiedSseBroadcastFn;
	sessionsDir: string;
	defaultCwd: string;
}

export async function runPersonalDirectTurn(
	ctx: PersonalTurnContext,
	input: {
		chatId: string;
		userId: string;
		prompt: string;
		images?: ImageContent[];
		spaceTools?: UnifiedSpaceTools;
		sessionFile: string;
		signal: AbortSignal;
		executor: UnifiedTurnExecutor;
		fileProfiles?: readonly AgentProfileDto[];
	},
): Promise<void> {
	const { runStore } = ctx;
	const chat = ctx.store.unified.getChat(input.chatId);
	const profiles = mergePromptProfiles(runStore.listAgentProfiles(), input.fileProfiles ?? []);
	const systemPrompt = buildUnifiedSystemPrompt({
		role: "main",
		profiles,
		skillLinkedAgents: skillLinkedAgentsForPrompt(runStore, input.prompt),
	});
	let usedLightweightDelegation = false;
	let roundSpecialists: Promise<SettledSpecialistRun | null>[] = [];

	const toolHandler = new SubagentToolHandler(
		runStore,
		{
			onEphemeralSpecialistDispatched: (info) => {
				usedLightweightDelegation = true;
				const turn = runEphemeralSpecialistTurn(ctx, {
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
				ctx.broadcast("unified_chat_started", {
					chatId: input.chatId,
					projectId: null,
					runId,
					instanceName: runStore.getTaskRun(runId)?.instanceName ?? "main",
					role: "subagent",
				});
				void artifacts;
			},
		},
		{
			allowReviewerProfiles: true,
			allowWriteProfiles: true,
			fileProfiles: input.fileProfiles,
			resolveSessionFile: (_projectId, instanceName) =>
				resolve(ctx.sessionsDir, `chat-${input.chatId}-${instanceName}.jsonl`),
		},
	);

	// Like Project mode, the chat turn stays active while this round's specialists run, then Main is woken once.
	let prompt = input.prompt;
	let handedOff: SettledSpecialistRun[] = [];
	let updated: UnifiedTaskRunRecord | null = null;
	let finalStatus: "completed" | "failed" | "cancelled" = "completed";
	for (let round = 0; round < MAX_PERSONAL_MAIN_ROUNDS; round += 1) {
		const run = runStore.createTaskRun({
			chatId: input.chatId,
			projectId: null,
			parentRunId: null,
			instanceName: "main",
			profileId: null,
			tools: PERSONAL_MAIN_TOOLS,
			initiatorUserId: input.userId,
			title: round === 0 ? input.prompt.trim().slice(0, 80) : MAIN_AGGREGATION_TITLE,
			promptText: round === 0 ? input.prompt : undefined,
			triggerSource: "user_main",
			requestedModel: chat?.modelSelection ?? null,
			piSessionFile: input.sessionFile,
		});
		runStore.transitionTaskRunStatus(run.id, "running");
		const callerCtx = {
			projectId: null as string | null,
			chatId: input.chatId,
			authorName: "main",
			initiatorUserId: input.userId,
			activeRunId: run.id,
		};

		const outcome = await input.executor({
			run: runStore.getTaskRun(run.id) ?? run,
			role: "main",
			instanceName: "main",
			tools: PERSONAL_MAIN_TOOLS,
			systemPrompt,
			prompt,
			images: round === 0 ? input.images : undefined,
			signal: input.signal,
			mountDelegationTools: true,
			emitTextDelta: (delta) => runStore.appendTaskRunOutputText(run.id, delta),
			emitToolCard: (card) => runStore.appendToolCard(run.id, card),
			subagentTools: {
				defineSubagent: (args) => toolHandler.defineSubagent(callerCtx, args),
				invokeSubagent: (args) => toolHandler.invokeSubagent(callerCtx, args),
				reportArtifacts: (args) => toolHandler.reportArtifacts(callerCtx, args),
			},
			spaceTools: input.spaceTools,
			markWaitingHuman: () => {
				runStore.transitionTaskRunStatus(run.id, "waiting_human");
			},
		});

		const latestText = runStore.getTaskRun(run.id)?.outputText ?? "";
		const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;
		finalStatus =
			input.signal.aborted || outcome.status === "cancelled"
				? "cancelled"
				: outcome.status === "failed"
					? "failed"
					: "completed";
		updated = runStore.transitionTaskRunStatus(run.id, finalStatus, {
			outputText: finalOutput,
			errorMessage: outcome.errorMessage ?? null,
			actualModel: outcome.actualModel,
		});
		if (finalStatus === "completed" && handedOff.length > 0) {
			promoteAdoptedSpaceDocs(
				runStore,
				run.id,
				handedOff.flatMap((s) => s.run.artifacts ?? []),
			);
			updated = runStore.getTaskRun(run.id) ?? updated;
		}

		const dispatched = roundSpecialists;
		roundSpecialists = [];
		if (finalStatus !== "completed" || dispatched.length === 0) break;
		handedOff = (await Promise.all(dispatched)).filter((s): s is SettledSpecialistRun => s !== null);
		if (input.signal.aborted || handedOff.length === 0) break;
		prompt = formatSettledSpecialistsPrompt(handedOff);
	}
	ctx.broadcast("unified_chat_settled", {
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
async function runEphemeralSpecialistTurn(
	ctx: PersonalTurnContext,
	input: {
		chatId: string;
		userId: string;
		runId: string;
		task: string;
		profileName: string;
		executor: UnifiedTurnExecutor;
		parentSignal: AbortSignal;
	},
): Promise<SettledSpecialistRun | null> {
	const { store, runStore } = ctx;
	const run = runStore.getTaskRun(input.runId);
	if (!run) return null;
	let summaryText: string | undefined;
	const chat = store.unified.getChat(input.chatId);
	const workspaceId = chat?.workspaceId ?? null;
	const workspace = workspaceId ? store.getWorkspace(workspaceId) : null;
	const cwd = workspace?.repoPath ? resolve(workspace.repoPath) : ctx.defaultCwd;

	const controller = new AbortController();
	const onParentAbort = () => controller.abort(input.parentSignal.reason);
	if (input.parentSignal.aborted) controller.abort(input.parentSignal.reason);
	else input.parentSignal.addEventListener("abort", onParentAbort, { once: true });

	runStore.transitionTaskRunStatus(run.id, "running", {
		piSessionFile: run.piSessionFile ?? resolve(ctx.sessionsDir, `chat-${input.chatId}-${run.instanceName}.jsonl`),
	});

	const profile = runStore.getAgentProfileByName(input.profileName);
	const systemPrompt = buildUnifiedSystemPrompt({
		role: "subagent",
		subagentProfile: profile ?? undefined,
		rolePrompt: profile ? undefined : run.rolePrompt,
	});
	const spaceId = resolveUnifiedSpaceId(store, {
		projectId: null,
		workspaceId,
		userId: input.userId,
		isSubagent: true,
	});
	const spaceTools = spaceId
		? createUnifiedSpaceTools({
				store,
				spaceId,
				cwd,
				orgId: workspace?.orgId ?? null,
				workspaceId,
				actorId: run.instanceName,
				actorName: `@${run.instanceName}`,
				allowedOwnerDir: `agents/${run.instanceName}`,
				canSaveSpace: true,
				onSpacePageUpdated: (payload) => {
					recordSpaceDocArtifact(store, runStore, run.id, payload.documentId);
					ctx.broadcast("space_page_updated", {
						spaceId: payload.spaceId,
						documentId: payload.documentId,
					});
				},
			})
		: undefined;

	const toolHandler = new SubagentToolHandler(runStore);
	try {
		const outcome = await input.executor({
			run: runStore.getTaskRun(run.id) ?? run,
			role: "subagent",
			instanceName: run.instanceName,
			tools: run.tools,
			systemPrompt,
			prompt: input.task,
			signal: controller.signal,
			mountDelegationTools: true,
			emitTextDelta: (delta) => runStore.appendTaskRunOutputText(run.id, delta),
			emitToolCard: (card) => runStore.appendToolCard(run.id, card),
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
				runStore.transitionTaskRunStatus(run.id, "waiting_human");
			},
		});
		const latestText = runStore.getTaskRun(run.id)?.outputText ?? "";
		const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;
		const finalStatus =
			controller.signal.aborted || outcome.status === "cancelled"
				? "cancelled"
				: outcome.status === "failed"
					? "failed"
					: "completed";
		runStore.transitionTaskRunStatus(run.id, finalStatus, {
			outputText: finalOutput,
			errorMessage: outcome.errorMessage ?? null,
			actualModel: outcome.actualModel,
		});
		summaryText = outcome.summaryText;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		runStore.transitionTaskRunStatus(run.id, controller.signal.aborted ? "cancelled" : "failed", {
			errorMessage: message,
		});
	} finally {
		input.parentSignal.removeEventListener("abort", onParentAbort);
		ctx.broadcast("unified_chat_settled", {
			chatId: input.chatId,
			projectId: null,
			finalReply: "",
			cancelled: controller.signal.aborted,
			circuitBroken: false,
			usedBoardCollaboration: true,
		});
	}
	const settled = runStore.getTaskRun(run.id);
	return settled ? { run: settled, summaryText } : null;
}
