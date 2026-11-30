import type { BoardPostSummaryDto } from "../../api/board.ts";
import { fetchMatterBoard } from "../../api/board.ts";
import type { MatterMessageDto } from "../../api.ts";
import type { MatterDelegations } from "../../utils/matterDelegations.ts";

export async function fetchMatterDelegationMessages(matterId: string): Promise<MatterMessageDto[]> {
	const posts = [];
	let afterPostNo = 0;
	let latestPostNo = 0;
	do {
		const page = await fetchMatterBoard(matterId, { afterPostNo, limit: 500, order: "asc" });
		latestPostNo = page.latestPostNo;
		posts.push(...page.posts.filter((post) => post.sourceMessageId));
		const lastPostNo = page.posts.at(-1)?.postNo ?? afterPostNo;
		if (lastPostNo <= afterPostNo) break;
		afterPostNo = lastPostNo;
	} while (afterPostNo < latestPostNo);
	return posts.flatMap((post) => mirroredPostToMessage(post) ?? []);
}

/** Mirror only posts with an explicit source message; Board-native posts are not delegations. */
export function mirroredPostToMessage(post: BoardPostSummaryDto): MatterMessageDto | null {
	if (!post.sourceMessageId) return null;
	return {
		id: post.sourceMessageId,
		matterId: post.matterId,
		channel: "internal_collab",
		senderType: post.authorType === "user" ? "user" : "member",
		senderId: post.authorId,
		boardPostNo: post.postNo,
		content: post.summary,
		metadata: post.sourceMetadata ?? {},
		createdAt: post.createdAt,
	};
}

/** Preserve SSE posts received while the initial paginated request was in flight. */
export function mergeDelegationMessages(
	existing: MatterMessageDto[],
	incoming: MatterMessageDto[],
): MatterMessageDto[] {
	const byId = new Map(existing.map((message) => [message.id, message]));
	for (const message of incoming) byId.set(message.id, message);
	return [...byId.values()].sort((left, right) => (left.boardPostNo ?? 0) - (right.boardPostNo ?? 0));
}

/**
 * Board post that a chat-stream 「查看交接」 jump should locate: the first mirrored post of that round.
 * Mirrored messages carry the board post number, so no extra request is needed; a round without any is
 * reported as null so the caller can say so instead of landing at the top of the list.
 */
export function locateDelegationBoardPost(input: {
	turnId: string;
	delegations: MatterDelegations;
	messages: readonly MatterMessageDto[];
}): number | null {
	const assignments = input.delegations.byTurn.get(input.turnId)?.assignments ?? [];
	for (const assignment of assignments) {
		const postNo = input.messages.find((message) => message.id === assignment.id)?.boardPostNo;
		if (typeof postNo === "number" && Number.isInteger(postNo) && postNo > 0) return postNo;
	}
	return null;
}
