/** Conversation-round filtering and delegation ordinals for the board tab (P-0917 slice A). */
import type { BoardPostSummaryDto, MatterMessageDto } from "../api.ts";
import { stripMarkdownFormatting } from "./formatters.ts";

export type BoardRoundFilterId = "all" | "unconfirmed" | `turn:${string}`;

export interface BoardRoundOption {
	id: BoardRoundFilterId;
	label: string;
}

const ROUND_TIME = new Intl.DateTimeFormat("zh-CN", {
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
});

export function formatRoundTime(iso: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? iso : ROUND_TIME.format(date);
}

/** Short label for a user turn, reused by the round selector. */
export function describeTurn(message: Pick<MatterMessageDto, "content">): string {
	const preview = stripMarkdownFormatting(message.content).replace(/\s+/g, " ").trim();
	const label = preview.length > 52 ? `${preview.slice(0, 52)}…` : preview;
	return label || "附件消息";
}

/**
 * The conversation round a post belongs to. Mirrored Lead records keep the originating user message in
 * `sourceMetadata`; posts without it are the explicit 「轮次未确认」 bucket, never silently dropped.
 */
export function boardPostTurnId(post: Pick<BoardPostSummaryDto, "sourceMetadata">): string | null {
	const raw = post.sourceMetadata?.sourceUserMessageId;
	return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Only show turns with attributed posts, retaining an explicitly selected pending turn. */
export function buildBoardRoundOptions(
	userMessages: readonly MatterMessageDto[],
	posts: readonly Pick<BoardPostSummaryDto, "sourceMetadata">[],
	selected: BoardRoundFilterId = "all",
): BoardRoundOption[] {
	const turnIds = new Set(posts.map(boardPostTurnId).filter((id): id is string => id !== null));
	if (selected.startsWith("turn:")) turnIds.add(selected.slice("turn:".length));
	const turns = userMessages.filter((message) => message.senderType === "user" && turnIds.has(message.id));
	const options: BoardRoundOption[] = [{ id: "all", label: "全部轮次" }];
	for (const turn of [...turns].reverse()) {
		options.push({ id: `turn:${turn.id}`, label: `${formatRoundTime(turn.createdAt)} · ${describeTurn(turn)}` });
	}
	options.push({ id: "unconfirmed", label: "轮次未确认" });
	return options;
}

export function matchesBoardRound(
	post: Pick<BoardPostSummaryDto, "sourceMetadata">,
	filter: BoardRoundFilterId,
): boolean {
	if (filter === "all") return true;
	const turnId = boardPostTurnId(post);
	return filter === "unconfirmed" ? turnId === null : turnId === filter.slice("turn:".length);
}

/**
 * Secondary label for a mirrored delegation record: the delegation ordinal inside its round. It is a
 * display-only ordinal and must never be rendered as a `#N` reference — `#N` always means `postNo`.
 */
export function delegationOrdinalLabel(
	post: Pick<BoardPostSummaryDto, "sourceMessageId" | "sourceMetadata">,
): string | null {
	if (!post.sourceMessageId) return null;
	const raw = post.sourceMetadata?.delegationNumber;
	if (typeof raw !== "number" || !Number.isInteger(raw) || raw <= 0) return null;
	return `本轮第 ${raw} 次委托`;
}
