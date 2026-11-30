import assert from "node:assert/strict";
import test from "node:test";
import { resolveBuiltinExtensionPath } from "../../packages/server/src/extensions/builtin-paths.ts";
import { TeamOrchestrator } from "../../packages/server/src/orchestrator/team-orchestrator.ts";
import { invokeTool } from "../worker-helpers.ts";

import { fixture } from "./continuity-fixture.ts";

test("proactive observer chimes in with independent user bubble while silent observer writes nothing", async (t) => {
	let pmPromptCount = 0;
	let emPromptCount = 0;
	let qaPromptCount = 0;
	const f = await fixture(t, async (worker, prompt) => {
		const ctx = worker.options.env?.PA_MEMBER_CONTEXT ?? "";
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			emPromptCount += 1;
			assert.equal(worker.options.env?.PA_CAN_SAVE_SPACE, "false");
			assert.equal(worker.options.args?.includes(resolveBuiltinExtensionPath("delegation")), false);
			assert.equal(worker.options.args?.includes(resolveBuiltinExtensionPath("skill-capture")), false);
			const manifest = JSON.parse(worker.options.env?.PA_REQUIRED_TOOLS ?? "[]") as string[];
			assert.ok(["read", "bash", "edit", "write"].every((name) => manifest.includes(name)));
			assert.ok(worker.options.args?.includes("builtin:mcp"));
			assert.ok(worker.options.args?.includes("/tmp/operator-extension.ts"));
			assert.equal(worker.tools.has("save_space_page"), false);
			assert.equal(worker.tools.has("delegate_to_member"), false);
			assert.match(ctx, /## Observer participation/);
			assert.match(prompt, /方案将直接同步拉取全库 10 万条记录/);
			return "技术提醒：首屏直接同步拉取 10 万条会阻塞主线程，建议改为分页+IndexedDB 增量缓存。";
		}
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			qaPromptCount += 1;
			assert.equal(worker.options.env?.PA_CAN_SAVE_SPACE, "false");
			return "[SILENT]";
		}
		pmPromptCount += 1;
		return "好的，我们方案将直接同步拉取全库 10 万条记录，先推进需求定义。";
	});
	const orchestrator = new TeamOrchestrator({
		...f.options,
		extensions: ["/tmp/operator-extension.ts"],
		templates: f.templates.map((template) =>
			template.id === "engineering-manager"
				? { ...template, tools: ["read", "bash", "edit", "write"], mcpDependencies: ["untrusted"] }
				: template,
		),
	});
	const result = await orchestrator.dispatchMatter({
		prompt: "请评估书架首屏加载方案",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		observerMemberIds: ["engineering-manager", "qa-manager"],
	});
	assert.ok(
		f.workers
			.find((worker) => worker.options.env?.PA_MEMBER_ID === "product-manager")
			?.options.args?.includes("/tmp/operator-extension.ts"),
	);
	assert.equal(pmPromptCount, 1);
	assert.equal(emPromptCount, 1);
	assert.equal(qaPromptCount, 1);
	assert.equal(result.observerMessages?.length, 1);
	const userMessages = f.store.listMessages(result.matter.id, "user");
	assert.equal(userMessages.length, 3);
	assert.equal(userMessages[1]?.senderId, "product-manager");
	assert.equal(userMessages[2]?.senderId, "engineering-manager");
	assert.equal(userMessages[2]?.metadata?.observerIntervention, true);
	assert.equal(userMessages[2]?.metadata?.leadMemberId, "product-manager");
	assert.match(userMessages[2]?.content ?? "", /分页\+IndexedDB 增量缓存/);
	assert.equal(
		userMessages.some((msg) => msg.senderId === "qa-manager"),
		false,
	);
	assert.equal(f.store.spaces.listDocuments({ matterId: result.matter.id }).length, 0);
	assert.deepEqual(f.store.getMatter(result.matter.id)?.observerMemberIds, ["engineering-manager", "qa-manager"]);
});

test("late-joining observer receives summarized background digest rather than full historical session logs", async (t) => {
	const observerPrompts: string[] = [];
	const f = await fixture(t, async (worker, prompt) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			observerPrompts.push(prompt);
			return "[SILENT]";
		}
		if (prompt.includes("第1轮")) {
			f.store.appendMessage({
				matterId: f.store.listMatters()[0]!.id,
				channel: "internal_collab",
				senderType: "member",
				senderId: "product-manager",
				content: "INTERNAL_SECRET_TRACE_SHOULD_NOT_LEAK",
			});
			return `第1轮长篇细节：${"A".repeat(1200)}_TAIL_MARKER_IGNORED`;
		}
		return "第2轮讨论：先定边界再开发。";
	});
	const turn1 = await f.orchestrator.dispatchMatter({
		prompt: "第1轮先讨论历史方案",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	await f.orchestrator.dispatchMatter({
		matterId: turn1.matter.id,
		prompt: "第2轮把研发拉进旁听",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		observerMemberIds: ["engineering-manager"],
	});
	assert.equal(observerPrompts.length, 1);
	const seen = observerPrompts[0]!;
	assert.match(seen, /Brief background for the observer/);
	assert.doesNotMatch(seen, /INTERNAL_SECRET_TRACE_SHOULD_NOT_LEAK/);
	assert.doesNotMatch(seen, /TAIL_MARKER_IGNORED/);
	assert.match(seen, /第2轮讨论：先定边界再开发/);
});

test("aborted turn skips observer evaluation", async (t) => {
	let workerCount = 0;
	let markStarted!: () => void;
	const started = new Promise<void>((resolveStarted) => {
		markStarted = resolveStarted;
	});
	const f = await fixture(t, async (_worker, _prompt, options) => {
		workerCount += 1;
		markStarted();
		await new Promise((_resolve, reject) => {
			options.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
		});
		return "unreachable";
	});
	const matter = f.store.createMatter({
		title: "Abort observer check",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
		observerMemberIds: ["engineering-manager"],
	});
	const pending = f.orchestrator.dispatchMatter({
		matterId: matter.id,
		prompt: "开始一个将被取消的任务",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	await started;
	await f.orchestrator.abortMatter(matter.id);
	const res = await pending;
	assert.equal(res.runResult.aborted, true);
	assert.equal(workerCount, 1);
	assert.equal(res.observerMessages?.length ?? 0, 0);
});

test("dispatchMatter forwards attached images to lead and observer workers without bloating DB metadata", async (t) => {
	const receivedImagesByMember = new Map<string, Array<{ type: string; data: string; mimeType: string }>>();
	const lateObserverPrompts: string[] = [];
	const pngBase64 = Buffer.from("fake-png-bytes").toString("base64");

	const f = await fixture(t, async (worker, prompt, options) => {
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			lateObserverPrompts.push(prompt);
			return "[SILENT]";
		}
		const memberKey =
			worker.options.env?.PA_MEMBER_ID === "engineering-manager" ? "engineering-manager" : "product-manager";
		if (options.images) {
			receivedImagesByMember.set(memberKey, options.images);
		}
		if (memberKey === "engineering-manager") {
			return "[SILENT]";
		}
		return "已查看你上传的界面截图。";
	});

	const firstTurn = await f.orchestrator.dispatchMatter({
		prompt: "",
		images: [
			{
				type: "image",
				data: pngBase64,
				mimeType: "image/png",
				name: "wireframe.png",
				url: "/api/uploads/test-wireframe.png",
			},
		],
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		observerMemberIds: ["engineering-manager"],
	});

	assert.equal(firstTurn.matter.title, "图片：wireframe.png");
	assert.deepEqual(receivedImagesByMember.get("product-manager"), [
		{ type: "image", data: pngBase64, mimeType: "image/png" },
	]);
	assert.deepEqual(receivedImagesByMember.get("engineering-manager"), [
		{ type: "image", data: pngBase64, mimeType: "image/png" },
	]);

	const storedMessages = f.store.listMessages(firstTurn.matter.id, "user");
	const userMsg = storedMessages.find((msg) => msg.senderType === "user");
	assert.ok(userMsg);
	assert.equal(userMsg.content, "");
	assert.deepEqual(userMsg.metadata?.images, [
		{ url: "/api/uploads/test-wireframe.png", mimeType: "image/png", name: "wireframe.png" },
	]);
	assert.equal(JSON.stringify(userMsg.metadata).includes(pngBase64), false);

	await f.orchestrator.dispatchMatter({
		matterId: firstTurn.matter.id,
		prompt: "请结合刚才那张图补充说明",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		observerMemberIds: ["engineering-manager", "qa-manager"],
	});
	assert.equal(lateObserverPrompts.length, 1);
	assert.match(lateObserverPrompts[0]!, /\[Image attachments: 1\]/);
});

test("lead receives compact cache-stable capability index and can load full scoped evidence via read_team_roles", async (t) => {
	let checked = false;
	const f = await fixture(t, async (worker, prompt) => {
		const turn = worker.options.env?.PA_TURN_CONTEXT ?? "";
		assert.match(turn, /Team capability index/);
		assert.match(turn, /read_team_roles\(\{ includeCapabilities: true \}\)/);
		assert.match(prompt, /Current role: product-manager; session mode: lead/);
		assert.match(prompt, /Tools observed during this worker's startup handshake: .*read_space/);
		assert.match(turn, /engineering-manager.*consultable/);
		assert.match(turn, /past internal startup: recorded/);
		assert.doesNotMatch(turn, /historical_marker|outside_workspace_marker|outside_org_marker|observer_marker/);

		const response = (await invokeTool(worker.options, "read_team_roles", { includeCapabilities: true })) as {
			result?: {
				roles?: Array<{ id: string }>;
				teamCapabilities?: string;
			};
		};
		const parsed = response.result ?? {};
		assert.ok(Array.isArray(parsed.roles));
		assert.ok(!parsed.roles.some((r) => r.id === "pi-default"));
		const caps = parsed.teamCapabilities ?? "";
		assert.match(caps, /Team capability cards/);
		assert.match(caps, /engineering-manager.*consultable/);
		assert.match(caps, /Role definition — responsibilities/);
		assert.match(caps, /role tool suggestions/);
		assert.match(caps, /historical_marker/);
		assert.doesNotMatch(caps, /outside_workspace_marker|outside_org_marker|observer_marker/);
		assert.match(caps, /not live availability/);

		worker.emitEvent({ type: "tool_execution_start", toolCallId: "search-1", toolName: "web_search" });
		worker.emitEvent({ type: "tool_execution_end", toolCallId: "search-1", toolName: "web_search", isError: true });
		worker.emitEvent({ type: "tool_execution_start", toolCallId: "skill-1", toolName: "load_available_skill" });
		worker.emitEvent({
			type: "tool_execution_end",
			toolCallId: "skill-1",
			toolName: "load_available_skill",
			isError: false,
		});
		checked = true;
		return "能力已检查";
	});
	const matter = f.store.createMatter({
		title: "能力检查",
		workspaceId: f.workspace.id,
		leadMemberId: "product-manager",
	});
	const appendReady = (workspaceId: string, repoPath: string, mode: string, tool: string, orgId = f.workspace.orgId) =>
		f.store.appendMessage({
			matterId: matter.id,
			channel: "notice",
			senderType: "system",
			senderId: "engineering-manager",
			metadata: { workspaceId, repoPath, orgId, sourceUserMessageId: "earlier-turn" },
			content: JSON.stringify({ method: "runtime_ready", sessionMode: mode, discussionMode: false, tools: [tool] }),
		});
	appendReady(f.workspace.id, f.workspace.repoPath, "internal", "historical_marker");
	appendReady("other-workspace", "/elsewhere", "internal", "outside_workspace_marker");
	appendReady(f.workspace.id, f.workspace.repoPath, "internal", "outside_org_marker", "org-other");
	appendReady(f.workspace.id, f.workspace.repoPath, "observer", "observer_marker");
	await f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "了解团队能力" });
	assert.equal(checked, true);
	const snapshot = f.store.listMessages(matter.id, "user").findLast((message) => message.senderType === "member")
		?.metadata?.progressSnapshot as {
		recentLogs?: Array<{ toolName?: string; toolStatus?: string }>;
	};
	assert.ok(
		snapshot.recentLogs?.some((entry) => entry.toolName === "load_available_skill" && entry.toolStatus === "success"),
	);
	assert.ok(snapshot.recentLogs?.some((entry) => entry.toolName === "web_search" && entry.toolStatus === "error"));
});

test("GitHub fetch events report evidence and temporary lifetime without exposing the host clone path", async (t) => {
	const f = await fixture(t, async (worker) => {
		worker.emitEvent({
			type: "tool_execution_start",
			toolCallId: "fetch-1",
			toolName: "fetch_content",
			args: { url: "https://github.com/example/repo?token=hidden" },
		});
		worker.emitEvent({
			type: "tool_execution_end",
			toolCallId: "fetch-1",
			toolName: "fetch_content",
			isError: false,
			result: {
				content: [
					{
						type: "text",
						text: "Repository cloned to: /tmp/pi-github-repos/runtime-test/abc\n\n## Structure\n... (truncated at 200 entries)",
					},
				],
			},
		});
		return "看过目录与 README";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "了解仓库",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	const entries = f.store.listMessages(result.matter.id, "notice");
	const notice = entries.find((item) => item.content.includes('"method":"web_fetch_evidence"'));
	assert.ok(notice);
	assert.deepEqual(JSON.parse(notice.content), {
		method: "web_fetch_evidence",
		toolCallId: "fetch-1",
		source: "https://github.com/example/repo",
		kind: "temporary_clone",
		truncated: true,
	});
	assert.doesNotMatch(notice.content, /token|runtime-test/);
	assert.equal(notice.metadata?.workspaceId, f.workspace.id);
	assert.ok(typeof notice.metadata?.sourceUserMessageId === "string");
});
