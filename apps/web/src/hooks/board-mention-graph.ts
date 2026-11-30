import type { BoardMemberDto, BoardMemberStatus, BoardPostSummaryDto, BoardRole } from "../api.ts";
import { filterVisibleBoardMembers } from "./board-view-model.ts";

export interface BoardMentionGraphNode {
	agentId: string;
	displayName: string;
	role: BoardRole | "lead" | "monitor" | "user" | "participant";
	status: BoardMemberStatus | "active" | "historical";
	x: number;
	y: number;
	postCount: number;
}

export interface BoardMentionGraphEdge {
	from: string;
	to: string;
	count: number;
	tone: "normal" | "rework" | "pass" | "escalate" | "inconclusive" | "mixed";
	toneCounts: Partial<Record<Exclude<BoardMentionGraphEdge["tone"], "mixed">, number>>;
	latestPostNo: number;
}

export interface BoardMentionGraph {
	width: number;
	height: number;
	nodes: BoardMentionGraphNode[];
	edges: BoardMentionGraphEdge[];
}

function layoutGraphRow(count: number, width: number, y: number, idx: number): { x: number; y: number } {
	if (count <= 1) return { x: Math.round(width / 2), y };
	const pad = 76;
	const usable = Math.max(120, width - pad * 2);
	const step = usable / (count - 1);
	return { x: Math.round(pad + idx * step), y };
}

const LEAD_ROOT_Y = 46;
const LEAD_ROW_GAP = 104;
/** Caps a Lead-mode row so a large roster widens the graph only up to this many columns. */
const LEAD_MAX_ROW_NODES = 4;

/** Row sizes for the nodes below the Lead root: rows differ by at most one node and stay bounded. */
function planParticipantRows(count: number, maxPerRow: number): number[] {
	if (count <= 0) return [];
	const rowCount = Math.max(1, Math.ceil(count / maxPerRow));
	const sizes: number[] = [];
	let remaining = count;
	for (let row = 0; row < rowCount; row += 1) {
		const size = Math.ceil(remaining / (rowCount - row));
		sizes.push(size);
		remaining -= size;
	}
	return sizes;
}

/** Builds a clean `@mention` topology projection from board members and posts. */
export function buildBoardMentionGraph(
	members: readonly BoardMemberDto[],
	posts: readonly BoardPostSummaryDto[],
	options: {
		hideInactive?: boolean;
		omitVirtualCoordinator?: boolean;
		/** The matter's real lead; in Lead mode it becomes the graph root instead of a virtual Coordinator. */
		lead?: { agentId: string; displayName: string; status?: BoardMentionGraphNode["status"] } | null;
		/** Current Lead participants, distinct from dynamic Board agent identities. */
		participants?: readonly { agentId: string; displayName: string; active: boolean }[];
	} = {},
): BoardMentionGraph {
	const hideInactive = Boolean(options.hideInactive);
	const visibleMembers = filterVisibleBoardMembers(members, { hideInactive });

	const postCounts = new Map<string, number>();
	let hasMonitorPost = false;
	let hasUserInteraction = false;
	for (const post of posts) {
		const author = post.authorType === "user" ? "user" : post.authorType === "monitor" ? "monitor" : post.authorId;
		postCounts.set(author, (postCounts.get(author) ?? 0) + 1);
		if (post.authorType === "monitor" || post.authorId === "monitor") hasMonitorPost = true;
		if (post.authorType === "user" || post.mentions.includes("user")) hasUserInteraction = true;
	}

	const coordMembers = visibleMembers.filter((m) => m.boardRole === "coordinator");
	const builderMembers = visibleMembers.filter((m) => m.boardRole === "builder" && m.status !== "retired");
	const verifierAndInactiveMembers = visibleMembers.filter(
		(m) => m.boardRole === "verifier" || (m.boardRole === "builder" && m.status === "retired"),
	);

	const rawRow2: Array<{
		agentId: string;
		displayName: string;
		role: BoardMentionGraphNode["role"];
		status: BoardMentionGraphNode["status"];
	}> = builderMembers.map((m) => ({
		agentId: m.agentId,
		displayName: m.displayName,
		role: m.boardRole,
		status: m.status,
	}));
	const rawRow3: Array<{
		agentId: string;
		displayName: string;
		role: BoardMentionGraphNode["role"];
		status: BoardMentionGraphNode["status"];
	}> = verifierAndInactiveMembers.map((m) => ({
		agentId: m.agentId,
		displayName: m.displayName,
		role: m.boardRole,
		status: m.status,
	}));
	{
		const knownIds = new Set([...members.map((member) => member.agentId), "coordinator", "monitor", "user", "all"]);
		const current = new Map(options.participants?.map((participant) => [participant.agentId, participant]) ?? []);
		for (const post of posts) {
			const authors = post.authorType === "agent" ? [post.authorId] : [];
			for (const rawId of [...authors, ...post.mentions]) {
				const id = rawId.replace(/^@+/, "");
				if (!id || knownIds.has(id)) continue;
				knownIds.add(id);
				const participant = current.get(id);
				if (hideInactive && !participant?.active) continue;
				rawRow3.push({
					agentId: id,
					displayName: participant?.displayName ?? id,
					role: "participant",
					status: participant ? (participant.active ? "active" : "waiting") : "historical",
				});
			}
		}
	}
	if (hasMonitorPost) {
		rawRow3.push({ agentId: "monitor", displayName: "@monitor", role: "monitor", status: "active" });
	}
	if (hasUserInteraction && !hideInactive) {
		rawRow3.push({ agentId: "user", displayName: "用户", role: "user", status: "active" });
	}

	const leadRoot = options.omitVirtualCoordinator ? (options.lead ?? null) : null;
	const leadParticipants = leadRoot
		? [
				...coordMembers.map((m) => ({
					agentId: m.agentId,
					displayName: m.displayName,
					role: m.boardRole as BoardMentionGraphNode["role"],
					status: m.status as BoardMentionGraphNode["status"],
				})),
				...rawRow2,
				...rawRow3,
			].filter((entry) => entry.agentId !== leadRoot.agentId)
		: [];
	const leadRowSizes = planParticipantRows(leadParticipants.length, LEAD_MAX_ROW_NODES);
	const row3Y = rawRow2.length > 0 ? 250 : 148;

	const maxCols = leadRoot
		? Math.max(1, ...leadRowSizes)
		: Math.max(1, coordMembers.length, rawRow2.length, rawRow3.length);
	const width = Math.max(440, maxCols * 140);
	const nodes: BoardMentionGraphNode[] = [];

	if (leadRoot) {
		const rootPos = layoutGraphRow(1, width, LEAD_ROOT_Y, 0);
		nodes.push({
			agentId: leadRoot.agentId,
			displayName: leadRoot.displayName,
			role: "lead",
			status: leadRoot.status ?? "active",
			x: rootPos.x,
			y: rootPos.y,
			postCount: postCounts.get(leadRoot.agentId) ?? 0,
		});
		let next = 0;
		leadRowSizes.forEach((rowSize, rowIndex) => {
			const y = LEAD_ROOT_Y + LEAD_ROW_GAP * (rowIndex + 1);
			for (let column = 0; column < rowSize; column += 1) {
				const participant = leadParticipants[next];
				next += 1;
				if (!participant) continue;
				const pos = layoutGraphRow(rowSize, width, y, column);
				nodes.push({ ...participant, x: pos.x, y: pos.y, postCount: postCounts.get(participant.agentId) ?? 0 });
			}
		});
	} else {
		const row1Nodes =
			coordMembers.length > 0
				? coordMembers
				: options.omitVirtualCoordinator
					? []
					: [
							{
								agentId: "coordinator",
								displayName: "Coordinator",
								boardRole: "coordinator" as const,
								status: "waiting" as const,
							},
						];
		row1Nodes.forEach((m, idx) => {
			const pos = layoutGraphRow(row1Nodes.length, width, 46, idx);
			nodes.push({
				agentId: m.agentId,
				displayName: m.displayName,
				role: "coordinator",
				status: m.status,
				x: pos.x,
				y: pos.y,
				postCount: postCounts.get(m.agentId) ?? 0,
			});
		});

		rawRow2.forEach((m, idx) => {
			const pos = layoutGraphRow(rawRow2.length, width, 148, idx);
			nodes.push({
				...m,
				x: pos.x,
				y: pos.y,
				postCount: postCounts.get(m.agentId) ?? 0,
			});
		});

		rawRow3.forEach((m, idx) => {
			const pos = layoutGraphRow(rawRow3.length, width, row3Y, idx);
			nodes.push({
				...m,
				x: pos.x,
				y: pos.y,
				postCount: postCounts.get(m.agentId) ?? 0,
			});
		});
	}

	const visibleIds = new Set(nodes.map((n) => n.agentId));
	const edgeMap = new Map<string, BoardMentionGraphEdge>();
	for (const post of posts) {
		const from = post.authorType === "monitor" ? "monitor" : post.authorType === "user" ? "user" : post.authorId;
		if (!visibleIds.has(from)) continue;
		const targets = post.mentions.includes("all")
			? [...visibleIds].filter((id) => id !== from && id !== "monitor" && id !== "user")
			: post.mentions;
		for (const rawTarget of targets) {
			const to = rawTarget.replace(/^@+/, "");
			if (!visibleIds.has(to) || to === from) continue;
			const key = `${from}->${to}`;
			const existing = edgeMap.get(key);
			const verdict: string | undefined = post.verification?.verdict;
			const nextTone: Exclude<BoardMentionGraphEdge["tone"], "mixed"> =
				post.kind === "escalate" || post.authorType === "monitor"
					? "escalate"
					: verdict === "inconclusive" || verdict === "pending"
						? "inconclusive"
						: post.kind === "verify_rework"
							? "rework"
							: post.kind === "verify_pass"
								? "pass"
								: "normal";
			if (!existing) {
				edgeMap.set(key, {
					from,
					to,
					count: 1,
					tone: nextTone,
					toneCounts: { [nextTone]: 1 },
					latestPostNo: post.postNo,
				});
			} else {
				existing.count += 1;
				existing.latestPostNo = Math.max(existing.latestPostNo, post.postNo);
				existing.toneCounts[nextTone] = (existing.toneCounts[nextTone] ?? 0) + 1;
				if (existing.tone !== nextTone) existing.tone = "mixed";
			}
		}
	}

	const height = leadRoot
		? LEAD_ROOT_Y + LEAD_ROW_GAP * leadRowSizes.length + 54
		: rawRow3.length > 0
			? row3Y + 54
			: rawRow2.length > 0
				? 204
				: 104;
	return {
		width,
		height,
		nodes,
		edges: [...edgeMap.values()],
	};
}
