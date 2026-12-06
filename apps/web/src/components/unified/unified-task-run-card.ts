import type { TaskRunToolCard, TaskRunTriggerSource } from "@pa/contracts";
import type { UnifiedTaskRunDto } from "../../api/unified.ts";

export type RunBodySegment = { kind: "text"; start: number; text: string } | { kind: "card"; card: TaskRunToolCard };

/** Running run created from SSE before the next reload; carries title/triggerSource so the user bubble shows at once. */
export function liveRunPlaceholder(ev: {
	runId: string;
	chatId: string;
	projectId: string | null;
	instanceName: string;
	title?: string;
	promptText?: string;
	triggerSource?: TaskRunTriggerSource;
	outputText?: string;
}): UnifiedTaskRunDto {
	const now = new Date().toISOString();
	return {
		id: ev.runId,
		chatId: ev.chatId,
		projectId: ev.projectId,
		parentRunId: null,
		instanceName: ev.instanceName,
		profileId: null,
		tools: [],
		status: "running",
		initiatorUserId: "",
		triggerPostNo: null,
		requestedModel: null,
		actualModel: null,
		piSessionFile: null,
		errorMessage: null,
		startedAt: now,
		endedAt: null,
		createdAt: now,
		outputText: ev.outputText ?? "",
		title: ev.title,
		...(ev.promptText ? { promptText: ev.promptText } : {}),
		triggerSource: ev.triggerSource,
	};
}

/** Applies SSE `unified_chat_started`: marks a known run running or appends a placeholder. */
export function markRunStarted(
	runs: UnifiedTaskRunDto[],
	ev: Parameters<typeof liveRunPlaceholder>[0],
): UnifiedTaskRunDto[] {
	if (!runs.some((r) => r.id === ev.runId)) return [...runs, liveRunPlaceholder(ev)];
	return runs.map((r) =>
		r.id === ev.runId
			? {
					...r,
					status: "running",
					title: r.title || ev.title,
					promptText: r.promptText ?? ev.promptText,
					triggerSource: r.triggerSource ?? ev.triggerSource,
				}
			: r,
	);
}

/** Appends a live tool card to its run once (SSE `unified_chat_tool_card`). */
export function appendRunToolCard<R extends Pick<UnifiedTaskRunDto, "id" | "toolCards">>(
	runs: R[],
	runId: string,
	card: TaskRunToolCard,
): R[] {
	return runs.map((r) =>
		r.id !== runId || (r.toolCards ?? []).some((c) => c.toolCallId === card.toolCallId)
			? r
			: { ...r, toolCards: [...(r.toolCards ?? []), card] },
	);
}

/** Splits a run's reply text at each card's `textOffset` so cards render where they happened. */
export function splitByAskCards(outputText: string, cards: readonly TaskRunToolCard[]): RunBodySegment[] {
	const ordered = cards
		.map((card, index) => ({
			card,
			index,
			at: Math.min(Math.max(card.textOffset ?? outputText.length, 0), outputText.length),
		}))
		.sort((a, b) => a.at - b.at || a.index - b.index);
	const segments: RunBodySegment[] = [];
	let cursor = 0;
	for (const { card, at } of ordered) {
		const text = outputText.slice(cursor, at);
		if (text.trim()) segments.push({ kind: "text", start: cursor, text });
		segments.push({ kind: "card", card });
		cursor = at;
	}
	const rest = outputText.slice(cursor);
	if (rest.trim()) segments.push({ kind: "text", start: cursor, text: rest });
	return segments;
}

/** Fixed Main aggregation title — not a user prompt bubble. */
export const MAIN_AGGREGATION_TITLE = "汇总子代理结果";

export function shouldShowUserPromptBubble(run: Pick<UnifiedTaskRunDto, "triggerSource" | "title">): boolean {
	if (run.triggerSource !== "user_main" && run.triggerSource !== "user_direct_subagent") return false;
	const title = run.title?.trim();
	if (!title || title === MAIN_AGGREGATION_TITLE) return false;
	return true;
}
