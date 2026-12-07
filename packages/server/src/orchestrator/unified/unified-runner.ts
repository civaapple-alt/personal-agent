/**
 * Unified runner (P-1010 S2):
 * - Main Agent direct path + pure-async `define_subagent` / `invoke_subagent` delegation
 * - SQLite pub-sub (`ProjectEventBus`) with single-batch Main wakeup & Stop suppression
 * - Single-instance FIFO `SubagentScheduler` + `WorkspaceWriteQueue` serial lock
 * - Direct user-to-subagent idle turn (`runDirectSubagentTurn`, no Main wakeup)
 */

import { type ProjectEventDto, requiresWorkspaceWriteLock } from "@pa/contracts";
import type { ImageContent } from "@pa/pi-rpc";
import { defaultPiSkillsRoot, resolveEnabledPluginAgent } from "@pa/pi-rpc/local-resources";
import { mergePromptProfiles } from "../runtime/workspace-agent-files.ts";
import { validateExistingMemberModelForRewake } from "./existing-member-model.ts";
import type { UnifiedRunStore, UnifiedTaskRunRecord } from "./run-state.ts";
import { skillLinkedAgentsForPrompt } from "./skill-linked-agents.ts";
import { formatSettledBatchPrompt, promoteAdoptedSpaceDocsIfNeeded } from "./space-handoff.ts";
import { SubagentScheduler } from "./subagent-scheduler.ts";
import { SubagentToolHandler } from "./subagent-tools.ts";
import { buildUnifiedSystemPrompt } from "./unified-pi-config.ts";
import type {
	ActiveWorkerSteerHandle,
	RunUnifiedTurnInput,
	RunUnifiedTurnResult,
	UnifiedTurnExecutor,
	UnifiedTurnTools,
} from "./unified-turn-types.ts";
import { WorkspaceWriteQueue } from "./workspace-write-queue.ts";

export {
	collectSpaceDocArtifactsFromSettledBatch,
	formatSettledBatchPrompt,
	isSpaceDocArtifact,
	promoteAdoptedSpaceDocsIfNeeded,
} from "./space-handoff.ts";

/** Title of a Main round woken by settled subagents (the web hides the user bubble for it). */
export const MAIN_AGGREGATION_TITLE = "汇总子代理结果";

export * from "./unified-pi-config.ts";
export * from "./unified-turn-types.ts";

const DEFAULT_MAIN_TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"];

/**
 * Executes a user prompt on Main Agent with pure-async subagent delegation,
 * single-instance FIFO queueing, SQLite pub-sub single-batch Main aggregation, and Stop suppression.
 */
export async function runUnifiedTurn(input: RunUnifiedTurnInput): Promise<RunUnifiedTurnResult> {
	const access = input.store.checkProjectAccess({
		projectId: input.projectId,
		userId: input.initiatorUserId,
		orgId: input.orgId,
		mode: "execute",
	});
	if (!access.allowed) {
		throw new Error(access.reason);
	}

	const controller = new AbortController();
	const onExternalAbort = () => controller.abort(input.signal?.reason);
	if (input.signal) {
		if (input.signal.aborted) {
			controller.abort(input.signal.reason);
		} else {
			input.signal.addEventListener("abort", onExternalAbort, { once: true });
		}
	}
	const signal = controller.signal;

	const profiles = mergePromptProfiles(input.store.listAgentProfiles(), input.fileProfiles ?? []);
	const mainTools = input.mainTools ?? DEFAULT_MAIN_TOOLS;
	const initialModelPolicy = input.getModelPolicy?.() ?? null;
	const mainSystemPrompt = buildUnifiedSystemPrompt({
		role: "main",
		profiles,
		modelPool: initialModelPolicy?.pool ?? null,
		skillLinkedAgents: skillLinkedAgentsForPrompt(input.store, input.userPrompt),
	});
	const effectiveWorkspacePaths =
		input.workspacePaths && input.workspacePaths.length > 0
			? [...input.workspacePaths]
			: input.workspaceDir
				? [input.workspaceDir]
				: [];
	const writeQueue = input.writeQueue ?? new WorkspaceWriteQueue();

	let usedSubagents = false;
	let waitingHuman = false;
	const mainRuns: UnifiedTaskRunRecord[] = [];
	let finalReply = "";

	let scheduler: SubagentScheduler | null = null;

	const toolHandler = new SubagentToolHandler(
		input.store,
		{
			onTaskDispatched: (info) => {
				usedSubagents = true;
				return (
					scheduler?.enqueue({
						runId: info.run.id,
						instanceName: info.member.instanceName,
						title: info.title,
						task: info.task,
						dispatchedSeq: info.dispatchedSeq,
					}) ?? "queued"
				);
			},
		},
		{
			allowReviewerProfiles: input.allowReviewerProfiles ?? true,
			allowWriteProfiles: input.allowWriteProfiles ?? true,
			getModelPolicy: input.getModelPolicy,
			resolveSessionFile: (projectId, instanceName) => `/tmp/unified-sessions/${projectId}-${instanceName}.jsonl`,
			fileProfiles: input.fileProfiles,
		},
	);

	const makeTurnTools = (authorName: string, activeRunId: string | null): UnifiedTurnTools => ({
		defineSubagent: (args) =>
			toolHandler.defineSubagent(
				{
					projectId: input.projectId,
					authorName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId,
				},
				args,
			),
		invokeSubagent: (args) =>
			toolHandler.invokeSubagent(
				{
					projectId: input.projectId,
					authorName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId,
				},
				args,
			),
		reportArtifacts: (args) =>
			toolHandler.reportArtifacts(
				{
					projectId: input.projectId,
					authorName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId,
				},
				args,
			),
	});

	scheduler = new SubagentScheduler({
		maxSteps: input.maxSubagentSteps ?? 32,
		signal,
		runTask: async (scheduled) => {
			const member = input.store.getBoardMember(input.projectId, scheduled.instanceName);
			const run = input.store.getTaskRun(scheduled.runId);
			if (!member || !run) return;

			const profile = input.store.getAgentProfileByName(member.profileName);
			const sessionFile =
				member.piSessionFile ?? `/tmp/unified-sessions/${input.projectId}-${member.instanceName}.jsonl`;
			if (!member.piSessionFile) {
				input.store.updateMemberSessionFile(input.projectId, member.instanceName, sessionFile);
			}

			const currentPolicy = input.getModelPolicy?.() ?? null;
			if (currentPolicy && member.assignedModel) {
				const rewakeCheck = validateExistingMemberModelForRewake({
					assignedModel: member.assignedModel,
					pool: currentPolicy.pool,
					mainModel: currentPolicy.mainModel,
					confirmFallbackToMain: input.confirmFallbackToMain,
				});
				if (!rewakeCheck.ok) {
					input.store.settleTaskRunWithEvent(run.id, "failed", {
						errorMessage: rewakeCheck.message,
						ackDispatchedSeq: scheduled.dispatchedSeq,
					});
					return;
				}
			}

			const liveAccess = input.store.checkProjectAccess({
				projectId: input.projectId,
				userId: input.initiatorUserId,
				orgId: input.orgId,
				mode: "execute",
			});
			if (!liveAccess.allowed) {
				input.store.settleTaskRunWithEvent(run.id, "failed", {
					errorMessage: liveAccess.reason,
					ackDispatchedSeq: scheduled.dispatchedSeq,
				});
				return;
			}

			const runSubagentBody = async () => {
				input.store.transitionTaskRunStatus(run.id, "running", { piSessionFile: sessionFile });

				const subSystemPrompt = buildUnifiedSystemPrompt({
					role: "subagent",
					subagentProfile: profile ?? undefined,
					rolePrompt: profile ? undefined : run.rolePrompt,
				});

				const outcome = await input.executor({
					run: input.store.getTaskRun(run.id) ?? run,
					role: "subagent",
					instanceName: member.instanceName,
					tools: member.tools,
					systemPrompt: subSystemPrompt,
					prompt: `任务标题：${scheduled.title}\n\n${scheduled.task}`,
					signal,
					emitTextDelta: (delta) => input.store.appendTaskRunOutputText(run.id, delta),
					emitToolCard: (card) => input.store.appendToolCard(run.id, card),
					subagentTools: makeTurnTools(member.instanceName, run.id),
					spaceTools: input.spaceToolsFactory?.({
						role: "subagent",
						instanceName: member.instanceName,
						tools: member.tools,
						activeRunId: run.id,
					}),
					markWaitingHuman: () => {
						throw new Error("子 Agent 禁止直接进入 waiting_human，请返回阻塞说明由 Main 裁决");
					},
					registerSteerHandle: input.registerSteerHandle,
				});

				const latestText = input.store.getTaskRun(run.id)?.outputText ?? "";
				const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;

				if (signal.aborted || outcome.status === "cancelled") {
					input.store.settleTaskRunWithEvent(run.id, "cancelled", {
						outputText: finalOutput,
						actualModel: outcome.actualModel,
						ackDispatchedSeq: scheduled.dispatchedSeq,
					});
					return;
				}
				if (outcome.status === "failed") {
					input.store.settleTaskRunWithEvent(run.id, "failed", {
						errorMessage: outcome.errorMessage ?? "子成员执行失败",
						outputText: finalOutput,
						actualModel: outcome.actualModel,
						ackDispatchedSeq: scheduled.dispatchedSeq,
					});
					return;
				}
				input.store.settleTaskRunWithEvent(run.id, "completed", {
					outputText: finalOutput,
					summaryText: outcome.summaryText,
					actualModel: outcome.actualModel,
					ackDispatchedSeq: scheduled.dispatchedSeq,
				});
			};

			try {
				const needsWriteLock = requiresWorkspaceWriteLock(member.tools) && effectiveWorkspacePaths.length > 0;
				if (needsWriteLock) {
					await writeQueue.runExclusive(effectiveWorkspacePaths, signal, runSubagentBody);
				} else {
					await runSubagentBody();
				}
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const status = signal.aborted ? "cancelled" : "failed";
				input.store.settleTaskRunWithEvent(run.id, status, {
					errorMessage: status === "failed" ? message : null,
					ackDispatchedSeq: scheduled.dispatchedSeq,
				});
			}
		},
	});

	try {
		let nextPrompt = input.userPrompt;
		let pendingBatch: ProjectEventDto[] = [];
		const maxMainRounds = 8;

		for (let round = 0; round < maxMainRounds; round += 1) {
			if (signal.aborted) {
				input.store.events.suppressPendingWakeups(input.projectId, "main");
				break;
			}

			const run = input.store.createTaskRun({
				chatId: input.chatId,
				projectId: input.projectId,
				parentRunId: null,
				instanceName: "main",
				profileId: null,
				tools: mainTools,
				initiatorUserId: input.initiatorUserId,
				title: round === 0 ? input.userPrompt.trim().slice(0, 80) : MAIN_AGGREGATION_TITLE,
				promptText: round === 0 ? input.userPrompt : undefined,
				triggerSource: "user_main",
				requestedModel: input.mainRequestedModel ?? null,
				piSessionFile: input.mainSessionFile ?? `/tmp/unified-sessions/${input.projectId}-main.jsonl`,
			});
			input.store.transitionTaskRunStatus(run.id, "running");

			let roundDispatchedSubagent = false;
			const baseMainTools = makeTurnTools("main", run.id);
			const wrappedMainTools: UnifiedTurnTools = {
				defineSubagent: (args) => baseMainTools.defineSubagent(args),
				invokeSubagent: (args) => {
					const res = baseMainTools.invokeSubagent(args);
					roundDispatchedSubagent = true;
					return res;
				},
				reportArtifacts: (args) => baseMainTools.reportArtifacts(args),
			};

			let enteredWaitingHuman = false;
			const executeMainTurn = () =>
				input.executor({
					run: input.store.getTaskRun(run.id) ?? run,
					role: "main",
					instanceName: "main",
					tools: mainTools,
					systemPrompt: mainSystemPrompt,
					prompt: nextPrompt,
					images: round === 0 ? input.images : undefined,
					settledEvents: pendingBatch,
					signal,
					emitTextDelta: (delta) => input.store.appendTaskRunOutputText(run.id, delta),
					emitToolCard: (card) => input.store.appendToolCard(run.id, card),
					subagentTools: wrappedMainTools,
					spaceTools: input.spaceToolsFactory?.({
						role: "main",
						instanceName: "main",
						tools: mainTools,
						activeRunId: run.id,
					}),
					markWaitingHuman: () => {
						enteredWaitingHuman = true;
						waitingHuman = true;
						input.store.transitionTaskRunStatus(run.id, "waiting_human");
					},
				});

			// Main holds the per-workspace write lock ONLY during its own turn and releases BEFORE scheduler.drain()
			// so pure-async invoked workers can acquire the lock without Main->Worker deadlock.
			const mainNeedsWriteLock = requiresWorkspaceWriteLock(mainTools) && effectiveWorkspacePaths.length > 0;
			const outcome = mainNeedsWriteLock
				? await writeQueue.runExclusive(effectiveWorkspacePaths, signal, executeMainTurn)
				: await executeMainTurn();

			const latestText = input.store.getTaskRun(run.id)?.outputText ?? "";
			const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;

			if (signal.aborted || outcome.status === "cancelled") {
				const updated = input.store.transitionTaskRunStatus(run.id, "cancelled", {
					outputText: finalOutput,
					actualModel: outcome.actualModel,
				});
				mainRuns.push(updated);
				finalReply = updated.outputText;
				input.store.events.suppressPendingWakeups(input.projectId, "main");
				await scheduler.drain();
				input.store.events.suppressPendingWakeups(input.projectId, "main");
				break;
			}
			if (enteredWaitingHuman || outcome.status === "waiting_human") {
				if (!enteredWaitingHuman) {
					waitingHuman = true;
					input.store.transitionTaskRunStatus(run.id, "waiting_human", {
						outputText: finalOutput,
						actualModel: outcome.actualModel,
					});
				}
				const updated = input.store.getTaskRun(run.id) ?? run;
				mainRuns.push(updated);
				finalReply = updated.outputText;
				break;
			}
			if (outcome.status === "failed") {
				const updated = input.store.transitionTaskRunStatus(run.id, "failed", {
					errorMessage: outcome.errorMessage ?? "Main Agent 执行失败",
					outputText: finalOutput,
					actualModel: outcome.actualModel,
				});
				mainRuns.push(updated);
				finalReply = updated.outputText;
				break;
			}

			const completedRun = input.store.transitionTaskRunStatus(run.id, "completed", {
				outputText: finalOutput,
				actualModel: outcome.actualModel,
			});
			mainRuns.push(completedRun);
			finalReply = completedRun.outputText;

			// Ack the settled events consumed by this Main round monotonically.
			// Adopt path: copy batch space_docs onto this「汇总」card when Main did not write its own.
			if (pendingBatch.length > 0) {
				promoteAdoptedSpaceDocsIfNeeded(input.store, run.id, pendingBatch);
				const withArtifacts = input.store.getTaskRun(run.id);
				if (withArtifacts) {
					mainRuns[mainRuns.length - 1] = withArtifacts;
					finalReply = withArtifacts.outputText;
				}
				const maxSeq = pendingBatch[pendingBatch.length - 1]!.seq;
				input.store.events.ackConsumerOffset(input.projectId, "main", maxSeq);
				pendingBatch = [];
			}

			if (!roundDispatchedSubagent) {
				// Check if any newly settled wakeable events arrived while Main was busy; otherwise finish.
				const lateBatch = input.store.events.listUnconsumedEvents(input.projectId, "main", { onlyWakeable: true });
				if (lateBatch.length === 0) break;
				pendingBatch = lateBatch;
				nextPrompt = formatSettledBatchPrompt(pendingBatch);
				continue;
			}

			// Wait for all dispatched/queued subagents to settle, then wake Main in ONE single aggregated batch.
			await scheduler.drain();
			if (signal.aborted) {
				input.store.events.suppressPendingWakeups(input.projectId, "main");
				break;
			}

			pendingBatch = input.store.events.listUnconsumedEvents(input.projectId, "main", { onlyWakeable: true });
			if (pendingBatch.length === 0) break;
			nextPrompt = formatSettledBatchPrompt(pendingBatch);
		}
	} finally {
		input.signal?.removeEventListener("abort", onExternalAbort);
	}

	return {
		mainRuns,
		allRuns: input.store.listTaskRuns(input.projectId),
		boardPosts: input.store.listBoardPosts(input.projectId),
		finalReply,
		usedSubagents,
		circuitBroken: scheduler.stats.circuitBroken,
		cancelled: signal.aborted,
		waitingHuman,
	};
}

/**
 * Runs an idle direct user follow-up on a named subagent tab (`triggerSource = "user_direct_subagent"`).
 * Uses the subagent's own Pi `--session` and profile tools, and NEVER publishes `task.settled` to Main.
 */
export async function runDirectSubagentTurn(input: {
	store: UnifiedRunStore;
	projectId: string;
	chatId: string;
	instanceName: string;
	initiatorUserId: string;
	orgId?: string | null;
	userPrompt: string;
	images?: ImageContent[];
	executor: UnifiedTurnExecutor;
	signal?: AbortSignal;
	workspacePaths?: string[];
	fileProfiles?: RunUnifiedTurnInput["fileProfiles"];
	writeQueue?: WorkspaceWriteQueue;
	spaceToolsFactory?: RunUnifiedTurnInput["spaceToolsFactory"];
	registerSteerHandle?: (handle: ActiveWorkerSteerHandle) => () => void;
}): Promise<UnifiedTaskRunRecord> {
	const access = input.store.checkProjectAccess({
		projectId: input.projectId,
		userId: input.initiatorUserId,
		orgId: input.orgId,
		mode: "execute",
	});
	if (!access.allowed) {
		throw new Error(access.reason);
	}

	const member = input.store.getBoardMember(input.projectId, input.instanceName);
	if (!member) {
		throw new Error(`未找到子代理实例：${input.instanceName}`);
	}
	const storedProfile = input.store.getAgentProfileByName(member.profileName);
	const fileProfile = storedProfile ? undefined : input.fileProfiles?.find((item) => item.name === member.profileName);
	const profile = storedProfile ?? fileProfile;
	const rolePrompt = profile
		? undefined
		: resolveEnabledPluginAgent(defaultPiSkillsRoot(), member.profileName)?.systemPrompt;
	const sessionFile = member.piSessionFile ?? `/tmp/unified-sessions/${input.projectId}-${member.instanceName}.jsonl`;
	if (!member.piSessionFile) {
		input.store.updateMemberSessionFile(input.projectId, member.instanceName, sessionFile);
	}

	const run = input.store.createTaskRun({
		chatId: input.chatId,
		projectId: input.projectId,
		parentRunId: null,
		instanceName: member.instanceName,
		profileId: member.profileId,
		tools: member.tools,
		initiatorUserId: input.initiatorUserId,
		title: input.userPrompt.trim().slice(0, 80),
		promptText: input.userPrompt,
		rolePrompt,
		triggerSource: "user_direct_subagent",
		requestedModel: member.assignedModel,
		piSessionFile: sessionFile,
	});

	const controller = new AbortController();
	const onExternalAbort = () => controller.abort(input.signal?.reason);
	if (input.signal) {
		if (input.signal.aborted) controller.abort(input.signal.reason);
		else input.signal.addEventListener("abort", onExternalAbort, { once: true });
	}
	const signal = controller.signal;
	const writeQueue = input.writeQueue ?? new WorkspaceWriteQueue();
	const subSystemPrompt = buildUnifiedSystemPrompt({
		role: "subagent",
		subagentProfile: profile ?? undefined,
		rolePrompt: profile ? undefined : run.rolePrompt,
	});

	const toolHandler = new SubagentToolHandler(input.store);
	const subagentTools: UnifiedTurnTools = {
		defineSubagent: (args) =>
			toolHandler.defineSubagent(
				{
					projectId: input.projectId,
					authorName: member.instanceName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId: run.id,
				},
				args,
			),
		invokeSubagent: (args) =>
			toolHandler.invokeSubagent(
				{
					projectId: input.projectId,
					authorName: member.instanceName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId: run.id,
				},
				args,
			),
		reportArtifacts: (args) =>
			toolHandler.reportArtifacts(
				{
					projectId: input.projectId,
					authorName: member.instanceName,
					initiatorUserId: input.initiatorUserId,
					orgId: input.orgId,
					activeRunId: run.id,
				},
				args,
			),
	};

	const execBody = async () => {
		input.store.transitionTaskRunStatus(run.id, "running");
		const outcome = await input.executor({
			run: input.store.getTaskRun(run.id) ?? run,
			role: "subagent",
			instanceName: member.instanceName,
			tools: member.tools,
			systemPrompt: subSystemPrompt,
			prompt: input.userPrompt,
			images: input.images,
			signal,
			emitTextDelta: (delta) => input.store.appendTaskRunOutputText(run.id, delta),
			emitToolCard: (card) => input.store.appendToolCard(run.id, card),
			subagentTools,
			spaceTools: input.spaceToolsFactory?.({
				role: "subagent",
				instanceName: member.instanceName,
				tools: member.tools,
				activeRunId: run.id,
			}),
			markWaitingHuman: () => {
				throw new Error("子 Agent 禁止直接进入 waiting_human");
			},
			registerSteerHandle: input.registerSteerHandle,
		});

		const latestText = input.store.getTaskRun(run.id)?.outputText ?? "";
		const finalOutput = outcome.finalText !== undefined ? outcome.finalText : latestText;
		const terminal =
			signal.aborted || outcome.status === "cancelled"
				? "cancelled"
				: outcome.status === "failed"
					? "failed"
					: "completed";
		// settleTaskRunWithEvent sees triggerSource === "user_direct_subagent" and does NOT publish task.settled to Main.
		return input.store.settleTaskRunWithEvent(run.id, terminal, {
			outputText: finalOutput,
			errorMessage: terminal === "failed" ? (outcome.errorMessage ?? "子成员执行失败") : null,
			actualModel: outcome.actualModel,
		}).run;
	};

	try {
		const needsWriteLock = requiresWorkspaceWriteLock(member.tools) && (input.workspacePaths?.length ?? 0) > 0;
		return needsWriteLock ? await writeQueue.runExclusive(input.workspacePaths!, signal, execBody) : await execBody();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const terminal = signal.aborted ? "cancelled" : "failed";
		return input.store.settleTaskRunWithEvent(run.id, terminal, {
			errorMessage: terminal === "failed" ? message : null,
		}).run;
	} finally {
		input.signal?.removeEventListener("abort", onExternalAbort);
	}
}
