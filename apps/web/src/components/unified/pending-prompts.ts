import type { UnifiedTaskRunDto } from "../../api/unified.ts";
import { shouldShowUserPromptBubble } from "./unified-task-run-card.ts";

/** A prompt the user just sent, shown before (or instead of) the TaskRun that will carry it. */
export interface PendingPrompt {
	id: string;
	chatId: string;
	/** Agent tab it was sent from; repo-chat subagent tabs share Main's chat id. */
	instanceName: string;
	text: string;
	sentAt: string;
	/** Runs already visible at send time; a new user-triggered run outside this set takes over the bubble. */
	baselineRunIds: readonly string[];
	/** Steered into a running turn: no run will carry it, so it stays for the session. */
	steered: boolean;
}

export type TranscriptItem = { kind: "run"; run: UnifiedTaskRunDto } | { kind: "prompt"; prompt: PendingPrompt };

/** `runs` must be all runs of the chat (every tab), so a takeover on Main is seen from any tab. */
export function visiblePendingPrompts(
	pending: readonly PendingPrompt[],
	chatId: string | null,
	instanceName: string,
	runs: readonly UnifiedTaskRunDto[],
): PendingPrompt[] {
	return pending.filter((p) => {
		if (p.chatId !== chatId || p.instanceName !== instanceName) return false;
		if (p.steered) return true;
		const baseline = new Set(p.baselineRunIds);
		return !runs.some((run) => !baseline.has(run.id) && shouldShowUserPromptBubble(run));
	});
}

/** Places each prompt before the first run that started after it was sent. */
export function mergeTranscript(
	runs: readonly UnifiedTaskRunDto[],
	prompts: readonly PendingPrompt[],
): TranscriptItem[] {
	const ordered = [...prompts].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
	const items: TranscriptItem[] = [];
	let next = 0;
	for (const run of runs) {
		const runAt = run.startedAt ?? run.createdAt;
		while (next < ordered.length && runAt && ordered[next]!.sentAt < runAt) {
			items.push({ kind: "prompt", prompt: ordered[next]! });
			next += 1;
		}
		items.push({ kind: "run", run });
	}
	for (; next < ordered.length; next += 1) items.push({ kind: "prompt", prompt: ordered[next]! });
	return items;
}
