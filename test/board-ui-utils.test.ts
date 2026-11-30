import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardMemberDto, BoardPostSummaryDto, MatterBoardSnapshotDto, MatterEventDto } from "@pa/contracts/board";
import {
	applyBoardMemberUpdatedEvent,
	applyBoardPostCreatedEvent,
	formatBoardEventPayload,
} from "../apps/web/src/hooks/board-event-projection.ts";
import { buildBoardMentionGraph as buildBoardMentionGraphDirect } from "../apps/web/src/hooks/board-mention-graph.ts";
import {
	applyBoardMemberUpdatedEvent as applyBoardMemberUpdatedEventCompat,
	applyBoardPostCreatedEvent as applyBoardPostCreatedEventCompat,
	buildActiveMentionCandidates,
	buildBoardMentionGraph,
	canSwapBoardMemberModel,
	filterBoardPosts,
	filterVisibleBoardMembers,
	formatBoardEventPayload as formatBoardEventPayloadCompat,
	groupBoardMembers,
	summarizeBoardStatus,
} from "../apps/web/src/hooks/useMatterBoard.ts";
import {
	boardPostSource,
	buildBoardKindFilters,
	projectBoardPostLabel,
} from "../apps/web/src/utils/boardPostLabels.ts";

function makeMember(overrides: Partial<BoardMemberDto> & Pick<BoardMemberDto, "agentId">): BoardMemberDto {
	return {
		matterId: "matter-1",
		agentId: overrides.agentId,
		sourceMemberId: null,
		displayName: overrides.displayName ?? overrides.agentId,
		boardRole: overrides.boardRole ?? "builder",
		brief: overrides.brief ?? "",
		skills: overrides.skills ?? [],
		status: overrides.status ?? "waiting",
		ownedScope: overrides.ownedScope ?? [],
		acceptanceCriteria: overrides.acceptanceCriteria ?? "",
		lastReadPostNo: overrides.lastReadPostNo ?? 0,
		activePostNo: overrides.activePostNo ?? null,
		modelOverride: overrides.modelOverride ?? null,
		worktreePath: overrides.worktreePath ?? null,
		metrics: overrides.metrics ?? null,
		updatedAt: overrides.updatedAt ?? "2026-11-27T08:00:00.000Z",
	};
}

function makePost(overrides: Partial<BoardPostSummaryDto> & Pick<BoardPostSummaryDto, "postNo">): BoardPostSummaryDto {
	return {
		id: `bpost-${overrides.postNo}`,
		matterId: "matter-1",
		postNo: overrides.postNo,
		authorType: overrides.authorType ?? "agent",
		authorId: overrides.authorId ?? "coordinator",
		kind: overrides.kind ?? "assign",
		mentions: overrides.mentions ?? [],
		refPostNos: overrides.refPostNos ?? [],
		summary: overrides.summary ?? `Post #${overrides.postNo}`,
		hasBody: overrides.hasBody ?? true,
		artifacts: overrides.artifacts ?? null,
		verification: overrides.verification ?? null,
		orgId: null,
		workspaceId: null,
		createdAt: overrides.createdAt ?? "2026-11-27T08:00:00.000Z",
	};
}

describe("board UI projections & SSE reducers", () => {
	it("keeps board mention graph compatibility exports", () => {
		assert.strictEqual(buildBoardMentionGraph, buildBoardMentionGraphDirect);
	});

	it("keeps board event projection compatibility exports", () => {
		assert.strictEqual(applyBoardPostCreatedEventCompat, applyBoardPostCreatedEvent);
		assert.strictEqual(applyBoardMemberUpdatedEventCompat, applyBoardMemberUpdatedEvent);
		assert.strictEqual(formatBoardEventPayloadCompat, formatBoardEventPayload);
	});

	it("summarizeBoardStatus prioritizes blocked_human, then working, then idle", () => {
		const blocked = summarizeBoardStatus(
			[
				makeMember({ agentId: "coordinator", boardRole: "coordinator", status: "waiting" }),
				makeMember({ agentId: "builder-a", status: "working" }),
				makeMember({ agentId: "builder-b", status: "blocked_human" }),
			],
			3,
		);
		assert.equal(blocked.tone, "blocked");
		assert.equal(blocked.blockedHuman, 1);
		assert.match(blocked.label, /待人工确认/);

		const working = summarizeBoardStatus(
			[
				makeMember({ agentId: "coordinator", boardRole: "coordinator", status: "waiting" }),
				makeMember({ agentId: "builder-a", status: "working" }),
				makeMember({ agentId: "verifier", boardRole: "verifier", status: "waiting" }),
			],
			2,
		);
		assert.equal(working.tone, "working");
		assert.equal(working.label, "Board · 1 执行中 / 2 待命");

		const idle = summarizeBoardStatus(
			[
				makeMember({ agentId: "coordinator", boardRole: "coordinator", status: "waiting" }),
				makeMember({ agentId: "builder-a", status: "retired" }),
			],
			4,
		);
		assert.equal(idle.tone, "idle");
		assert.equal(idle.label, "Board · 1 待命 / 1 已退场");

		const empty = summarizeBoardStatus([], 0);
		assert.equal(empty.tone, "idle");
		assert.equal(empty.label, "Board · 待组队");
	});

	it("groupBoardMembers pins coordinator and orders dynamic agents by live status", () => {
		const members: BoardMemberDto[] = [
			makeMember({ agentId: "old-builder", status: "retired" }),
			makeMember({ agentId: "verifier", boardRole: "verifier", status: "waiting" }),
			makeMember({ agentId: "coordinator", boardRole: "coordinator", status: "waiting" }),
			makeMember({ agentId: "ui-builder", status: "working" }),
			makeMember({ agentId: "api-builder", status: "blocked_human" }),
			makeMember({ agentId: "paused-builder", status: "stopped" }),
		];
		const grouped = groupBoardMembers(members);
		assert.equal(grouped.coordinator?.agentId, "coordinator");
		assert.deepEqual(
			grouped.groups.map((g) => g.status),
			["working", "blocked_human", "waiting", "stopped", "retired"],
		);
		assert.deepEqual(
			grouped.groups.map((g) => g.members.map((m) => m.agentId)),
			[["ui-builder"], ["api-builder"], ["verifier"], ["paused-builder"], ["old-builder"]],
		);
	});

	it("filterBoardPosts matches kind and free-text query across postNo, author, mentions, and summary", () => {
		const posts: BoardPostSummaryDto[] = [
			makePost({ postNo: 1, kind: "assign", authorId: "coordinator", mentions: ["builder-a"], summary: "Build UI" }),
			makePost({
				postNo: 2,
				kind: "handoff",
				authorId: "builder-a",
				mentions: ["verifier"],
				summary: "Implemented MatterBoardPane",
			}),
			makePost({
				postNo: 3,
				kind: "verify_rework",
				authorId: "verifier",
				mentions: ["builder-a"],
				summary: "Missing keyboard focus",
				verification: { target: "MatterBoardPane", verdict: "rework" },
			}),
		];

		assert.deepEqual(
			filterBoardPosts(posts, { query: "", kind: "verify_rework" }).map((p) => p.postNo),
			[3],
		);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "#2", kind: "all" }).map((p) => p.postNo),
			[2],
		);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "@verifier", kind: "all" }).map((p) => p.postNo),
			[2, 3],
		);
		assert.deepEqual(
			filterBoardPosts(posts, { query: "keyboard", kind: "all" }).map((p) => p.postNo),
			[3],
		);
	});

	it("includes historical Lead participants and their edges only when history is shown", () => {
		const members = [
			makeMember({ agentId: "coordinator", boardRole: "coordinator" }),
			makeMember({ agentId: "retired", status: "retired" }),
		];
		const posts = [
			makePost({ postNo: 1, authorId: "product-manager", mentions: ["engineering-manager"] }),
			makePost({ postNo: 2, authorId: "engineering-manager", mentions: ["product-manager", "retired"] }),
		];
		const all = buildBoardMentionGraph(members, posts, { hideInactive: false });
		assert.equal(all.nodes.find((node) => node.agentId === "engineering-manager")?.status, "historical");
		assert.ok(all.edges.some((edge) => edge.from === "product-manager" && edge.to === "engineering-manager"));
		assert.deepEqual(
			filterBoardPosts(posts, { query: "@engineering-manager", kind: "all" }).map((post) => post.postNo),
			[1, 2],
		);
		const active = buildBoardMentionGraph(members, posts, { hideInactive: true });
		assert.equal(
			active.nodes.some((node) => node.agentId === "engineering-manager" || node.agentId === "retired"),
			false,
		);
	});

	it("distinguishes current Lead participants from historical Board agents", () => {
		const posts = [
			makePost({ postNo: 1, authorId: "product-manager", mentions: ["engineering-manager", "old-agent"] }),
		];
		const participants = [{ agentId: "engineering-manager", displayName: "Engineering Manager", active: true }];
		const options = {
			omitVirtualCoordinator: true,
			lead: { agentId: "product-manager", displayName: "Lead" },
			participants,
		};
		const graph = buildBoardMentionGraph([], posts, options);
		assert.equal(graph.nodes.find((node) => node.agentId === "engineering-manager")?.status, "active");
		assert.equal(
			graph.nodes.find((node) => node.agentId === "engineering-manager")?.displayName,
			"Engineering Manager",
		);
		assert.equal(graph.nodes.find((node) => node.agentId === "old-agent")?.status, "historical");
		const filtered = buildBoardMentionGraph([], posts, { ...options, hideInactive: true });
		assert.ok(filtered.nodes.some((node) => node.agentId === "engineering-manager"));
		assert.ok(!filtered.nodes.some((node) => node.agentId === "old-agent"));
	});

	it("distinguishes inconclusive and mixed relationship edges from rework", () => {
		const members = [
			makeMember({ agentId: "reviewer", status: "working" }),
			makeMember({ agentId: "author", status: "working" }),
		];
		const unknown = makePost({
			postNo: 1,
			authorId: "reviewer",
			mentions: ["author"],
			kind: "verify_rework",
			verification: JSON.parse('{"target":"x","verdict":"inconclusive"}'),
		});
		const graph = buildBoardMentionGraph(members, [unknown]);
		const edge = graph.edges.find((item) => item.from === "reviewer" && item.to === "author");
		assert.equal(edge?.tone, "inconclusive");
		const mixed = buildBoardMentionGraph(members, [
			unknown,
			makePost({ postNo: 2, authorId: "reviewer", mentions: ["author"], kind: "handoff" }),
		]);
		const combined = mixed.edges.find((item) => item.from === "reviewer" && item.to === "author");
		assert.equal(combined?.tone, "mixed");
		assert.deepEqual(combined?.toneCounts, { inconclusive: 1, normal: 1 });
		assert.equal(combined?.count, 2);
	});

	it("omits the virtual Coordinator node in Lead mode while keeping the graph and its edges", () => {
		const posts = [
			makePost({ postNo: 1, authorId: "product-manager", kind: "assign", mentions: ["engineering-manager"] }),
			makePost({ postNo: 2, authorId: "engineering-manager", kind: "handoff", mentions: ["product-manager"] }),
		];

		const boardMode = buildBoardMentionGraph([], posts, { hideInactive: false });
		assert.ok(boardMode.nodes.some((node) => node.agentId === "coordinator"));

		const leadMode = buildBoardMentionGraph([], posts, { hideInactive: false, omitVirtualCoordinator: true });
		assert.equal(
			leadMode.nodes.some((node) => node.agentId === "coordinator"),
			false,
		);
		assert.deepEqual(leadMode.nodes.map((node) => node.agentId).sort(), ["engineering-manager", "product-manager"]);
		assert.ok(leadMode.edges.some((edge) => edge.from === "product-manager" && edge.to === "engineering-manager"));

		// Real board members keep their own coordinator node regardless of the option.
		const withCoordinator = buildBoardMentionGraph(
			[makeMember({ agentId: "product-manager", boardRole: "coordinator" })],
			posts,
			{ hideInactive: false, omitVirtualCoordinator: true },
		);
		assert.equal(withCoordinator.nodes.find((node) => node.agentId === "product-manager")?.role, "coordinator");
	});

	it("roots the Lead graph at the real lead and staggers participants into a readable triangle", () => {
		const posts = [
			makePost({ postNo: 1, authorId: "product-manager", kind: "assign", mentions: ["engineering-manager"] }),
			makePost({ postNo: 2, authorId: "engineering-manager", kind: "handoff", mentions: ["qa-manager"] }),
			makePost({ postNo: 3, authorId: "qa-manager", kind: "verify_pass", mentions: ["product-manager"] }),
		];
		const lead = { agentId: "product-manager", displayName: "Product Manager", status: "waiting" as const };
		const graph = buildBoardMentionGraph([], posts, {
			hideInactive: false,
			omitVirtualCoordinator: true,
			lead,
		});

		// The real lead is the single root node, labelled as itself and never as a fabricated agent.
		const root = graph.nodes.filter((node) => node.agentId === "product-manager");
		assert.equal(root.length, 1, "the lead must not be duplicated among historical participants");
		assert.equal(root[0]?.role, "lead");
		assert.equal(root[0]?.displayName, "Product Manager");
		assert.equal(
			graph.nodes.some((node) => node.agentId === "coordinator"),
			false,
		);

		// Nobody sits above the lead, and the other two are below it on different x positions: a triangle.
		const below = graph.nodes.filter((node) => node.agentId !== "product-manager");
		assert.equal(below.length, 2);
		for (const node of below) assert.ok(node.y > root[0]!.y);
		const distinctX = new Set(below.map((node) => node.x));
		assert.equal(distinctX.size, 2, "lead + two collaborators must not be collinear");
		// The two collaborators share a row below the root: distinct x, same y, root off that line.
		assert.equal(below[0]?.y, below[1]?.y);
		assert.ok(graph.height > root[0]!.y + 40);

		// Board mode keeps its coordinator root even when a lead descriptor is offered.
		const boardGraph = buildBoardMentionGraph([], posts, { hideInactive: false, lead });
		assert.equal(
			boardGraph.nodes.some((node) => node.agentId === "coordinator"),
			true,
		);
		assert.equal(
			boardGraph.nodes.some((node) => node.role === "lead"),
			false,
		);
	});

	it("keeps the real lead visible when inactive members are hidden", () => {
		const posts = [makePost({ postNo: 1, authorId: "product-manager", kind: "assign", mentions: ["qa-manager"] })];
		const graph = buildBoardMentionGraph([], posts, {
			hideInactive: true,
			omitVirtualCoordinator: true,
			lead: { agentId: "product-manager", displayName: "Product Manager" },
		});
		const root = graph.nodes.find((node) => node.agentId === "product-manager");
		assert.equal(root?.role, "lead");
		assert.equal(root?.displayName, "Product Manager");
	});

	it("lays out large Lead rosters in bounded balanced rows instead of one wide line", () => {
		const ids = ["lead", "a", "b", "c", "d", "e", "f", "g", "h"];
		const posts = ids
			.filter((id) => id !== "lead")
			.map((id, index) => makePost({ postNo: index + 1, authorId: id, kind: "progress", mentions: ["lead"] }));
		const graph = buildBoardMentionGraph([], posts, {
			hideInactive: false,
			omitVirtualCoordinator: true,
			lead: { agentId: "lead", displayName: "Lead" },
		});
		const root = graph.nodes.find((node) => node.agentId === "lead");
		assert.equal(root?.role, "lead");
		const rows = new Map<number, number>();
		for (const node of graph.nodes) {
			if (node.agentId === "lead") continue;
			rows.set(node.y, (rows.get(node.y) ?? 0) + 1);
		}
		assert.ok(rows.size >= 2, "eight participants must wrap into more than one row");
		for (const count of rows.values()) assert.ok(count <= 4, `a row kept ${count} nodes, expected at most 4`);
		assert.equal(
			[...rows.values()].reduce((total, count) => total + count, 0),
			8,
		);
		// Bounded width: the graph never scales with the roster beyond the four-column cap.
		assert.ok(graph.width <= 4 * 140);
	});

	it("applyBoardPostCreatedEvent synthesizes direct Board records, which is why mirrors must never broadcast", () => {
		// Lead mirrors are written by the storage mirror and never broadcast over SSE, so a synthesized
		// DTO carries no `sourceMessageId` and is labelled with Board wording. If mirrors ever broadcast,
		// the `board_post_created` payload and this DTO must include `sourceMessageId` too.
		const base: MatterBoardSnapshotDto = {
			matterId: "matter-1",
			collaborationMode: "lead",
			coordinatorMemberId: null,
			members: [],
			posts: [],
			latestPostNo: 0,
		};
		const next = applyBoardPostCreatedEvent(base, {
			matterId: "matter-1",
			postNo: 1,
			kind: "assign",
			authorId: "product-manager",
			mentions: ["engineering-manager"],
			summary: "Broadcast record",
			createdAt: "2026-11-29T09:00:00.000Z",
		});
		const synthesized = next!.posts[0]!;
		assert.equal(synthesized.sourceMessageId, undefined);
		assert.equal(boardPostSource(synthesized), "board");
		assert.equal(projectBoardPostLabel(synthesized, "lead").kindLabel, "分派");
		// The chip for that kind therefore exists as a Board chip, matching the card. It also proves the
		// synthesized label agrees with the chip the pane derives from the same snapshot.
		assert.deepEqual(
			buildBoardKindFilters(next!.posts, "lead").map((chip) => [chip.label, chip.source]),
			[
				["全部", undefined],
				["分派", "board"],
			],
		);
	});

	it("canSwapBoardMemberModel only allows waiting members", () => {
		assert.equal(canSwapBoardMemberModel({ status: "waiting" }), true);
		assert.equal(canSwapBoardMemberModel({ status: "working" }), false);
		assert.equal(canSwapBoardMemberModel({ status: "blocked_human" }), false);
		assert.equal(canSwapBoardMemberModel({ status: "stopped" }), false);
		assert.equal(canSwapBoardMemberModel({ status: "retired" }), false);
	});

	it("applyBoardPostCreatedEvent incrementally appends unique posts and ignores other matters", () => {
		const snapshot: MatterBoardSnapshotDto = {
			matterId: "matter-1",
			collaborationMode: "board",
			coordinatorMemberId: "em",
			members: [],
			posts: [makePost({ postNo: 1, summary: "Initial assign" })],
			latestPostNo: 1,
		};

		const ignored = applyBoardPostCreatedEvent(snapshot, {
			matterId: "matter-other",
			postNo: 2,
			kind: "handoff",
			authorId: "builder-a",
			mentions: ["verifier"],
			summary: "Other matter",
			createdAt: "2026-11-27T08:05:00.000Z",
		});
		assert.equal(ignored, snapshot);

		const next = applyBoardPostCreatedEvent(snapshot, {
			matterId: "matter-1",
			postNo: 2,
			kind: "handoff",
			authorId: "builder-a",
			mentions: ["verifier"],
			summary: "Ready for verification",
			createdAt: "2026-11-27T08:05:00.000Z",
		});
		assert.equal(next?.posts.length, 2);
		assert.equal(next?.latestPostNo, 2);
		assert.equal(next?.posts[1]?.summary, "Ready for verification");

		// Duplicate postNo is a no-op
		const deduped = applyBoardPostCreatedEvent(next, {
			matterId: "matter-1",
			postNo: 2,
			kind: "handoff",
			authorId: "builder-a",
			mentions: ["verifier"],
			summary: "Duplicate",
			createdAt: "2026-11-27T08:05:00.000Z",
		});
		assert.equal(deduped?.posts.length, 2);
	});

	it("applyBoardMemberUpdatedEvent patches existing member and signals refresh for newly spawned member", () => {
		const snapshot: MatterBoardSnapshotDto = {
			matterId: "matter-1",
			collaborationMode: "board",
			coordinatorMemberId: "em",
			members: [makeMember({ agentId: "builder-a", status: "waiting", activePostNo: null })],
			posts: [],
			latestPostNo: 0,
		};

		const patched = applyBoardMemberUpdatedEvent(snapshot, {
			matterId: "matter-1",
			agentId: "builder-a",
			status: "working",
			activePostNo: 4,
			metrics: { linesAdded: 120, testsPassed: 5, testsTotal: 5 },
			updatedAt: "2026-11-27T08:10:00.000Z",
		});
		assert.equal(patched.needsRefresh, false);
		assert.equal(patched.snapshot?.members[0]?.status, "working");
		assert.equal(patched.snapshot?.members[0]?.activePostNo, 4);
		assert.equal(patched.snapshot?.members[0]?.metrics?.linesAdded, 120);

		const unknown = applyBoardMemberUpdatedEvent(patched.snapshot, {
			matterId: "matter-1",
			agentId: "verifier",
			status: "waiting",
			activePostNo: null,
			metrics: null,
			updatedAt: "2026-11-27T08:11:00.000Z",
		});
		assert.equal(unknown.needsRefresh, true);
	});

	it("formatBoardEventPayload highlights monitor_alert and summarizes tool events", () => {
		const alertEvent: MatterEventDto = {
			id: "mevt-1",
			matterId: "matter-1",
			runId: "run-1",
			agentId: "system_monitor",
			boardPostNo: 3,
			eventType: "monitor_alert",
			payload: { targetAgentId: "coordinator", reason: "全部成员停滞超过 30 秒", nudgeCount: 2 },
			createdAt: "2026-11-27T08:12:00.000Z",
		};
		assert.equal(formatBoardEventPayload(alertEvent), "@coordinator · 全部成员停滞超过 30 秒（第 2 次提醒）");
		assert.equal(
			formatBoardEventPayload({
				...alertEvent,
				payload: { reason: "host_restart_interrupted", message: "重启后请检查未处理帖子。" },
			}),
			"重启后请检查未处理帖子。",
		);
		assert.equal(
			formatBoardEventPayload({
				...alertEvent,
				payload: { reason: "matter_turn_timeout", message: "Matter turn timed out after 120s" },
			}),
			"Board 执行超时：Matter turn timed out after 120s",
		);
		assert.equal(
			formatBoardEventPayload({
				...alertEvent,
				agentId: "coordinator",
				payload: {
					agentId: "coordinator",
					boardRole: "coordinator",
					error: "Pi RPC request failed after retry.",
					reason: "worker_execution_failed",
				},
			}),
			"@coordinator（总控）执行失败，可能已产生未完整记录的外部操作；请先核实后再恢复：Pi RPC request failed after retry.",
		);
		assert.equal(
			formatBoardEventPayload({
				...alertEvent,
				payload: { error: "First Pi RPC request failed.", reason: "coordinator_retry" },
			}),
			"总控首次尝试失败，正在自动重试：First Pi RPC request failed.",
		);

		const toolEvent: MatterEventDto = {
			id: "mevt-2",
			matterId: "matter-1",
			runId: "run-1",
			agentId: "builder-a",
			boardPostNo: 2,
			eventType: "tool_end",
			payload: { toolName: "bash", summary: "npm test", status: "ok" },
			createdAt: "2026-11-27T08:13:00.000Z",
		};
		assert.equal(formatBoardEventPayload(toolEvent), "bash · npm test · [ok]");
	});

	it("formatBoardEventPayload keeps readable lines for method-payload notices instead of raw JSON", () => {
		// `matter_events.event_type` stores the notice method (web_fetch_evidence / rsi_*) even though the DTO
		// union only lists the five board types, so the formatter keys on `payload.method` at runtime.
		const base: MatterEventDto = {
			id: "mevt-method",
			matterId: "matter-1",
			runId: "run-1",
			agentId: "product-manager",
			boardPostNo: null,
			eventType: "web_fetch_evidence" as MatterEventDto["eventType"],
			payload: {
				method: "web_fetch_evidence",
				kind: "temporary_clone",
				source: "https://github.com/earendil-works/pi",
				truncated: true,
			},
			createdAt: "2026-11-27T08:14:00.000Z",
		};
		const fetchLine = formatBoardEventPayload(base);
		assert.equal(
			fetchLine,
			"已获取 GitHub 临时副本（跨轮次可能失效）：https://github.com/earendil-works/pi；返回内容有截断",
		);
		// The regression: these payloads carry no summary/message, so they used to dump raw JSON.
		assert.doesNotMatch(fetchLine, /\{.*"method"/);
		assert.equal(
			formatBoardEventPayload({ ...base, payload: { method: "web_fetch_evidence", kind: "github_api" } }),
			"已获取 GitHub API 视图（未确认本地克隆）",
		);
		assert.equal(
			formatBoardEventPayload({ ...base, payload: { method: "web_fetch_evidence", kind: "unknown" } }),
			"已获取 GitHub 内容（获取方式未确认）",
		);

		const usageEvent: MatterEventDto = {
			...base,
			eventType: "turn_summary",
			payload: {
				method: "runtime_model_usage",
				firstRequest: { cacheRead: 100, input: 20, cacheWrite: 5 },
				totals: { cacheRead: 300, input: 40, cacheWrite: 10 },
				sourceUserMessageId: "msg-1",
			},
		};
		assert.equal(formatBoardEventPayload(usageEvent), "缓存读入 tokens（首个有效请求 100/125，本轮 300/350）");
		// A Board turn summary without usage numbers keeps the concise generic label.
		assert.equal(
			formatBoardEventPayload({ ...usageEvent, payload: { boardRole: "coordinator", aborted: false } }),
			"执行轮次完成",
		);
		// Without /totals the usage payload cannot produce a token line either.
		assert.equal(
			formatBoardEventPayload({ ...usageEvent, payload: { method: "runtime_model_usage" } }),
			"执行轮次完成",
		);

		assert.equal(
			formatBoardEventPayload({ ...base, payload: { method: "rsi_distilled", createdCount: 2 } }),
			"AI 经验提炼完成（新增 2 条待核验候选）",
		);
		assert.equal(
			formatBoardEventPayload({
				...base,
				payload: { method: "rsi_candidate_proposed", scope: "role_general", content: "先读 README 再改代码" },
			}),
			"提出待核验经验（role_general）：先读 README 再改代码",
		);
		assert.equal(
			formatBoardEventPayload({ ...base, eventType: "capability_ready", payload: { method: "runtime_ready" } }),
			"工作进程就绪（标准工具）",
		);
		assert.equal(
			formatBoardEventPayload({
				...base,
				eventType: "capability_ready",
				payload: { method: "runtime_ready", tools: ["read", "grep"] },
			}),
			"工作进程就绪（read, grep）",
		);
		assert.equal(
			formatBoardEventPayload({ ...base, payload: { method: "error", message: "Timed out" } }),
			"执行异常：Timed out",
		);
	});

	it("applyBoardPostCreatedEvent respects explicit authorType and hasBody from SSE", () => {
		const base: MatterBoardSnapshotDto = {
			matterId: "matter-1",
			collaborationMode: "board",
			coordinatorMemberId: "em",
			members: [],
			posts: [],
			latestPostNo: 0,
		};

		const userPost = applyBoardPostCreatedEvent(base, {
			matterId: "matter-1",
			postNo: 1,
			kind: "clarification",
			authorType: "user",
			authorId: "owner",
			mentions: ["coordinator"],
			summary: "Clarified requirement",
			hasBody: false,
			createdAt: "2026-11-27T08:15:00.000Z",
		});
		assert.equal(userPost?.posts[0]?.authorType, "user");
		assert.equal(userPost?.posts[0]?.hasBody, false);

		const monitorPost = applyBoardPostCreatedEvent(userPost, {
			matterId: "matter-1",
			postNo: 2,
			kind: "escalate",
			authorId: "monitor",
			mentions: ["coordinator"],
			summary: "Silent stall alert",
			hasBody: true,
			createdAt: "2026-11-27T08:16:00.000Z",
		});
		assert.equal(monitorPost?.posts[1]?.authorType, "monitor");
		assert.equal(monitorPost?.posts[1]?.hasBody, true);
	});

	it("filterVisibleBoardMembers and buildActiveMentionCandidates hide retired round-1 agents while keeping coordinator", () => {
		const members: BoardMemberDto[] = [
			makeMember({ agentId: "coordinator", boardRole: "coordinator", status: "waiting" }),
			makeMember({ agentId: "m1-builder", status: "retired" }),
			makeMember({ agentId: "paused-builder", status: "stopped" }),
			makeMember({ agentId: "m2-builder", status: "working" }),
			makeMember({ agentId: "m2-verifier", boardRole: "verifier", status: "waiting" }),
		];

		const visibleOnly = filterVisibleBoardMembers(members, { hideInactive: true });
		assert.deepEqual(
			visibleOnly.map((m) => m.agentId),
			["coordinator", "m2-builder", "m2-verifier"],
		);

		assert.deepEqual(buildActiveMentionCandidates(members), [
			"coordinator",
			"paused-builder",
			"m2-builder",
			"m2-verifier",
			"all",
		]);
	});

	it("buildBoardMentionGraph aggregates directional edges, tones, hideInactive filtering, and de-noises silent monitor", () => {
		const members: BoardMemberDto[] = [
			makeMember({ agentId: "coordinator", boardRole: "coordinator", status: "waiting" }),
			makeMember({ agentId: "old-slice", status: "retired" }),
			makeMember({ agentId: "ui-slice", status: "working" }),
			makeMember({ agentId: "verifier", boardRole: "verifier", status: "waiting" }),
		];
		const posts: BoardPostSummaryDto[] = [
			makePost({ postNo: 1, authorId: "coordinator", kind: "assign", mentions: ["old-slice"] }),
			makePost({ postNo: 2, authorId: "coordinator", kind: "assign", mentions: ["ui-slice"] }),
			makePost({ postNo: 3, authorId: "ui-slice", kind: "handoff", mentions: ["verifier"] }),
			makePost({ postNo: 4, authorId: "verifier", kind: "verify_rework", mentions: ["ui-slice"] }),
			makePost({ postNo: 5, authorId: "ui-slice", kind: "handoff", mentions: ["verifier"] }),
			makePost({ postNo: 6, authorId: "verifier", kind: "verify_pass", mentions: ["coordinator"] }),
		];

		const activeGraph = buildBoardMentionGraph(members, posts, { hideInactive: true });
		assert.equal(
			activeGraph.nodes.some((n) => n.agentId === "old-slice"),
			false,
		);
		assert.equal(
			activeGraph.nodes.some((n) => n.agentId === "monitor"),
			false,
		);
		const uiToVerifier = activeGraph.edges.find((e) => e.from === "ui-slice" && e.to === "verifier");
		assert.equal(uiToVerifier?.count, 2);
		assert.equal(uiToVerifier?.tone, "normal");
		const verifierToUi = activeGraph.edges.find((e) => e.from === "verifier" && e.to === "ui-slice");
		assert.equal(verifierToUi?.tone, "rework");
		const verifierToCoord = activeGraph.edges.find((e) => e.from === "verifier" && e.to === "coordinator");
		assert.equal(verifierToCoord?.tone, "pass");

		// When @monitor actually posts an escalation, it appears with an escalate edge
		const withMonitor = buildBoardMentionGraph(
			members,
			[
				...posts,
				makePost({
					postNo: 7,
					authorType: "monitor",
					authorId: "monitor",
					kind: "escalate",
					mentions: ["coordinator"],
				}),
			],
			{ hideInactive: false },
		);
		assert.equal(
			withMonitor.nodes.some((n) => n.agentId === "old-slice"),
			true,
		);
		assert.equal(
			withMonitor.nodes.some((n) => n.agentId === "monitor"),
			true,
		);
		const monitorEdge = withMonitor.edges.find((e) => e.from === "monitor" && e.to === "coordinator");
		assert.equal(monitorEdge?.tone, "escalate");
	});
});
