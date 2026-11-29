/** Pure projection of actual-model evidence (`runtime_ready`) into per-card display rows (P-0919 S1). */
import type { MatterModelNextConfigDto, MatterModelRunDto, ModelConfigSource } from "@pa/contracts/model-runs";
import { formatRoundTime } from "./boardRounds.ts";

/**
 * The only SSE event that can add a model record is a worker startup (`runtime_ready`, mirrored as
 * `capability_ready`); tool and turn events never change the projection.
 */
export function shouldRefreshModelRunsForEvent(
	event: { matterId: string; eventType: string },
	currentMatterId: string | null,
): boolean {
	return Boolean(currentMatterId) && event.matterId === currentMatterId && event.eventType === "capability_ready";
}

/** How many runs per owner the card shows inside its expandable history. */
export const MODEL_HISTORY_LIMIT = 5;

export interface ModelRunOwnerKey {
	ownerKind: MatterModelRunDto["ownerKind"];
	ownerId: string;
}

export interface ModelRunLine {
	provider: string;
	model: string;
	/** `null` renders as 「未标注」 instead of inventing a level. */
	thinkingLevel: string | null;
}

export interface ModelRunHistoryEntry extends ModelRunLine {
	createdAt: string;
	sourceUserMessageId: string | null;
	turnLabel: string | null;
	/** True when this run belongs to the currently running turn. */
	isActiveTurn: boolean;
}

export interface ModelRunSummary {
	/** Label for the headline value: 「本轮实际」 only for the active run, otherwise 「最近实际」. */
	headlineLabel: "本轮实际" | "最近实际";
	latest: ModelRunLine;
	/* Turn context for the headline value, when the record carries a turn. */
	latestTurnLabel: string | null;
	latestAt: string;
	history: ModelRunHistoryEntry[];
	/** Runs beyond `MODEL_HISTORY_LIMIT` that the card does not render. */
	hiddenHistoryCount: number;
}

export function formatModelLine(line: ModelRunLine): string {
	return `${line.provider} / ${line.model} · ${line.thinkingLevel ?? "未标注思考等级"}`;
}

/** Runs are keyed by Board agent when present, otherwise by the member that ran the worker. */
export function groupModelRunsByOwner(runs: readonly MatterModelRunDto[]): Map<string, MatterModelRunDto[]> {
	const grouped = new Map<string, MatterModelRunDto[]>();
	for (const run of runs) {
		const key = `${run.ownerKind}:${run.ownerId}`;
		const list = grouped.get(key);
		if (list) list.push(run);
		else grouped.set(key, [run]);
	}
	return grouped;
}

export function modelRunOwnerKey(owner: ModelRunOwnerKey): string {
	return `${owner.ownerKind}:${owner.ownerId}`;
}

/** Turn label resolver: reuses the board round wording so the card and the board agree. */
export type TurnLabelResolver = (turnId: string) => string | null;

/**
 * Builds the card summary for one owner. Returns `null` when the owner has no runtime evidence at all, so
 * callers render 「尚未记录实际模型」 rather than a value derived from the current configuration.
 */
export function summarizeOwnerModelRuns(input: {
	runs: readonly MatterModelRunDto[];
	ownerKind: MatterModelRunDto["ownerKind"];
	ownerId: string;
	activeTurnId: string | null;
	turnLabel?: TurnLabelResolver;
}): ModelRunSummary | null {
	const ownerRuns = groupModelRunsByOwner(input.runs).get(modelRunOwnerKey(input)) ?? [];
	if (ownerRuns.length === 0) return null;
	const newestFirst = [...ownerRuns].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
	const latest = newestFirst[0];
	if (!latest) return null;
	const latestIsActive = Boolean(input.activeTurnId && latest.sourceUserMessageId === input.activeTurnId);
	const toEntry = (run: MatterModelRunDto): ModelRunHistoryEntry => ({
		provider: run.provider,
		model: run.model,
		thinkingLevel: run.thinkingLevel,
		createdAt: run.createdAt,
		sourceUserMessageId: run.sourceUserMessageId,
		turnLabel: run.sourceUserMessageId ? (input.turnLabel?.(run.sourceUserMessageId) ?? null) : null,
		isActiveTurn: Boolean(input.activeTurnId && run.sourceUserMessageId === input.activeTurnId),
	});
	return {
		headlineLabel: latestIsActive ? "本轮实际" : "最近实际",
		latest: {
			provider: latest.provider,
			model: latest.model,
			thinkingLevel: latest.thinkingLevel,
		},
		latestTurnLabel: latest.sourceUserMessageId ? (input.turnLabel?.(latest.sourceUserMessageId) ?? null) : null,
		latestAt: latest.createdAt,
		history: newestFirst.slice(0, MODEL_HISTORY_LIMIT).map(toEntry),
		hiddenHistoryCount: Math.max(0, ownerRuns.length - MODEL_HISTORY_LIMIT),
	};
}

/** Turn label used by cards: `MM-DD HH:mm · 摘要` derived from the matter's user messages. */
export function buildTurnLabelResolver(
	messages: ReadonlyArray<{ id: string; senderType: string; content: string; createdAt: string }>,
	describe: (message: { content: string }) => string,
): TurnLabelResolver {
	const byId = new Map(
		messages
			.filter((message) => message.senderType === "user")
			.map((message) => [message.id, `${formatRoundTime(message.createdAt)} · ${describe(message)}`] as const),
	);
	return (turnId) => byId.get(turnId) ?? null;
}

export const MODEL_CONFIG_SOURCE_LABELS: Record<ModelConfigSource, string> = {
	board: "Board 覆盖",
	matter: "事项覆盖",
	org: "组织覆盖",
	platform: "平台默认",
	pi: "Pi 默认",
};

export interface NextConfigurationRow {
	source: ModelConfigSource;
	sourceLabel: string;
	/** `provider / model`, or a plain statement when Pi decides and no default model is known. */
	modelLabel: string;
	thinkingLevel: string | null;
	thinkingLevelInherited: boolean;
}

function nextModelLabel(next: MatterModelNextConfigDto): string {
	if (!next.provider || !next.model) return "由 Pi 当前默认模型决定";
	return `${next.provider} / ${next.model}`;
}

/**
 * Builds the 「下次执行」 row. It is hidden when the next selection is indistinguishable from the latest
 * actual run, so a card never shows the same configuration twice; with no actual evidence the row is the
 * only thing shown and the card states that nothing has run yet.
 */
export function buildNextConfigurationRow(
	nextForOwner: MatterModelNextConfigDto | undefined,
	latestActual: ModelRunLine | null,
): NextConfigurationRow | null {
	if (!nextForOwner) return null;
	const provider = nextForOwner.provider;
	const model = nextForOwner.model;
	if (latestActual && provider && model) {
		const sameModel = latestActual.provider === provider && latestActual.model === model;
		const sameLevel =
			nextForOwner.thinkingLevel === null || nextForOwner.thinkingLevel === latestActual.thinkingLevel;
		if (sameModel && sameLevel) return null;
	}
	return {
		source: nextForOwner.source,
		sourceLabel: MODEL_CONFIG_SOURCE_LABELS[nextForOwner.source],
		modelLabel: nextModelLabel(nextForOwner),
		thinkingLevel: nextForOwner.thinkingLevel,
		thinkingLevelInherited: nextForOwner.thinkingLevelInherited,
	};
}

/** Indexes the payload's next-configuration entries by the same owner key used for runs. */
export function indexNextConfigurations(
	entries: readonly MatterModelNextConfigDto[],
): Map<string, MatterModelNextConfigDto> {
	return new Map(entries.map((entry) => [modelRunOwnerKey(entry), entry] as const));
}

export function formatNextConfigurationLine(row: NextConfigurationRow): string {
	const level = row.thinkingLevel
		? `${row.thinkingLevel}${row.thinkingLevelInherited ? "（Pi 默认）" : ""}`
		: "思考等级未指定";
	return `${row.sourceLabel} · ${row.modelLabel} · ${level}`;
}
