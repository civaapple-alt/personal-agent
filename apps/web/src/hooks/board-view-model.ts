import type { BoardMemberDto, BoardMemberStatus, BoardPostKind, BoardPostSummaryDto } from "../api.ts";
import { type BoardPostSource, boardPostSource } from "../utils/boardPostLabels.ts";
import { type BoardRoundFilterId, matchesBoardRound } from "../utils/boardRounds.ts";

export interface BoardMemberGroup {
	status: BoardMemberStatus;
	label: string;
	members: BoardMemberDto[];
}

export interface BoardStatusSummary {
	working: number;
	waiting: number;
	blockedHuman: number;
	stopped: number;
	retired: number;
	total: number;
	label: string;
	tone: "working" | "blocked" | "idle";
}

const STATUS_GROUP_ORDER: ReadonlyArray<{ status: BoardMemberStatus; label: string }> = [
	{ status: "working", label: "执行中" },
	{ status: "blocked_human", label: "待人工确认" },
	{ status: "waiting", label: "待命" },
	{ status: "stopped", label: "已暂停" },
	{ status: "retired", label: "已退场" },
];

/** Summarizes live board member counts into a compact status pill label and semantic tone. */
export function summarizeBoardStatus(members: readonly BoardMemberDto[], postCount: number): BoardStatusSummary {
	let working = 0;
	let waiting = 0;
	let blockedHuman = 0;
	let stopped = 0;
	let retired = 0;
	for (const member of members) {
		if (member.status === "working") working += 1;
		else if (member.status === "waiting") waiting += 1;
		else if (member.status === "blocked_human") blockedHuman += 1;
		else if (member.status === "stopped") stopped += 1;
		else if (member.status === "retired") retired += 1;
	}
	const total = members.length;
	if (blockedHuman > 0) {
		return {
			working,
			waiting,
			blockedHuman,
			stopped,
			retired,
			total,
			label: `Board · 待人工确认 (${blockedHuman})`,
			tone: "blocked",
		};
	}
	if (working > 0) {
		return {
			working,
			waiting,
			blockedHuman,
			stopped,
			retired,
			total,
			label: `Board · ${working} 执行中 / ${waiting} 待命`,
			tone: "working",
		};
	}
	if (total > 0) {
		const parts = [`${waiting} 待命`];
		if (stopped > 0) parts.push(`${stopped} 已暂停`);
		if (retired > 0) parts.push(`${retired} 已退场`);
		return {
			working,
			waiting,
			blockedHuman,
			stopped,
			retired,
			total,
			label: `Board · ${parts.join(" / ")}`,
			tone: "idle",
		};
	}
	return {
		working,
		waiting,
		blockedHuman,
		stopped,
		retired,
		total,
		label: postCount > 0 ? `Board · ${postCount} 条板帖` : "Board · 待组队",
		tone: "idle",
	};
}

/** Pins the coordinator at the top and groups non-coordinator board members by live status. */
export function groupBoardMembers(members: readonly BoardMemberDto[]): {
	coordinator: BoardMemberDto | null;
	groups: BoardMemberGroup[];
} {
	const coordinator = members.find((member) => member.boardRole === "coordinator") ?? null;
	const others = members.filter((member) => member !== coordinator);
	const byStatus = new Map<BoardMemberStatus, BoardMemberDto[]>();
	for (const member of others) {
		const bucket = byStatus.get(member.status);
		if (bucket) bucket.push(member);
		else byStatus.set(member.status, [member]);
	}
	const groups: BoardMemberGroup[] = [];
	for (const { status, label } of STATUS_GROUP_ORDER) {
		const list = byStatus.get(status);
		if (list && list.length > 0) {
			groups.push({ status, label, members: list });
		}
	}
	return { coordinator, groups };
}

/** Filters board post summaries by semantic kind, record origin, conversation round, and free-text query. */
export function filterBoardPosts(
	posts: readonly BoardPostSummaryDto[],
	options: { query: string; kind: BoardPostKind | "all"; source?: BoardPostSource; round?: BoardRoundFilterId },
): BoardPostSummaryDto[] {
	const normalizedQuery = options.query.trim().toLowerCase();
	return posts.filter((post) => {
		if (options.kind !== "all" && post.kind !== options.kind) return false;
		if (options.source && boardPostSource(post) !== options.source) return false;
		if (options.round && !matchesBoardRound(post, options.round)) return false;
		if (!normalizedQuery) return true;
		const haystack = [
			`#${post.postNo}`,
			String(post.postNo),
			post.kind,
			post.authorId,
			`@${post.authorId}`,
			post.authorType === "user" ? "@user" : post.authorType === "monitor" ? "@monitor" : "",
			post.mentions.map((m) => `@${m}`).join(" "),
			post.summary,
			post.verification?.target ?? "",
			post.verification?.verdict ?? "",
		]
			.join(" ")
			.toLowerCase();
		return haystack.includes(normalizedQuery);
	});
}

/** Returns true only when a board member is in `waiting` state and eligible for in-place model hot-swap. */
export function canSwapBoardMemberModel(member: Pick<BoardMemberDto, "status">): boolean {
	return member.status === "waiting";
}

/** Filters visible board members while always preserving the persistent Coordinator. */
export function filterVisibleBoardMembers(
	members: readonly BoardMemberDto[],
	options: { hideInactive: boolean },
): BoardMemberDto[] {
	if (!options.hideInactive) return [...members];
	return members.filter(
		(member) => member.boardRole === "coordinator" || (member.status !== "retired" && member.status !== "stopped"),
	);
}

/** Builds active `@mention` composer chips (excluding retired round-1 agents). */
export function buildActiveMentionCandidates(members: readonly BoardMemberDto[]): string[] {
	const ids: string[] = [];
	for (const member of members) {
		if (member.status === "retired" && member.boardRole !== "coordinator") continue;
		if (!ids.includes(member.agentId)) ids.push(member.agentId);
	}
	if (!ids.includes("coordinator")) ids.unshift("coordinator");
	if (!ids.includes("all")) ids.push("all");
	return ids;
}
