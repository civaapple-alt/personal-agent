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
	return posts.flatMap((post): MatterMessageDto[] =>
		post.sourceMessageId
			? [
					{
						id: post.sourceMessageId,
						matterId: post.matterId,
						channel: "internal_collab",
						senderType: post.authorType === "user" ? "user" : "member",
						senderId: post.authorId,
						boardPostNo: post.postNo,
						content: post.summary,
						metadata: post.sourceMetadata ?? {},
						createdAt: post.createdAt,
					},
				]
			: [],
	);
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
