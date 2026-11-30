import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardPostSummaryDto, MatterMessageDto } from "@pa/contracts";
import { locateDelegationBoardPost } from "../apps/web/src/components/chat/matterDelegationMessages.ts";
import { filterBoardPosts } from "../apps/web/src/hooks/useMatterBoard.ts";
import {
	boardPostTurnId,
	buildBoardRoundOptions,
	delegationOrdinalLabel,
	matchesBoardRound,
} from "../apps/web/src/utils/boardRounds.ts";
import { buildMatterDelegations } from "../apps/web/src/utils/matterDelegations.ts";

function makePost(overrides: Partial<BoardPostSummaryDto> & Pick<BoardPostSummaryDto, "postNo">): BoardPostSummaryDto {
	return {
		id: `bpost-${overrides.postNo}`,
		matterId: "matter-1",
		postNo: overrides.postNo,
		authorType: overrides.authorType ?? "agent",
		authorId: overrides.authorId ?? "product-manager",
		kind: overrides.kind ?? "assign",
		mentions: overrides.mentions ?? [],
		refPostNos: overrides.refPostNos ?? [],
		summary: overrides.summary ?? `记录 #${overrides.postNo}`,
		hasBody: overrides.hasBody ?? true,
		artifacts: null,
		verification: null,
		sourceMessageId: overrides.sourceMessageId ?? null,
		sourceMetadata: overrides.sourceMetadata ?? null,
		orgId: null,
		workspaceId: null,
		createdAt: overrides.createdAt ?? "2026-11-29T09:00:00.000Z",
	};
}

function makeMessage(overrides: Partial<MatterMessageDto> & Pick<MatterMessageDto, "id">): MatterMessageDto {
	return {
		id: overrides.id,
		matterId: "matter-1",
		channel: overrides.channel ?? "user",
		senderType: overrides.senderType ?? "user",
		senderId: overrides.senderId ?? "user",
		boardPostNo: overrides.boardPostNo ?? null,
		content: overrides.content ?? "实现切片 A",
		metadata: overrides.metadata ?? null,
		createdAt: overrides.createdAt ?? "2026-11-29T09:00:00.000Z",
	};
}

const fixtures = {
	roundOne: makePost({
		postNo: 1,
		kind: "assign",
		sourceMessageId: "msg_a",
		sourceMetadata: { sourceUserMessageId: "u1", delegationNumber: 1 },
	}),
	roundOneReply: makePost({
		postNo: 2,
		kind: "handoff",
		sourceMessageId: "msg_b",
		sourceMetadata: { sourceUserMessageId: "u1", delegationNumber: 1 },
	}),
	roundTwo: makePost({
		postNo: 3,
		kind: "assign",
		sourceMessageId: "msg_c",
		sourceMetadata: { sourceUserMessageId: "u2", delegationNumber: 2 },
	}),
	unconfirmed: makePost({ postNo: 4, kind: "progress", sourceMessageId: "msg_d", sourceMetadata: {} }),
	boardPost: makePost({ postNo: 5, kind: "clarification" }),
};

describe("board conversation-round filter", () => {
	it("offers only turns with attributed posts and preserves the unconfirmed bucket", () => {
		const options = buildBoardRoundOptions(
			[
				makeMessage({ id: "u1", content: "实现切片 A", createdAt: "2026-11-29T09:00:00.000Z" }),
				makeMessage({ id: "m1", senderType: "member", content: "收到" }),
				makeMessage({ id: "u2", content: "补一轮回归", createdAt: "2026-11-29T10:00:00.000Z" }),
				makeMessage({ id: "u3", content: "没有协作记录" }),
			],
			[fixtures.roundOne, fixtures.roundTwo, fixtures.unconfirmed],
		);
		assert.deepEqual(
			options.map((option) => option.id),
			["all", "turn:u2", "turn:u1", "unconfirmed"],
		);
		assert.equal(options[0]?.label, "全部轮次");
		assert.match(options[1]?.label ?? "", /补一轮回归/);
		assert.equal(options.at(-1)?.label, "轮次未确认");
	});

	it("retains a selected round while its first post is loading", () => {
		const options = buildBoardRoundOptions([makeMessage({ id: "pending" })], [], "turn:pending");
		assert.deepEqual(
			options.map((option) => option.id),
			["all", "turn:pending", "unconfirmed"],
		);
	});

	it("keeps posts without a round in the explicit unconfirmed bucket instead of hiding them", () => {
		assert.equal(boardPostTurnId(fixtures.unconfirmed), null);
		assert.equal(boardPostTurnId(fixtures.boardPost), null);
		assert.equal(boardPostTurnId(fixtures.roundOne), "u1");

		const posts = Object.values(fixtures);
		const all = filterBoardPosts(posts, { query: "", kind: "all", round: "all" });
		assert.equal(all.length, posts.length);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "", kind: "all", round: "unconfirmed" }).map((post) => post.postNo),
			[4, 5],
		);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "", kind: "all", round: "turn:u1" }).map((post) => post.postNo),
			[1, 2],
		);
	});

	it("combines the round filter with the kind chip and the search query", () => {
		const posts = Object.values(fixtures);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "", kind: "assign", round: "turn:u1" }).map((post) => post.postNo),
			[1],
		);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "#3", kind: "all", round: "turn:u2" }).map((post) => post.postNo),
			[3],
		);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "#3", kind: "all", round: "turn:u1" }).map((post) => post.postNo),
			[],
		);
		assert.equal(matchesBoardRound(fixtures.roundTwo, "unconfirmed"), false);
	});
});

describe("delegation ordinal secondary label", () => {
	it("labels mirrored records with their round ordinal and never as a #N reference", () => {
		assert.equal(delegationOrdinalLabel(fixtures.roundOne), "本轮第 1 次委托");
		assert.equal(delegationOrdinalLabel(fixtures.roundTwo), "本轮第 2 次委托");
		assert.doesNotMatch(delegationOrdinalLabel(fixtures.roundTwo) ?? "", /#/);
	});

	it("stays empty for direct board posts and for mirrors without a delegation number", () => {
		assert.equal(delegationOrdinalLabel(fixtures.boardPost), null);
		assert.equal(delegationOrdinalLabel(fixtures.unconfirmed), null);
		assert.equal(
			delegationOrdinalLabel(
				makePost({ postNo: 6, sourceMessageId: "msg_e", sourceMetadata: { delegationNumber: 0 } }),
			),
			null,
		);
	});
});

describe("locateDelegationBoardPost", () => {
	const turn = makeMessage({ id: "u1" });
	const assignmentsSource = [
		makeMessage({
			id: "c-req-1",
			channel: "internal_collab",
			senderType: "member",
			senderId: "product-manager",
			content: "@Engineering Manager：实现切片 A",
			metadata: { sourceUserMessageId: "u1", toMemberId: "engineering-manager", delegationNumber: 1 },
			createdAt: "2026-11-29T09:01:00.000Z",
		}),
	];

	it("maps the round's first mirrored post back to its board post number", () => {
		const delegations = buildMatterDelegations([turn], assignmentsSource, "u1");
		const mirrored = [
			makeMessage({
				id: "c-req-1",
				channel: "internal_collab",
				senderType: "member",
				boardPostNo: 1,
				metadata: { sourceUserMessageId: "u1" },
			}),
		];
		assert.equal(locateDelegationBoardPost({ turnId: "u1", delegations, messages: mirrored }), 1);
	});

	it("reports null when the round has no mirrored post so the caller can explain instead of guessing", () => {
		const delegations = buildMatterDelegations([turn], assignmentsSource, "u1");
		assert.equal(locateDelegationBoardPost({ turnId: "u1", delegations, messages: [] }), null);
		assert.equal(
			locateDelegationBoardPost({
				turnId: "u1",
				delegations,
				messages: [
					makeMessage({
						id: "c-req-1",
						channel: "internal_collab",
						senderType: "member",
						boardPostNo: null,
					}),
				],
			}),
			null,
		);
		assert.equal(locateDelegationBoardPost({ turnId: "u-missing", delegations, messages: [] }), null);
	});
});
