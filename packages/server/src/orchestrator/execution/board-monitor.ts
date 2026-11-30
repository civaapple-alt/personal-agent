import type { BoardPostRecord, MatterEventRecord } from "../../storage/repos/board-repo.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { Matter, WorkspaceLink } from "../../storage/types.ts";
import type { MatterRun } from "../types.ts";
import type { BoardRunState } from "./board-run-state.ts";
import { abortableDelay } from "./board-runner-utils.ts";

interface BoardMonitorOptions {
	store: PersonalAgentStore;
	matter: Matter;
	workspace: WorkspaceLink | null;
	effectiveOrgId: string | null;
	run: MatterRun;
	state: BoardRunState;
	silenceThresholdMs: number;
	emitEvent: (event: MatterEventRecord) => void;
	routePostCreated: (post: BoardPostRecord) => void;
}

/** Creates the Board's single nudge/escalation path for unresolved targets. */
export function createBoardMonitor(options: BoardMonitorOptions) {
	const { store, matter, workspace, effectiveOrgId, run, state, silenceThresholdMs, emitEvent, routePostCreated } =
		options;

	return async (): Promise<boolean> => {
		const elapsed = Date.now() - state.lastActivityAt;
		if (elapsed < silenceThresholdMs) {
			const delayResult = await abortableDelay(silenceThresholdMs - elapsed, run.controller.signal);
			if (delayResult === "aborted") return false;
		}
		if (run.cancelled || run.controller.signal.aborted || state.pausedForHuman) return false;
		if (state.wakeQueue.length > 0 || state.activeWorkers.size > 0) return true;
		if (state.unresolvedTargets.size === 0) return false;

		const stalledId = [...state.unresolvedTargets][0]!;
		const nextNudge = (state.nudgeCounts.get(stalledId) ?? 0) + 1;
		state.nudgeCounts.set(stalledId, nextNudge);

		const alertEvent = store.appendEvent({
			matterId: matter.id,
			runId: run.userMessageId || "board",
			agentId: stalledId,
			eventType: "monitor_alert",
			payload: {
				targetAgentId: stalledId,
				nudgeCount: nextNudge,
				silenceThresholdMs,
				reason: nextNudge <= 2 ? "silent_stall_nudge" : "silent_stall_escalate",
			},
		});
		emitEvent(alertEvent);

		if (nextNudge <= 2) {
			const nudgePost = store.createBoardPost({
				matterId: matter.id,
				authorType: "monitor",
				authorId: "monitor",
				kind: "progress",
				mentions: [stalledId],
				summary: `@monitor 提醒 @${stalledId}：已静默超过阈值，请补充进度、发起 handoff 或说明阻塞原因（第 ${nextNudge} 次）。`,
				body: "",
				orgId: effectiveOrgId,
				workspaceId: workspace?.id ?? null,
			});
			routePostCreated(nudgePost);
			return true;
		}

		state.unresolvedTargets.delete(stalledId);
		const escalatePost = store.createBoardPost({
			matterId: matter.id,
			authorType: "monitor",
			authorId: "monitor",
			kind: "escalate",
			mentions: ["coordinator"],
			summary: `@monitor 升级告警：@${stalledId} 连续 ${nextNudge - 1} 次催促未交接，请 @coordinator 介入重新分工或接管。`,
			body: "",
			orgId: effectiveOrgId,
			workspaceId: workspace?.id ?? null,
		});
		routePostCreated(escalatePost);
		return true;
	};
}
