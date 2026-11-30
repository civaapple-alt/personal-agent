/** Projects the matter roster, the live run snapshot, and mirrored delegation posts into the Lead-mode participant list. */
import type { BoardPostSummaryDto, MatterDto, MatterMessageDto, MatterProgressDto } from "../api.ts";

export type MatterParticipantKind = "lead" | "ai" | "consult" | "observer" | "human";

export interface MatterParticipantTurn {
	status: "running" | "idle";
	label: string;
}

export interface MatterParticipant {
	id: string;
	name: string;
	kind: MatterParticipantKind;
	kindLabel: string;
	turn: MatterParticipantTurn;
	postCount: number;
	lastPostNo: number | null;
	lastPostSummary: string | null;
}

const KIND_LABELS: Record<MatterParticipantKind, string> = {
	lead: "主责",
	ai: "协作 AI",
	consult: "顾问",
	observer: "旁听",
	human: "人类参与者",
};

const KIND_ORDER: Record<MatterParticipantKind, number> = { lead: 0, human: 1, ai: 2, consult: 3, observer: 4 };

/** `metadata.authorName` is written by the dispatch route for human collaborators; it is wire data. */
function readAuthorName(message: MatterMessageDto): string | null {
	const raw = message.metadata?.authorName;
	return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Human display names come from message metadata, because the roster payload only carries AI members. */
function collectHumanNames(messages: readonly MatterMessageDto[]): Map<string, string> {
	const names = new Map<string, string>();
	for (const message of messages) {
		if (message.senderType !== "user") continue;
		const name = readAuthorName(message);
		if (name && !names.has(message.senderId)) names.set(message.senderId, name);
	}
	return names;
}

function participantKindOf(id: string, matter: MatterDto): MatterParticipantKind {
	if (matter.leadMemberId === id) return "lead";
	if ((matter.observerMemberIds ?? []).includes(id)) return "observer";
	if ((matter.consultMemberIds ?? []).includes(id)) return "consult";
	if ((matter.aiMemberIds ?? []).includes(id)) return "ai";
	return "human";
}

function turnOf(id: string, activeRun: MatterProgressDto | null): MatterParticipantTurn {
	if (!activeRun) return { status: "idle", label: "当前没有活动回合" };
	const delegation = activeRun.activeDelegations?.find((entry) => entry.memberId === id);
	if (delegation) return { status: "running", label: `本轮执行中 · ${delegation.stageLabel}` };
	if (activeRun.speakerMemberId === id) return { status: "running", label: activeRun.label };
	const log = [...(activeRun.recentLogs ?? [])].reverse().find((entry) => entry.memberId === id);
	if (log) return { status: "idle", label: `最近活动 · ${log.summary}` };
	return { status: "idle", label: "本轮暂无活动记录" };
}

/**
 * Builds the Lead-mode participant list from data the pane already holds: the matter roster,
 * the live progress snapshot, and the mirrored delegation posts used by the 「最新动态」 feed.
 * Order is lead, humans, then AI collaborators in roster order.
 */
export function buildMatterParticipants(input: {
	matter: MatterDto;
	messages: readonly MatterMessageDto[];
	posts: readonly BoardPostSummaryDto[];
	activeRun: MatterProgressDto | null;
	memberName: (id: string) => string;
}): MatterParticipant[] {
	const { matter, posts, activeRun, memberName } = input;
	const humanNames = collectHumanNames(input.messages);
	const ids: string[] = [];
	for (const id of [
		matter.leadMemberId,
		matter.createdByUserId ?? null,
		...(matter.collaboratorIds ?? []),
		...(matter.aiMemberIds ?? []),
		...(matter.consultMemberIds ?? []),
		...(matter.observerMemberIds ?? []),
	]) {
		if (id && !ids.includes(id)) ids.push(id);
	}

	const postsByAuthor = new Map<string, { count: number; last: BoardPostSummaryDto }>();
	for (const post of posts) {
		const entry = postsByAuthor.get(post.authorId);
		if (!entry) postsByAuthor.set(post.authorId, { count: 1, last: post });
		else {
			entry.count += 1;
			if (post.postNo >= entry.last.postNo) entry.last = post;
		}
	}

	const participants = ids.map((id): MatterParticipant => {
		const kind = participantKindOf(id, matter);
		const posts_ = postsByAuthor.get(id);
		return {
			id,
			name: kind === "human" ? (humanNames.get(id) ?? memberName(id)) : memberName(id),
			kind,
			kindLabel: KIND_LABELS[kind],
			turn: turnOf(id, activeRun),
			postCount: posts_?.count ?? 0,
			lastPostNo: posts_?.last.postNo ?? null,
			lastPostSummary: posts_?.last.summary ?? null,
		};
	});
	return participants.sort((left, right) => KIND_ORDER[left.kind] - KIND_ORDER[right.kind]);
}
