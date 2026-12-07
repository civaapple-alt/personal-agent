import { isTaskRunTerminal, type TaskRunStatus, type TaskRunToolCard, type TaskRunTriggerSource } from "@pa/contracts";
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
	roleDescription?: string;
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
		...(ev.roleDescription ? { roleDescription: ev.roleDescription } : {}),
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
					roleDescription: r.roleDescription ?? ev.roleDescription,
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

function trimmedStrings(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []));
}

function formatDiagramCard(args: Record<string, unknown>): string | null {
	const mermaid = typeof args.mermaid === "string" ? args.mermaid.trim() : "";
	if (!mermaid) return null;
	const title = typeof args.title === "string" ? args.title.trim() : "";
	const fence = `\`\`\`mermaid\n${mermaid}\n\`\`\``;
	return title ? `${title}\n\n${fence}` : fence;
}

function formatComparisonCard(args: Record<string, unknown>): string | null {
	if (!Array.isArray(args.options)) return null;
	const blocks: string[] = [];
	for (const entry of args.options) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const item = entry as Record<string, unknown>;
		const name = typeof item.name === "string" ? item.name.trim() : "";
		if (!name) continue;
		const lines = [`### ${item.recommended === true ? `${name} · 推荐` : name}`];
		if (typeof item.description === "string" && item.description.trim()) lines.push(item.description.trim());
		for (const pro of trimmedStrings(item.pros)) lines.push(`+ ${pro}`);
		for (const con of trimmedStrings(item.cons)) lines.push(`− ${con}`);
		const mermaid = typeof item.mermaid === "string" ? item.mermaid.trim() : "";
		if (mermaid) lines.push("", "```mermaid", mermaid, "```");
		blocks.push(lines.join("\n"));
	}
	if (blocks.length === 0) return null;
	const title = typeof args.title === "string" ? args.title.trim() : "";
	return title ? `${title}\n\n${blocks.join("\n\n")}` : blocks.join("\n\n");
}

/** Text form of visualize diagrams and comparisons. Other tool cards stay out of the clipboard. */
export function formatReplyVisuals(cards: readonly TaskRunToolCard[] | undefined): string {
	const parts: string[] = [];
	for (const card of cards ?? []) {
		if (card.toolName !== "visualize") continue;
		const formatted =
			card.args.type === "diagram"
				? formatDiagramCard(card.args)
				: card.args.type === "comparison"
					? formatComparisonCard(card.args)
					: null;
		if (formatted) parts.push(formatted);
	}
	return parts.join("\n\n");
}

/**
 * Markdown source of a finished agent reply, including visualize diagrams and comparisons.
 * Open runs are omitted so a still-streaming body is not copied as the final reply.
 * Returns null when both the prose and the visuals are empty.
 */
export function copyableAgentReply(run: {
	status: TaskRunStatus;
	outputText: string;
	toolCards?: readonly TaskRunToolCard[];
}): string | null {
	if (!isTaskRunTerminal(run.status)) return null;
	const text = [run.outputText.trim(), formatReplyVisuals(run.toolCards)]
		.filter((part) => part.length > 0)
		.join("\n\n");
	return text.length > 0 ? text : null;
}

/** Fixed Main aggregation title — not a user prompt bubble. */
export const MAIN_AGGREGATION_TITLE = "汇总子代理结果";

/** Role line and full assignment shown on a subagent tab. Main keeps the short title only. */
export function subagentAssignment(
	run: Pick<UnifiedTaskRunDto, "triggerSource" | "title" | "promptText" | "roleDescription">,
): { description: string; task: string } | null {
	if (run.triggerSource !== "main_delegation") return null;
	const description = run.roleDescription?.trim() ?? "";
	const task = (run.promptText || run.title || "").trim();
	if (!description && !task) return null;
	return { description, task };
}

export function shouldShowUserPromptBubble(run: Pick<UnifiedTaskRunDto, "triggerSource" | "title">): boolean {
	if (run.triggerSource !== "user_main" && run.triggerSource !== "user_direct_subagent") return false;
	const title = run.title?.trim();
	if (!title || title === MAIN_AGGREGATION_TITLE) return false;
	return true;
}
