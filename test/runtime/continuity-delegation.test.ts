import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { TeamOrchestrator } from "../../packages/server/src/orchestrator/team-orchestrator.ts";

import { fixture, SessionWorker } from "./continuity-fixture.ts";

test("reopens exact scoped sessions after orchestrator restart, keeps lead/cwd, and separates workspaces and matters", async (t) => {
	const f = await fixture(t, async () => "讨论回复");
	const first = await f.orchestrator.dispatchMatter({
		prompt: "FIRST_PRIVATE_A",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	assert.equal(first.matter.status, "open");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
	f.store.setPrimaryContact("qa-manager");
	const restarted = new TeamOrchestrator(f.options);
	assert.equal(f.store.getPrimaryContact()?.id, "qa-manager");
	const next = await restarted.dispatchMatter({ matterId: first.matter.id, prompt: "架构代码关键词也不改变负责人" });
	assert.equal(next.assignedMember.id, "product-manager");
	assert.equal(next.workspace?.id, f.workspace.id);
	assert.equal(f.workers[1]?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.match(f.workers[1]?.priorTranscript ?? "", /FIRST_PRIVATE_A/);
	assert.doesNotMatch(f.workers[1]?.prompt ?? "", /FIRST_PRIVATE_A/);
	const otherPath = join(f.root, "B");
	await mkdir(otherPath);
	const other = f.store.upsertWorkspace({ name: "B", repoPath: otherPath });
	f.store.updateMatterWorkspace(first.matter.id, other.id);
	await restarted.dispatchMatter({ matterId: first.matter.id, prompt: "SECOND_PRIVATE_B" });
	assert.equal(f.workers[2]?.options.sessionFile, undefined);
	assert.doesNotMatch(f.workers[2]?.prompt ?? "", /FIRST_PRIVATE_A/);
	f.store.updateMatterWorkspace(first.matter.id, f.workspace.id);
	await restarted.dispatchMatter({ matterId: first.matter.id, prompt: "返回 A" });
	assert.equal(f.workers[3]?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.doesNotMatch(f.workers[3]?.prompt ?? "", /SECOND_PRIVATE_B/);
	await restarted.dispatchMatter({
		prompt: "独立事项",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	assert.equal(f.workers[4]?.options.sessionFile, undefined);
	assert.doesNotMatch(f.workers[4]?.prompt ?? "", /FIRST_PRIVATE_A|SECOND_PRIVATE_B/);
	assert.equal(f.store.spaces.listDocuments({}).length, 0);
	assert.ok(f.workers.every((worker) => worker.stopped));
	assert.ok(
		f.db
			.prepare("SELECT status FROM worker_sessions")
			.all()
			.every((row) => row.status === "idle"),
	);
});

test("resumed turns append current roster and files without changing role instructions", async (t) => {
	const f = await fixture(t, async () => "Done");
	const first = await f.orchestrator.dispatchMatter({
		prompt: "Plan the next step",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		aiMemberIds: ["product-manager", "engineering-manager"],
		consultMemberIds: ["engineering-manager"],
		observersEnabled: false,
	});
	assert.doesNotMatch(f.workers[0]?.options.env?.PA_TURN_CONTEXT ?? "", /ux-designer|design\.md/);

	const specialist = f.templates.find(({ id }) => id === "qa-manager")!;
	f.orchestrator.registerRoleTemplate({
		...specialist,
		id: "ux-designer",
		name: "UX & Visual Designer",
		title: "UX & Visual Designer",
		isPrimaryContact: false,
	});

	f.store.updateMatterAiMembers(first.matter.id, ["product-manager", "engineering-manager", "ux-designer"]);
	f.store.updateMatterConsultMembers(first.matter.id, ["engineering-manager", "ux-designer"]);
	await writeFile(join(f.root, "design.md"), "# Design\n");
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Review the updated plan" });

	const resumed = f.workers[1];
	assert.equal(resumed?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.equal(resumed?.options.env?.PA_MEMBER_CONTEXT, f.workers[0]?.options.env?.PA_MEMBER_CONTEXT);
	assert.deepEqual(resumed?.options.args, f.workers[0]?.options.args);
	const snapshot = resumed?.options.env?.PA_TURN_CONTEXT ?? "";
	assert.match(snapshot, /ux-designer: UX & Visual Designer.*\[consultable\]/);
	assert.match(snapshot, /Top-level entries: .*design\.md/);
	assert.doesNotMatch(resumed?.options.env?.PA_MEMBER_CONTEXT ?? "", /ux-designer|design\.md/);
});

test("resumed workers keep personal role snapshots scoped to the triggering user", async (t) => {
	const f = await fixture(t, async () => "Done");
	const owner = f.store.createUser({ email: "owner@example.test", displayName: "Owner", password: "fixture-pass" });
	const guest = f.store.createUser({ email: "guest@example.test", displayName: "Guest", password: "fixture-pass" });
	const specialist = f.templates.find(({ id }) => id === "qa-manager")!;
	const personal = f.orchestrator.registerRoleTemplate({
		...specialist,
		id: "owner-private-specialist",
		roleScope: "personal",
		ownerUserId: owner.id,
	});
	const first = await f.orchestrator.dispatchMatter({
		prompt: "Owner's turn",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		aiMemberIds: ["product-manager", "engineering-manager", personal.id],
		observersEnabled: false,
		actorUserId: owner.id,
	});
	assert.match(f.workers[0]?.options.env?.PA_TURN_CONTEXT ?? "", /owner-private-specialist/);

	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Guest's turn", actorUserId: guest.id });
	assert.equal(f.workers[1]?.options.sessionFile, undefined);
	assert.doesNotMatch(f.workers[1]?.options.env?.PA_TURN_CONTEXT ?? "", /owner-private-specialist/);

	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Owner resumes", actorUserId: owner.id });
	assert.equal(f.workers[2]?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.match(f.workers[2]?.options.env?.PA_TURN_CONTEXT ?? "", /owner-private-specialist/);
});

test("Lead delegation persists visible member segments under the originating request", async (t) => {
	const f = await fixture(t, async (worker, _prompt, options) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			options.onTextSegmentStart?.();
			options.onTextDelta?.("先检查接口");
			options.onTextSegmentStart?.();
			options.onTextDelta?.("已经完成实现".repeat(1000));
			return "已经完成实现";
		}
		await worker.call("delegate_to_member", { memberId: "engineering-manager", task: "完成任务" });
		return "已收到";
	});
	const emitted: string[] = [];
	const result = await f.orchestrator.dispatchMatter({
		prompt: "请工程处理",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		onMatterEventAppended: ({ event }) => {
			if (event.eventType === "member_output") emitted.push(event.id);
		},
	});
	const events = f.store.listEvents(result.matter.id, {
		eventType: "member_output",
		agentId: "engineering-manager",
		order: "asc",
	}).events;
	assert.equal(events[0]?.payload.text, "先检查接口");
	assert.equal((events[1]?.payload.text as string).length, 4000);
	assert.equal(events[1]?.payload.truncated, true);
	assert.deepEqual(
		events.map((event) => event.payload.stageIndex),
		[0, 1],
	);
	assert.equal(events[0]?.payload.requestMessageId, events[1]?.payload.requestMessageId);
	assert.equal(emitted.length, 2);
});

test("failed Lead delegation keeps its partial member output", async (t) => {
	const f = await fixture(t, async (worker, _prompt, options) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			options.onTextSegmentStart?.();
			options.onTextDelta?.("尚未完成的进展");
			throw new Error("worker failed");
		}
		await assert.rejects(
			worker.call("delegate_to_member", { memberId: "engineering-manager", task: "处理任务" }),
			/worker failed/,
		);
		return "委托失败";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "请工程处理",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	const events = f.store.listEvents(result.matter.id, {
		eventType: "member_output",
		agentId: "engineering-manager",
	}).events;
	assert.equal(events[0]?.payload.text, "尚未完成的进展");
	assert.equal(events[0]?.payload.incomplete, true);
});

test("shipped tool delegates to a real colleague execution and returns internal results, with idempotency and cycle boundaries", async (t) => {
	let engineerCalls = 0;
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			engineerCalls++;
			assert.match(worker.prompt, /用户目标/);
			assert.match(worker.prompt, /Assignment #1/);
			await assert.rejects(
				worker.call("delegate_to_member", { memberId: "product-manager", task: "call ancestor" }),
				/cycle/,
			);
			return "技术依据：采用持久会话";
		}
		const args = { memberId: "engineering-manager", task: "请针对用户目标提供技术意见" };
		const answer = await worker.call("delegate_to_member", args, "same-call");
		assert.match(JSON.stringify(answer), /技术依据/);
		assert.match(JSON.stringify(answer), /delegationNumber/);
		assert.deepEqual(await worker.call("delegate_to_member", args, "same-call"), answer);
		await worker.call("delegate_to_member", args, "different-call-same-question");
		await assert.rejects(
			worker.call("delegate_to_member", { memberId: "missing", task: "unknown" }),
			/existing team members/,
		);
		await assert.rejects(worker.call("delegate_to_member", { memberId: "product-manager", task: "self" }), /cycle/);
		return "产品方案已结合研发意见，仍需确认一个产品取舍。";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "用户目标：完善方案，先请研发提供意见",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	assert.equal(engineerCalls, 1);
	assert.equal(f.store.spaces.listDocuments({ matterId: result.matter.id }).length, 0);
	assert.equal(f.store.listMessages(result.matter.id, "user").length, 2);
	const internal = f.store.listMessages(result.matter.id, "internal_collab");
	assert.equal(internal.length, 2);
	assert.match(internal[1]?.content ?? "", /技术依据/);
	assert.ok(f.workers[0]?.options.args?.some((arg) => arg.endsWith("requirement-clarification/SKILL.md")));
	assert.match(f.workers[0]?.options.env?.PA_MEMBER_CONTEXT ?? "", /Collaboration and communication/);
});

test("saves space documents immediately, validates sources, and resumes after failure", async (t) => {
	let shouldFail = false;
	const f = await fixture(t, async (worker) => {
		await assert.rejects(
			worker.call("save_space_page", {
				type: "artifact",
				changeNote: "经验证的阶段文件",
				title: "missing",
				content: "missing.txt",
			}),
			/ENOENT/,
		);
		await assert.rejects(
			worker.call("save_space_page", {
				type: "artifact",
				changeNote: "经验证的阶段文件",
				title: "outside",
				content: `../${f.root.split("/").at(-1)}-outside.txt`,
			}),
			/workspace/,
		);
		await assert.rejects(
			worker.call("save_space_page", {
				type: "service_url",
				changeNote: "正式预览链接",
				title: "bad",
				content: "file:///etc/passwd",
			}),
			/http/,
		);
		await worker.call(
			"save_space_page",
			{
				type: "document",
				changeNote: "完成本轮设计与验证，形成阶段版本",
				title: "设计说明",
				content: "正式设计文档，含验收条件。",
			},
			"document",
		);
		await worker.call("save_space_page", {
			type: "artifact",
			changeNote: "经验证的阶段文件",
			title: "示例文件",
			content: "result.txt",
		});
		if (shouldFail) throw new Error("provider failed after staging");
		return "已整理设计与实际文件。";
	});
	// Sibling file exists but is never a valid artifact for this workspace.
	await writeFile(join(f.root, "result.txt"), "actual artifact");
	await writeFile(join(f.root, "..", `${f.root.split("/").at(-1)}-outside.txt`), "outside");
	t.after(() => rm(join(f.root, "..", `${f.root.split("/").at(-1)}-outside.txt`), { force: true }));
	const first = await f.orchestrator.dispatchMatter({ prompt: "交付正式设计", workspaceId: f.workspace.id });
	assert.equal(first.matter.status, "open");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 2);
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "再次交付" });
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 4);
	shouldFail = true;
	await assert.rejects(
		f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "失败" }),
		/provider failed/,
	);
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 6);
	assert.equal(f.store.getMatter(first.matter.id)?.status, "open");
	shouldFail = false;
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "失败后接续" });
	assert.equal(f.workers[3]?.options.sessionFile, f.workers[2]?.sessionFile);
	assert.match(f.workers[3]?.priorTranscript ?? "", /失败/);
});

test("cancellation propagates into delegated worker, rejects concurrent turns, cleans up and resumes", async (t) => {
	let notifyStarted!: () => void;
	const started = new Promise<void>((resolve) => {
		notifyStarted = resolve;
	});
	let cancelledChild = false;
	let continueNormally = false;
	const f = await fixture(t, async (worker, _prompt, options) => {
		if (continueNormally) return "继续处理完成";
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			notifyStarted();
			await new Promise<void>((_resolve, reject) =>
				options.signal?.addEventListener(
					"abort",
					() => {
						cancelledChild = true;
						reject(new Error("child aborted"));
					},
					{ once: true },
				),
			);
		}
		await worker.call(
			"delegate_to_member",
			{ memberId: "engineering-manager", task: "耗时设计" },
			"slow",
			options.signal,
		);
		return "不会到达";
	});
	const matter = f.store.createMatter({ title: "取消", leadMemberId: "product-manager", workspaceId: f.workspace.id });
	const running = f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "协作执行" });
	await started;
	const competing = new TeamOrchestrator(f.options);
	await assert.rejects(competing.dispatchMatter({ matterId: matter.id, prompt: "第二个宿主" }), /active turn/);
	await assert.rejects(f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "并发请求" }), /active turn/);
	assert.equal(await f.orchestrator.abortMatter(matter.id), true);
	const result = await running;
	assert.equal(result.runResult.aborted, true);
	assert.equal(cancelledChild, true);
	assert.ok(f.workers.every((worker) => worker.stopped));
	assert.equal(f.store.spaces.listDocuments({ matterId: matter.id }).length, 0);
	const abortedMessages = f.store.listMessages(matter.id, "user");
	assert.equal(abortedMessages.length, 2);
	const abortedSnap = abortedMessages[1]?.metadata?.progressSnapshot as
		| {
				outcome?: string;
				stage?: string;
				activeDelegations?: Array<{ memberId: string; memberName: string }>;
				recentLogs?: Array<{ memberName: string; summary: string }>;
		  }
		| undefined;
	assert.equal(abortedSnap?.outcome, "aborted");
	assert.ok(abortedSnap?.activeDelegations?.some((entry) => entry.memberId === "engineering-manager"));
	assert.ok(abortedSnap?.recentLogs?.some((entry) => /耗时设计|委托/.test(entry.summary)));
	assert.equal(await f.orchestrator.abortMatter(matter.id), false);
	continueNormally = true;
	await f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "停止后继续" });
	assert.equal(f.workers[2]?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.match(f.workers[2]?.prompt ?? "", /## Previous interruption and resume brief/);
	assert.match(f.workers[2]?.prompt ?? "", /Stopped by the user/);
	assert.match(f.workers[2]?.prompt ?? "", /Engineering Manager/);
	assert.match(f.workers[2]?.prompt ?? "", /耗时设计/);
	await f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "正常完成后的下一问" });
	assert.doesNotMatch(f.workers[3]?.prompt ?? "", /## Previous interruption and resume brief/);
});

test("announces every in-scope worker startup so live model evidence is not delayed to turn end", async (t) => {
	const f = await fixture(t, async (worker, prompt, options) => {
		const memberId = worker.options.env?.PA_MEMBER_ID;
		if (memberId === "product-manager" && prompt.includes("@engineering-manager")) {
			await worker.call(
				"delegate_to_member",
				{ memberId: "engineering-manager", task: "写一段说明" },
				"delegation-1",
				options.signal,
			);
			return "已委派";
		}
		return `来自 ${memberId} 的回报`;
	});
	const announced: Array<{ agentId: string | null; boardPostNo: number | null }> = [];
	const collect = (payload: { event: { eventType: string; agentId: string | null; boardPostNo: number | null } }) => {
		if (payload.event.eventType === "capability_ready") {
			announced.push({ agentId: payload.event.agentId, boardPostNo: payload.event.boardPostNo });
		}
	};

	// Lead turn: the lead and the delegated member each announce their own startup.
	const lead = await f.orchestrator.dispatchMatter({
		prompt: "@engineering-manager 请写一段说明",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
		onMatterEventAppended: collect,
	});
	assert.deepEqual(announced.map((entry) => entry.agentId).sort(), ["engineering-manager", "product-manager"]);
	// Exactly one announcement per persisted record: no duplicated broadcasts.
	const persistedLead = f.store.listEvents(lead.matter.id, { eventType: "capability_ready" }).events;
	assert.equal(announced.length, persistedLead.length);
	assert.equal(new Set(announced.map((entry) => entry.agentId)).size, announced.length);
	announced.length = 0;

	// Observer pass: the observer's startup is announced too, not only after the turn settles.
	const observed = f.store.createMatter({
		title: "含旁听",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
		observersEnabled: true,
		observerMemberIds: ["qa-manager"],
	});
	await f.orchestrator.dispatchMatter({
		matterId: observed.id,
		prompt: "给出结论",
		onMatterEventAppended: collect,
	});
	assert.deepEqual(announced.map((entry) => entry.agentId).sort(), ["product-manager", "qa-manager"]);
	announced.length = 0;

	// Extra @mention speakers in a discussion turn announce independently as well.
	const discussion = f.store.createMatter({
		title: "多人讨论",
		workspaceId: f.workspace.id,
		discussionAiEnabled: true,
	});
	await f.orchestrator.dispatchMatter({
		matterId: discussion.id,
		prompt: "@qa-manager @engineering-manager 你们各自回复",
		interactionMode: "discussion",
		onMatterEventAppended: collect,
	});
	const discussionAgents = announced.map((entry) => entry.agentId).sort();
	assert.deepEqual(discussionAgents, ["engineering-manager", "qa-manager"]);
	assert.equal(new Set(discussionAgents).size, discussionAgents.length);
	announced.length = 0;

	// Board keeps its own notification path: its persisted startup records are not announced twice.
	const board = f.store.createMatter({
		title: "Board 路径",
		leadMemberId: "product-manager",
		collaborationMode: "board",
		coordinatorMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	const boardEvents: Array<{ id: string; eventType: string; agentId: string | null; boardPostNo: number | null }> = [];
	const collectBoard = (payload: {
		event: { id: string; eventType: string; agentId: string | null; boardPostNo: number | null };
	}) => {
		boardEvents.push({
			id: payload.event.id,
			eventType: payload.event.eventType,
			agentId: payload.event.agentId,
			boardPostNo: payload.event.boardPostNo,
		});
	};
	await f.orchestrator.dispatchMatter({ matterId: board.id, prompt: "协调推进", onMatterEventAppended: collectBoard });

	// Board member cards obey the same 「本轮实际」 rule, so its worker startup must be announced once,
	// with the spawned agent identity that separates agents sharing one source member.
	const persistedBoard = f.store.listEvents(board.id, { eventType: "capability_ready" }).events;
	assert.ok(persistedBoard.length > 0, "Board workers still record their startup");
	const boardReady = boardEvents.filter((event) => event.eventType === "capability_ready");
	assert.equal(boardReady.length, persistedBoard.length, "exactly one announcement per persisted startup record");
	const coordinatorMember = f.store.getBoardMember(board.id, "coordinator");
	assert.ok(coordinatorMember, "the coordinator member exists");
	const coordinatorReady = boardReady.filter((event) => event.agentId === coordinatorMember.sourceMemberId);
	assert.equal(coordinatorReady.length, 1, "the coordinator startup is announced exactly once");
	assert.equal(new Set(boardEvents.map((event) => event.id)).size, boardEvents.length, "no event is announced twice");
	// The announced record carries the spawned agent identity, so the model-run projection keys it to the
	// coordinator agent instead of the source member that spawned it.
	// The announced record carries the spawned agent identity, so the projection keys it to the coordinator
	// agent rather than to the source member that spawned it.
	const coordinatorRecords = persistedBoard.filter(
		(event) => event.payload.boardAgentId === "coordinator" && event.payload.boardRole === "coordinator",
	);
	assert.equal(coordinatorRecords.length, 1, "one persisted startup is attributed to the coordinator agent");
	assert.equal(coordinatorRecords[0]?.agentId, coordinatorMember.sourceMemberId);
	assert.equal(coordinatorReady.length, 1);

	// Board-owned events (turn summaries, alerts) keep using their own path and are not doubled by the
	// worker-startup callback above.
	const boardOwnedTypes = new Set(["turn_summary", "monitor_alert", "tool_start", "tool_end"]);
	const boardOwned = boardEvents.filter((event) => boardOwnedTypes.has(event.eventType));
	assert.equal(
		boardOwned.length,
		f.store.listEvents(board.id, { order: "asc" }).events.filter((event) => boardOwnedTypes.has(event.eventType))
			.length,
		"Board-owned events keep their existing single notification path",
	);
});

function picked(
	entry: { source: string; provider: string | null; model: string | null; thinkingLevel: string | null } | undefined,
) {
	return entry;
}

test("resolves the next execution configuration per owner with its source", async (t) => {
	const f = await fixture(t, async () => "ok");
	// Platform default is the last explicit scope before Pi.
	f.store.updatePlatformSettings(
		{ defaultModelSelection: { provider: "platform-p", model: "platform-m", thinkingLevel: "medium" } },
		f.root,
	);
	// Organisation override applies to any member without a stronger scope.
	const orgId = f.store.ensureDefaultOrganization().id;
	const orgWorkspace = f.store.upsertWorkspace({ name: "org-ws", repoPath: f.root, orgId });
	f.store.setOrgAiRolesBatch(orgId, [
		{
			memberId: "engineering-manager",
			enabled: true,
			providerOverride: "org-p",
			modelOverride: "org-m",
			thinkingLevelOverride: "high",
		},
		{ memberId: "qa-manager", enabled: true },
	]);

	const matter = f.store.createMatter({
		title: "下一配置",
		leadMemberId: "product-manager",
		workspaceId: orgWorkspace.id,
		orgId,
		aiMemberIds: ["product-manager", "engineering-manager", "qa-manager"],
		consultMemberIds: ["qa-manager"],
		modelSelection: { provider: "matter-p", model: "matter-m", thinkingLevel: "low" },
	});
	const resolved = await f.orchestrator.resolveNextModelConfigurations(matter.id);
	const byOwner = new Map(resolved.map((entry) => [`${entry.ownerKind}:${entry.ownerId}`, entry]));

	// Only the matter lead picks up the matter override.
	assert.deepEqual(
		[picked(byOwner.get("member:product-manager"))?.source, picked(byOwner.get("member:product-manager"))?.provider],
		["matter", "matter-p"],
	);
	assert.equal(picked(byOwner.get("member:product-manager"))?.thinkingLevel, "low");
	// A delegated member keeps its own organisation override instead of inheriting the lead's override.
	assert.deepEqual(
		[
			picked(byOwner.get("member:engineering-manager"))?.source,
			picked(byOwner.get("member:engineering-manager"))?.model,
		],
		["org", "org-m"],
	);
	// A role without an override falls back to the platform default.
	assert.deepEqual(
		[picked(byOwner.get("member:qa-manager"))?.source, picked(byOwner.get("member:qa-manager"))?.model],
		["platform", "platform-m"],
	);
	assert.equal(picked(byOwner.get("member:qa-manager"))?.thinkingLevel, "medium");

	// Board agents: own override first, then the source member's organisation override. The matter override
	// must never reach a Board worker.
	f.store.upsertBoardMember({
		matterId: matter.id,
		agentId: "builder-1",
		sourceMemberId: "engineering-manager",
		displayName: "Builder",
		boardRole: "builder",
		status: "waiting",
		modelOverride: { provider: "board-p", model: "board-m", thinkingLevel: "high" },
	});
	f.store.upsertBoardMember({
		matterId: matter.id,
		agentId: "verifier-1",
		sourceMemberId: "engineering-manager",
		displayName: "Verifier",
		boardRole: "verifier",
		status: "waiting",
	});
	const boardResolved = await f.orchestrator.resolveNextModelConfigurations(matter.id);
	const boardByOwner = new Map(boardResolved.map((entry) => [`${entry.ownerKind}:${entry.ownerId}`, entry]));
	assert.deepEqual(
		[picked(boardByOwner.get("board:builder-1"))?.source, picked(boardByOwner.get("board:builder-1"))?.provider],
		["board", "board-p"],
	);
	assert.deepEqual(
		[picked(boardByOwner.get("board:verifier-1"))?.source, picked(boardByOwner.get("board:verifier-1"))?.model],
		["org", "org-m"],
	);

	// Changing the override only changes the next configuration, never a recorded run.
	f.store.updateBoardMemberState(matter.id, "builder-1", {
		modelOverride: { provider: "board-p2", model: "board-m2" },
	});
	const after = await f.orchestrator.resolveNextModelConfigurations(matter.id);
	assert.equal(picked(after.find((entry) => entry.ownerId === "builder-1"))?.model, "board-m2");
	assert.equal(f.store.listEvents(matter.id, { eventType: "capability_ready" }).events.length, 0);
});

test("resolves next configurations with a single Pi catalog read and template parity", async (t) => {
	const f = await fixture(t, async () => "ok");
	let probes = 0;
	const counting = new TeamOrchestrator({
		...f.options,
		readPiModels: async () => {
			probes += 1;
			return { defaultModel: { provider: "pi-p", model: "pi-m", thinkingLevel: "high" }, models: [] };
		},
	});
	t.after(() => counting.shutdown());
	f.store.updatePlatformSettings(
		{ defaultModelSelection: { provider: "platform-p", model: "platform-m", thinkingLevel: "low" } },
		f.root,
	);
	const matter = f.store.createMatter({
		title: "探测次数",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
		aiMemberIds: ["product-manager", "engineering-manager", "qa-manager"],
		modelSelection: { provider: "matter-p", model: "matter-m" },
	});
	// Owners with and without an unspecified level, plus a Board agent whose source member can be resolved.
	f.store.upsertBoardMember({
		matterId: matter.id,
		agentId: "builder-1",
		sourceMemberId: "engineering-manager",
		displayName: "Builder",
		boardRole: "builder",
		status: "waiting",
		modelOverride: { provider: "board-p", model: "board-m" },
	});
	const resolved = await counting.resolveNextModelConfigurations(matter.id);
	assert.ok(resolved.length >= 3, "several owners are resolved");
	assert.equal(probes, 1, "one shared catalog read, not one probe per owner");
	// No explicit level anywhere -> unspecified unless it equals the shared Pi default.
	const board = resolved.find((entry) => entry.ownerId === "builder-1");
	assert.equal(board?.provider, "board-p");
	assert.equal(board?.thinkingLevel, null);
	assert.equal(board?.thinkingLevelInherited, false);

	// Template thinking fills an unspecified level but never overrides an explicit one.
	const templates = f.templates.map((template) =>
		template.id === "engineering-manager" || template.id === "product-manager"
			? { ...template, thinking: "xhigh" as const }
			: template,
	);
	const withTemplate = new TeamOrchestrator({ ...f.options, templates });
	t.after(() => withTemplate.shutdown());
	const templateResolved = await withTemplate.resolveNextModelConfigurations(matter.id);
	const lead = templateResolved.find((entry) => entry.ownerId === "product-manager");
	assert.equal(lead?.source, "matter");
	// The matter override has no level, so the role template fills it.
	assert.equal(lead?.thinkingLevel, "xhigh");
	assert.equal(lead?.thinkingLevelInherited, false);
	// The organisation/platform scope sets an explicit level, so the template must not override it.
	const engineering = templateResolved.find((entry) => entry.ownerId === "engineering-manager");
	assert.equal(engineering?.source, "platform");
	assert.equal(engineering?.thinkingLevel, "low");

	// An explicitly configured lead level also wins over the template.
	f.store.updateMatterModelSelection(matter.id, { provider: "matter-p", model: "matter-m", thinkingLevel: "low" });
	const explicitLead = (await withTemplate.resolveNextModelConfigurations(matter.id)).find(
		(entry) => entry.ownerId === "product-manager",
	);
	assert.equal(explicitLead?.thinkingLevel, "low");
	assert.equal(explicitLead?.thinkingLevelInherited, false);
});

test("fails clearly for missing sessions, skills or required runtime tools and cleans up startup failures", async (t) => {
	const f = await fixture(t, async () => "ok");
	const first = await f.orchestrator.dispatchMatter({
		prompt: "会话",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	await rm(f.workers[0]!.sessionFile);
	await assert.rejects(f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "继续" }), /ENOENT/);
	assert.equal(f.workers.length, 1, "missing saved session must not silently start a new one");
	const missingSkill = new TeamOrchestrator({
		...f.options,
		templates: f.templates.map((template) => ({ ...template, skills: ["not-installed"] })),
	});
	await assert.rejects(missingSkill.dispatchMatter({ prompt: "能力" }), /not installed/);
	const missingTool = new TeamOrchestrator({
		...f.options,
		templates: f.templates.map((template) => ({ ...template, tools: ["custom_research"] })),
	});
	await missingTool.dispatchMatter({ prompt: "能力" });
	assert.ok(f.workers.every((worker) => worker.stopped));
	let stopped = false;
	const startupFailure = new TeamOrchestrator({
		...f.options,
		workerFactory: (options) => {
			const worker = new SessionWorker(options, async () => "");
			worker.start = async () => {
				throw new Error("spawn failure");
			};
			worker.stop = async () => {
				stopped = true;
			};
			return worker;
		},
	});
	await assert.rejects(startupFailure.dispatchMatter({ prompt: "启动" }), /spawn failure/);
	assert.equal(stopped, true);
});
