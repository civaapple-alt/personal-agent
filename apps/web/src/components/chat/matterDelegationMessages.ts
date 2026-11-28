import { fetchMatterBoard } from "../../api/board.ts";
import type { MatterMessageDto } from "../../api.ts";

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
