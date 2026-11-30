import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardPostKind, BoardPostSummaryDto, MatterDto, MatterMessageDto, MatterProgressDto } from "@pa/contracts";
import { filterBoardPosts } from "../apps/web/src/hooks/useMatterBoard.ts";
import {
	boardPostSource,
	buildBoardKindFilters,
	isLeadDelegationMirror,
	projectBoardPostLabel,
} from "../apps/web/src/utils/boardPostLabels.ts";
import { buildMatterParticipants } from "../apps/web/src/utils/matterParticipants.ts";

function makeMatter(overrides: Partial<MatterDto> = {}): MatterDto {
	return {
		id: "matter-1",
		title: "Lead 协作记录",
		summary: "",
		status: "open",
		leadMemberId: "product-manager",
		collaborationMode: "lead",
		coordinatorMemberId: null,
		workspaceId: null,
		orgId: null,
		createdByUserId: "user_owner",
		visibility: "org",
		aiMemberIds: ["product-manager", "engineering-manager"],
		consultMemberIds: [],
		observersEnabled: false,
		observerMemberIds: [],
		collaboratorIds: ["user_reviewer"],
		createdAt: "2026-11-29T08:00:00.000Z",
		updatedAt: "2026-11-29T08:00:00.000Z",
		...overrides,
	};
}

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
		artifacts: overrides.artifacts ?? null,
		verification: overrides.verification ?? null,
		sourceMessageId: overrides.sourceMessageId ?? null,
		sourceMetadata: overrides.sourceMetadata ?? null,
		orgId: null,
		workspaceId: null,
		createdAt: overrides.createdAt ?? "2026-11-29T08:00:00.000Z",
	};
}

function makeMessage(
	overrides: Partial<MatterMessageDto> & Pick<MatterMessageDto, "id" | "senderId">,
): MatterMessageDto {
	return {
		id: overrides.id,
		matterId: "matter-1",
		channel: overrides.channel ?? "user",
		senderType: overrides.senderType ?? "user",
		senderId: overrides.senderId,
		content: overrides.content ?? "内容",
		metadata: overrides.metadata ?? null,
		createdAt: overrides.createdAt ?? "2026-11-29T08:00:00.000Z",
	};
}

const NAME_BY_ID: Record<string, string> = {
	"product-manager": "Product Manager",
	"engineering-manager": "Engineering Manager",
	"qa-manager": "QA Manager",
};

const memberName = (id: string) => NAME_BY_ID[id] ?? id;

describe("Lead delegation mirror labels", () => {
	it("treats a post with a source message as a Lead mirror and a direct Board post as Board", () => {
		assert.equal(isLeadDelegationMirror(makePost({ postNo: 1, sourceMessageId: "msg_1" })), true);
		assert.equal(isLeadDelegationMirror(makePost({ postNo: 2 })), false);
		assert.equal(boardPostSource(makePost({ postNo: 3, sourceMessageId: "msg_3" })), "lead_mirror");
		assert.equal(boardPostSource(makePost({ postNo: 4 })), "board");
	});

	it("uses delegation wording for Lead mirrors and keeps Board wording for real Board posts", () => {
		const mirrored: Array<[BoardPostKind, string]> = [
			["assign", "委托"],
			["handoff", "回传"],
			["verify_pass", "核查通过"],
			["verify_rework", "核查打回"],
		];
		for (const [kind, expected] of mirrored) {
			const label = projectBoardPostLabel(makePost({ postNo: 1, kind, sourceMessageId: "msg_1" }), "lead");
			assert.equal(label.kindLabel, expected, `Lead mirror kind ${kind}`);
			assert.equal(label.sourceLabel, "Lead 委托记录");
		}
		const realBoardPost = projectBoardPostLabel(makePost({ postNo: 2, kind: "assign" }), "lead");
		assert.equal(realBoardPost.kindLabel, "分派");
		assert.equal(realBoardPost.sourceLabel, null);
	});

	it("keeps Board mode wording byte-identical even for mirrored posts", () => {
		const label = projectBoardPostLabel(
			makePost({ postNo: 1, kind: "verify_rework", sourceMessageId: "msg_1" }),
			"board",
		);
		assert.equal(label.kindLabel, "验收打回");
		assert.equal(label.sourceLabel, null);
	});
});

describe("Lead-mode post kind filter chips", () => {
	it("derives chips from the labels the cards show, splitting one kind by record origin in mixed matters", () => {
		// A matter switched from Board to Lead keeps its real Board records next to the Lead mirrors.
		const posts = [
			makePost({ postNo: 1, kind: "assign", sourceMessageId: "msg_1", summary: "镜像：委托工程实现 S1" }),
			makePost({ postNo: 2, kind: "assign", summary: "Board 直写：分派契约收敛" }),
			makePost({ postNo: 3, kind: "verify_pass", sourceMessageId: "msg_3", summary: "镜像：核查通过" }),
			makePost({ postNo: 4, kind: "verify_rework", summary: "Board 直写：验收打回" }),
		];

		const chips = buildBoardKindFilters(posts, "lead");
		assert.deepEqual(
			chips.map((chip) => chip.label),
			["全部", "委托", "分派", "核查通过", "验收打回"],
		);

		// Every kind chip selects only cards that carry exactly the chip's wording; 「全部」 deliberately mixes them.
		for (const chip of chips.filter((entry) => entry.kind !== "all")) {
			const selected = filterBoardPosts(posts, { query: "", kind: chip.kind, source: chip.source });
			assert.ok(selected.length > 0, `chip ${chip.label} selects records`);
			for (const post of selected) {
				assert.equal(
					projectBoardPostLabel(post, "lead").kindLabel,
					chip.label,
					`chip ${chip.label} vs #${post.postNo}`,
				);
			}
		}
		assert.deepEqual(
			filterBoardPosts(posts, { query: "", kind: "assign", source: "board" }).map((post) => post.postNo),
			[2],
		);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "", kind: "assign", source: "lead_mirror" }).map((post) => post.postNo),
			[1],
		);
	});

	it("keeps one chip per kind when both origins share the Board wording in Board mode", () => {
		const posts = [
			makePost({ postNo: 1, kind: "assign", sourceMessageId: "msg_1" }),
			makePost({ postNo: 2, kind: "assign" }),
		];
		const chips = buildBoardKindFilters(posts, "board");
		assert.deepEqual(
			chips.map((chip) => [chip.label, chip.source ?? "both"]),
			[
				["全部", "both"],
				["分派", "both"],
			],
		);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "", kind: "assign", source: chips[1]?.source }).map((post) => post.postNo),
			[1, 2],
		);
	});

	it("offers only the origins present in the current post set", () => {
		assert.deepEqual(
			buildBoardKindFilters([makePost({ postNo: 1, kind: "handoff", sourceMessageId: "msg_1" })], "lead").map(
				(chip) => chip.label,
			),
			["全部", "回传"],
		);
		assert.deepEqual(
			buildBoardKindFilters([makePost({ postNo: 1, kind: "handoff" })], "lead").map((chip) => chip.label),
			["全部", "交接"],
		);
		assert.deepEqual(
			buildBoardKindFilters([], "lead").map((chip) => chip.label),
			["全部"],
		);
	});
});

describe("Lead-mode participant projection", () => {
	it("lists the lead, humans, and AI collaborators with their latest mirrored record", () => {
		const participants = buildMatterParticipants({
			matter: makeMatter(),
			messages: [makeMessage({ id: "m1", senderId: "user_reviewer", metadata: { authorName: "验收人" } })],
			posts: [
				makePost({ postNo: 1, authorId: "product-manager", kind: "assign", summary: "委托工程实现 S1" }),
				makePost({ postNo: 2, authorId: "engineering-manager", kind: "handoff", summary: "已提交实现与测试" }),
				makePost({ postNo: 3, authorId: "product-manager", kind: "handoff", summary: "已整合验证结果" }),
			],
			activeRun: null,
			memberName,
		});

		assert.deepEqual(
			participants.map((participant) => [participant.id, participant.kind, participant.kindLabel]),
			[
				["product-manager", "lead", "主责"],
				["user_owner", "human", "人类参与者"],
				["user_reviewer", "human", "人类参与者"],
				["engineering-manager", "ai", "协作 AI"],
			],
		);
		assert.equal(participants[0]?.name, "Product Manager");
		assert.equal(participants[2]?.name, "验收人");
		assert.equal(participants[0]?.postCount, 2);
		assert.equal(participants[0]?.lastPostNo, 3);
		assert.equal(participants[0]?.lastPostSummary, "已整合验证结果");
		assert.equal(participants[3]?.lastPostNo, 2);
		assert.equal(participants[0]?.turn.label, "当前没有活动回合");
		assert.equal(participants[0]?.turn.status, "idle");
	});

	it("reports live status from active delegations and the current speaker without treating recent logs as active", () => {
		const activeRun: MatterProgressDto = {
			matterId: "matter-1",
			stage: "tool",
			label: "Product Manager正在处理",
			speakerMemberId: "product-manager",
			activeDelegations: [
				{ memberId: "engineering-manager", memberName: "Engineering Manager", stageLabel: "撰写结论" },
			],
			recentLogs: [
				{
					memberName: "QA Manager",
					memberId: "qa-manager",
					summary: "已回报验收结论",
					at: "2026-11-29T08:10:00.000Z",
				},
			],
		};
		const participants = buildMatterParticipants({
			matter: makeMatter({ aiMemberIds: ["product-manager", "engineering-manager", "qa-manager"] }),
			messages: [],
			posts: [],
			activeRun,
			memberName,
		});

		const byId = new Map(participants.map((participant) => [participant.id, participant]));
		assert.deepEqual(byId.get("product-manager")?.turn, { status: "running", label: "Product Manager正在处理" });
		assert.deepEqual(byId.get("engineering-manager")?.turn, {
			status: "running",
			label: "本轮执行中 · 撰写结论",
		});
		assert.deepEqual(byId.get("qa-manager")?.turn, { status: "idle", label: "最近活动 · 已回报验收结论" });
		assert.equal(byId.get("engineering-manager")?.lastPostNo, null);
	});

	it("orders consultants and observers after collaborators and dedupes roles", () => {
		const participants = buildMatterParticipants({
			matter: makeMatter({
				aiMemberIds: ["product-manager", "engineering-manager"],
				consultMemberIds: ["qa-manager"],
				observerMemberIds: ["engineering-manager", "qa-manager"],
				collaboratorIds: [],
				createdByUserId: null,
			}),
			messages: [],
			posts: [],
			activeRun: null,
			memberName,
		});
		assert.deepEqual(
			participants.map((participant) => [participant.id, participant.kind]),
			[
				["product-manager", "lead"],
				["engineering-manager", "observer"],
				["qa-manager", "observer"],
			],
		);
	});
});
