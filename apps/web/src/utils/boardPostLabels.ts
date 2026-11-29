/** Mode-aware wording for board post kinds: Board runs use Board terms, Lead delegation mirrors use delegation terms. */
import type { BoardPostKind, BoardPostSummaryDto, MatterCollaborationMode } from "../api.ts";

export type BoardPostSource = "board" | "lead_mirror";

export interface BoardPostLabel {
	kindLabel: string;
	source: BoardPostSource;
	sourceLabel: string | null;
}

const BOARD_KIND_LABELS: Record<BoardPostKind, string> = {
	assign: "分派",
	progress: "进展",
	handoff: "交接",
	verify_pass: "验收通过",
	verify_rework: "验收打回",
	escalate: "升级",
	clarification: "澄清",
	summary: "总结",
};

const LEAD_KIND_LABELS: Record<BoardPostKind, string> = {
	assign: "委托",
	progress: "进展",
	handoff: "回传",
	verify_pass: "核查通过",
	verify_rework: "核查打回",
	escalate: "升级",
	clarification: "澄清",
	summary: "总结",
};

/**
 * A Lead delegation mirror always carries `sourceMessageId` because it is projected from an
 * `internal_collab` message; genuine Board posts are written directly and leave it null.
 */
export function isLeadDelegationMirror(post: Pick<BoardPostSummaryDto, "sourceMessageId">): boolean {
	return typeof post.sourceMessageId === "string" && post.sourceMessageId.length > 0;
}

export function boardPostSource(post: Pick<BoardPostSummaryDto, "sourceMessageId">): BoardPostSource {
	return isLeadDelegationMirror(post) ? "lead_mirror" : "board";
}

export function boardKindLabel(kind: BoardPostKind): string {
	return BOARD_KIND_LABELS[kind];
}

export function leadKindLabel(kind: BoardPostKind): string {
	return LEAD_KIND_LABELS[kind];
}

/** The label a single kind renders with, given where the record came from and the current mode. */
export function boardKindLabelFor(kind: BoardPostKind, source: BoardPostSource, mode: MatterCollaborationMode): string {
	return source === "lead_mirror" && mode !== "board" ? leadKindLabel(kind) : boardKindLabel(kind);
}

/**
 * Board posts keep Board wording in every mode; only Lead mirrors switch to delegation wording,
 * and only in Lead mode so Board mode renders exactly as before.
 */
export function projectBoardPostLabel(
	post: Pick<BoardPostSummaryDto, "kind" | "sourceMessageId">,
	mode: MatterCollaborationMode,
): BoardPostLabel {
	const source = boardPostSource(post);
	return {
		kindLabel: boardKindLabelFor(post.kind, source, mode),
		source,
		sourceLabel: source === "lead_mirror" && mode !== "board" ? "Lead 委托记录" : null,
	};
}

export type BoardPostKindFilterId = "all" | `${BoardPostSource}:${BoardPostKind}` | BoardPostKind;

export interface BoardPostKindFilter {
	id: BoardPostKindFilterId;
	label: string;
	kind: BoardPostKind | "all";
	/** Set when the chip narrows to one record origin, so it only selects cards using this exact label. */
	source?: BoardPostSource;
}

const KIND_ORDER: readonly BoardPostKind[] = [
	"assign",
	"progress",
	"handoff",
	"verify_pass",
	"verify_rework",
	"escalate",
	"clarification",
	"summary",
];

/**
 * Derives filter chips from the labels the current cards actually show. A matter switched from Board to
 * Lead keeps real Board records, so one kind can carry both wordings; the chips then split by origin
 * instead of offering 「委托」 for 分派 cards.
 */
export function buildBoardKindFilters(
	posts: readonly Pick<BoardPostSummaryDto, "kind" | "sourceMessageId">[],
	mode: MatterCollaborationMode,
): BoardPostKindFilter[] {
	const filters: BoardPostKindFilter[] = [{ id: "all", label: "全部", kind: "all" }];
	for (const kind of KIND_ORDER) {
		const hasMirror = posts.some((post) => post.kind === kind && boardPostSource(post) === "lead_mirror");
		const hasBoard = posts.some((post) => post.kind === kind && boardPostSource(post) === "board");
		if (!hasMirror && !hasBoard) continue;
		const mirrorLabel = boardKindLabelFor(kind, "lead_mirror", mode);
		const boardLabel = boardKindLabelFor(kind, "board", mode);
		const merged = hasMirror && hasBoard && mirrorLabel === boardLabel;
		if (hasMirror) {
			filters.push(
				merged
					? { id: kind, label: mirrorLabel, kind }
					: { id: `lead_mirror:${kind}`, label: mirrorLabel, kind, source: "lead_mirror" },
			);
		}
		if (hasBoard && !merged) {
			filters.push({ id: `board:${kind}`, label: boardLabel, kind, source: "board" });
		}
	}
	return filters;
}
