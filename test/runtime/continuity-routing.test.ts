import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
	isGuideTopic,
	isWorkbenchTopic,
	readWorkbenchGuide,
	WORKBENCH_TOPICS,
} from "../../packages/server/src/extensions/workbench-help/catalog.ts";
import type { DecisionClassifier } from "../../packages/server/src/orchestrator/architect/system-one.ts";
import { TeamOrchestrator } from "../../packages/server/src/orchestrator/team-orchestrator.ts";
import { BUILTIN_ROLE_ARCHITECT_TEMPLATE } from "../../packages/server/src/roles/role-architect.ts";
import { createPersonalAgentServer } from "../../packages/server/src/server/app.ts";
import { DialogBroker } from "../../packages/server/src/server/dialog-broker.ts";
import { PreviewManager } from "../../packages/server/src/server/preview-manager.ts";
import type { Matter, MatterMessage } from "../../packages/server/src/storage/types.ts";

import { fixture } from "./continuity-fixture.ts";

test("team discussion is opt-in, preserves the roster, and uses separate Pi sessions", async (t) => {
	const failingPrompt = "@engineering-manager @qa-manager Confirm the second discussion reply";
	const f = await fixture(t, async (worker, prompt) => {
		const memberId = worker.options.env?.PA_MEMBER_ID;
		if (memberId === "qa-manager" && prompt.endsWith(failingPrompt)) throw new Error("Discussion worker failed");
		return `Reply from ${memberId}`;
	});
	const { server } = createPersonalAgentServer({
		store: f.store,
		orchestrator: f.orchestrator,
		templates: f.templates,
		uploadsDir: join(f.root, "uploads"),
		dialogBroker: new DialogBroker(),
		previewManager: new PreviewManager(),
	});
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const url = `http://127.0.0.1:${address.port}`;
	const request = async (path: string, method: "POST" | "PATCH", input: object) => {
		const response = await fetch(url + path, {
			method,
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		});
		const body = await response.json();
		assert.ok(response.ok, JSON.stringify(body));
		return body as {
			aiDiscussionTriggered?: boolean;
			aiDiscussionSkippedReason?: string;
			message: MatterMessage;
			matter: Matter;
		};
	};
	const waitForTurn = async (matterId: string) => {
		const deadline = Date.now() + 5_000;
		while (f.orchestrator.isMatterRunning(matterId) && Date.now() < deadline) {
			await new Promise((wait) => setTimeout(wait, 10));
		}
		assert.equal(f.orchestrator.isMatterRunning(matterId), false);
	};

	const first = await f.orchestrator.dispatchMatter({
		prompt: "Publish the initial design",
		preferredMemberId: "engineering-manager",
		workspaceId: f.workspace.id,
		aiMemberIds: ["engineering-manager", "qa-manager", "product-manager"],
		consultMemberIds: ["qa-manager"],
		observerMemberIds: ["qa-manager"],
	});
	const matterPath = `/api/matters/${first.matter.id}`;
	const initialWorkerCount = f.workers.length;
	const off = await request(`${matterPath}/messages`, "POST", {
		mode: "discussion",
		discussionAi: true,
		prompt: "@qa-manager Review the initial design",
	});
	assert.equal(off.aiDiscussionSkippedReason, "disabled");
	assert.equal(f.workers.length, initialWorkerCount);

	await request(matterPath, "PATCH", { consultMemberIds: [] });
	assert.deepEqual(f.store.getMatter(first.matter.id)?.observerMemberIds, ["qa-manager"]);
	assert.deepEqual(f.store.getMatter(first.matter.id)?.aiMemberIds, [
		"engineering-manager",
		"qa-manager",
		"product-manager",
	]);
	await request(matterPath, "PATCH", { discussionAiEnabled: true });
	const on = await request(`${matterPath}/messages`, "POST", {
		mode: "discussion",
		prompt: "@qa-manager @engineering-manager What should we verify?",
	});
	assert.equal(on.aiDiscussionTriggered, true);
	await waitForTurn(first.matter.id);
	const discussionWorkers = f.workers.slice(initialWorkerCount);
	assert.deepEqual(
		discussionWorkers.map((worker) => worker.options.env?.PA_MEMBER_ID),
		["qa-manager", "engineering-manager"],
	);
	assert.equal(
		discussionWorkers.every((worker) => !worker.tools.has("save_space_page")),
		true,
	);
	assert.equal(
		discussionWorkers.every((worker) => !worker.tools.has("propose_experience")),
		true,
	);
	assert.equal(discussionWorkers[1]?.options.sessionFile, undefined);
	const engineeringArgs = discussionWorkers[1]?.options.args ?? [];
	assert.equal(engineeringArgs[engineeringArgs.indexOf("--tools") + 1], "*");
	assert.match(discussionWorkers[1]?.options.env?.PA_MEMBER_CONTEXT ?? "", /Discussion chat mode/);
	assert.equal(f.store.getMatter(first.matter.id)?.leadMemberId, "engineering-manager");
	assert.equal(f.store.getMatter(first.matter.id)?.status, "open");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
	const messages = f.store.listMessages(first.matter.id, "user");
	assert.equal(messages.filter(({ content }) => content === on.message.content).length, 1);
	assert.deepEqual(
		messages
			.filter(({ metadata }) => metadata?.sourceUserMessageId === on.message.id)
			.map(({ senderId }) => senderId),
		["qa-manager", "engineering-manager"],
	);
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Continue with the verified findings" });
	const resumed = f.workers
		.slice(initialWorkerCount + 2)
		.find((worker) => worker.options.env?.PA_MEMBER_ID === "engineering-manager");
	assert.equal(resumed?.options.sessionFile, f.workers[0]?.sessionFile);
	assert.match(resumed?.prompt ?? "", /\[Discussion reply\].*Reply from qa-manager/);

	const created = await request("/api/matters", "POST", {
		mode: "discussion",
		prompt: "@qa-manager Initial discussion",
		discussionAiEnabled: true,
		preferredMemberId: "engineering-manager",
		aiMemberIds: ["engineering-manager", "qa-manager"],
	});
	assert.equal(created.aiDiscussionTriggered, true);
	await waitForTurn(created.matter.id);
	assert.deepEqual(
		f.store
			.listMessages(created.matter.id, "user")
			.map(({ senderType, senderId }) => [senderType, senderType === "member" ? senderId : "human"]),
		[
			["user", "human"],
			["member", "qa-manager"],
		],
	);

	f.store.updateMatterStatus(first.matter.id, "open", "Published summary");
	const failingDiscussion = await request(`${matterPath}/messages`, "POST", {
		mode: "discussion",
		prompt: failingPrompt,
	});
	assert.equal(failingDiscussion.aiDiscussionTriggered, true);
	await waitForTurn(first.matter.id);
	assert.equal(f.store.getMatter(first.matter.id)?.status, "open");
	assert.equal(f.store.getMatter(first.matter.id)?.summary, "Published summary");
	const replies = f.store
		.listMessages(first.matter.id, "user")
		.filter(({ metadata }) => metadata?.sourceUserMessageId === failingDiscussion.message.id);
	assert.equal(replies[0]?.senderId, "engineering-manager");
	assert.equal(replies[1]?.metadata?.failed, true);
	assert.match(replies[1]?.content ?? "", /AI 讨论未完成/);
	assert.match(JSON.stringify(replies[1]?.metadata?.progressSnapshot), /"leadMemberId":"qa-manager"/);
	assert.equal(f.store.getMatter(first.matter.id)?.leadMemberId, "engineering-manager");

	const specialist = f.templates.find(({ id }) => id === "qa-manager")!;
	f.orchestrator.registerRoleTemplate({
		...specialist,
		id: "ux-designer",
		name: "UX & Visual Designer",
		title: "UX & Visual Designer",
		isPrimaryContact: false,
	});
	await request(matterPath, "PATCH", {
		aiMemberIds: ["engineering-manager", "qa-manager", "ux-designer"],
		consultMemberIds: ["ux-designer"],
	});
	const workerCountBeforeLookup = f.workers.length;
	const lookup = await request(`${matterPath}/messages`, "POST", { mode: "discussion", prompt: "现在成员呢" });
	const roster = f.store
		.listMessages(first.matter.id, "user")
		.find((msg) => msg.metadata?.sourceUserMessageId === lookup.message.id);
	assert.equal(lookup.aiDiscussionTriggered, false);
	assert.equal(f.workers.length, workerCountBeforeLookup);
	assert.equal(roster?.senderType, "system");
	assert.match(roster?.content ?? "", /Engineering Manager · 负责人/);
	assert.match(roster?.content ?? "", /UX & Visual Designer · 可请教/);
	assert.doesNotMatch(roster?.content ?? "", /Product Manager/);

	const assignment = await request(`${matterPath}/messages`, "POST", {
		mode: "discussion",
		prompt: "现在有哪些成员需要调整分工？",
	});
	assert.equal(assignment.aiDiscussionTriggered, true);
	await waitForTurn(first.matter.id);
	const context = f.workers.at(-1)?.options.env?.PA_TURN_CONTEXT ?? "";
	assert.match(context, /ux-designer: UX & Visual Designer/);
	assert.match(context, /Treat earlier replies, plans, and saved proposals as historical/);
});

test("one conversation entry point runs roles directly with their tools, preserves lead ownership, and keeps observers independent", async (t) => {
	const direct = "跑一下登录回归并记录结果";
	const clarify = "这一段需要你先问我方案";
	const softQuestion = "我想看一下 现在「待你决定」的使用方式";
	const observerStarted = Promise.withResolvers<void>();
	let observerInterrupted = false;
	const recordedPrompts: string[] = [];
	const f = await fixture(t, async (worker, prompt, options) => {
		recordedPrompts.push(prompt);
		if (worker.options.env?.PA_DECISION_NAME) {
			assert.equal(worker.options.noSession, true);
			assert.equal(worker.options.args?.at(-1), "");
			return '{"intent":"respond"}';
		}
		if (worker.options.env?.PA_MEMBER_CONTEXT?.includes("## Observer participation")) {
			if (prompt.includes("暂留旁听演示")) {
				observerStarted.resolve();
				try {
					await delay(3_000, undefined, { signal: options.signal });
				} catch (error) {
					observerInterrupted = options.signal?.aborted === true;
					throw error;
				}
			}
			return prompt.includes("补充配色") ? "色板要检查文字和背景对比度。" : "[SILENT]";
		}
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager" && prompt.endsWith("请教 QA 的验收意见")) {
			await worker.call("delegate_to_member", { memberId: "qa-manager", task: "核对验收口径" });
		}
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager" && prompt.includes(clarify)) {
			await worker.call("request_clarification", {
				question: "你想先改登录还是先改注册？",
				options: ["先改登录", "先改注册"],
			});
			return "我发了一张问题卡片，选定后我就继续。";
		}
		return `回复来自 ${worker.options.env?.PA_MEMBER_ID}`;
	});
	const colleague = f.store.createUser({
		email: "zhang@example.test",
		password: "TestPass123!",
		displayName: "张宁",
		status: "active",
	});
	if (f.workspace.orgId)
		f.store.upsertOrgMember({
			orgId: f.workspace.orgId,
			userId: colleague.id,
			orgRole: "org_member",
			roleTitle: "设计同事",
		});
	const { server } = createPersonalAgentServer({
		store: f.store,
		orchestrator: f.orchestrator,
		templates: f.templates,
		uploadsDir: join(f.root, "uploads"),
		dialogBroker: new DialogBroker(),
		previewManager: new PreviewManager(),
	});
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const post = async (path: string, body: object, method = "POST") => {
		const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
			method,
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		const payload = await response.json();
		assert.ok(response.ok, JSON.stringify(payload));
		return payload as { matter: Matter; message: MatterMessage; aiDiscussionTriggered?: boolean; resumed?: boolean };
	};
	const first = await post("/api/matters/conversation", {
		mode: "conversation",
		prompt: "和团队同步一下，登录流程已经整理好了。",
		preferredMemberId: "engineering-manager",
		aiMemberIds: ["engineering-manager", "qa-manager", "product-manager"],
		consultMemberIds: ["qa-manager"],
		collaboratorIds: [colleague.id],
		observersEnabled: false,
		observerMemberIds: ["product-manager"],
		discussionAiEnabled: false,
		workspaceId: f.workspace.id,
	});
	assert.equal(first.aiDiscussionTriggered, true);
	while (f.orchestrator.isMatterRunning(first.matter.id)) await new Promise((wait) => setTimeout(wait, 10));
	// Explicit preferredMemberId skips the extra classifier worker and runs the lead directly with full tools.
	assert.equal(f.workers.length, 1);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /bash/);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /save_space_page/);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);
	assert.equal(f.store.listMessages(first.matter.id, "user").at(-1)?.senderId, "engineering-manager");
	assert.equal(f.store.listMessages(first.matter.id, "user").at(-1)?.metadata?.matterLeadReply, true);
	assert.equal(first.matter.observersEnabled, false);
	assert.deepEqual(first.matter.observerMemberIds, ["product-manager"]);
	f.workers.length = 0;
	const messages = `/api/matters/${first.matter.id}/messages`;
	const send = (prompt: string) => post(`${messages}/conversation`, { prompt });
	const reply = async (message: MatterMessage) => {
		const deadline = Date.now() + 5_000;
		while (f.orchestrator.isMatterRunning(first.matter.id) && Date.now() < deadline) {
			await new Promise((wait) => setTimeout(wait, 10));
		}
		const found = f.store
			.listMessages(first.matter.id, "user")
			.find((entry) => entry.senderType === "member" && entry.metadata?.sourceUserMessageId === message.id);
		assert.ok(found, `Missing reply to ${message.content}`);
		return found;
	};

	const question = await send("@QA Manager 这条验收标准清楚吗？");
	assert.equal(question.aiDiscussionTriggered, true);
	const directedReply = await reply(question.message);
	// Explicit @AI mentions on a matter with an active lead route through the lead so it keeps full context and delegates with concrete briefs.
	assert.equal(directedReply.senderId, "engineering-manager");
	assert.equal(directedReply.metadata?.matterLeadReply, true);
	assert.ok(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /bash/);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /delegate_to_member/);
	assert.match(f.workers[0]?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);
	assert.match(recordedPrompts.at(-1) ?? "", /explicit @mention delegation/);
	assert.match(recordedPrompts.at(-1) ?? "", /qa-manager/);
	assert.equal(f.workers.length, 1);

	await post(`/api/matters/${first.matter.id}`, { observersEnabled: true }, "PATCH");
	const execute = await send(`@QA Manager ${direct}`);
	assert.equal((await reply(execute.message)).senderId, "engineering-manager");
	assert.match(f.workers[1]?.options.env?.PA_REQUIRED_TOOLS ?? "", /bash/);
	assert.equal(f.workers[2]?.options.env?.PA_MEMBER_ID, "product-manager");
	assert.match(f.workers[2]?.options.env?.PA_MEMBER_CONTEXT ?? "", /Observer participation/);
	assert.equal(f.store.getMatter(first.matter.id)?.leadMemberId, "engineering-manager");
	await post(`/api/matters/${first.matter.id}`, { observersEnabled: false }, "PATCH");

	// The lead itself can ask a Human Question in normal conversation and resume once answered.
	const asked = await send(clarify);
	const decision = await reply(asked.message);
	assert.equal(decision.senderId, "engineering-manager");
	assert.match(JSON.stringify(decision.metadata?.humanDecision), /"kind":"planning"/);
	const accepted = await post(`${messages}/${decision.id}/human-decision`, {
		action: "answer",
		revision: 1,
		answer: "先改登录",
	});
	assert.equal(accepted.resumed, true);
	while (f.orchestrator.isMatterRunning(first.matter.id)) await new Promise((wait) => setTimeout(wait, 10));
	assert.equal(f.workers.at(-1)?.options.env?.PA_MEMBER_ID, "engineering-manager");
	assert.match(f.workers.at(-1)?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);

	const beforeUnknown = f.workers.length;
	const unknown = await send("@missing-role 跑一下登录回归");
	assert.equal(unknown.aiDiscussionTriggered, false);
	assert.equal(f.workers.length, beforeUnknown);

	const implicitQuestion = await send(softQuestion);
	assert.equal(implicitQuestion.aiDiscussionTriggered, true);
	assert.equal((await reply(implicitQuestion.message)).senderId, "engineering-manager");
	assert.match(f.workers.at(-1)?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);

	const beforeHumanOnly = f.workers.length;
	const human = await send("这个配色想请 @张宁 看一下");
	assert.equal(human.aiDiscussionTriggered, false);
	assert.equal(human.message.metadata?.mode, "conversation");
	assert.equal(f.workers.length, beforeHumanOnly);
	const together = await send("@张宁 和 @QA Manager 一起看看");
	assert.equal((await reply(together.message)).senderId, "engineering-manager");
	assert.equal(f.store.getMatter(first.matter.id)?.leadMemberId, "engineering-manager");

	const delegate = async (observersEnabled: boolean) => {
		const updated = await post(`/api/matters/${first.matter.id}`, { observersEnabled }, "PATCH");
		assert.equal(updated.matter.observersEnabled, observersEnabled);
		assert.deepEqual(updated.matter.consultMemberIds, ["qa-manager"]);
		assert.deepEqual(updated.matter.observerMemberIds, ["product-manager"]);
		const before = f.workers.length;
		const request = await send("需要补充配色和可读性，请教 QA 的验收意见");
		const mainReply = await reply(request.message);
		assert.equal(mainReply.senderId, "engineering-manager");
		const roles = f.workers
			.slice(before)
			.map(({ options }) => options.env?.PA_MEMBER_ID)
			.filter(Boolean);
		assert.deepEqual(
			roles,
			observersEnabled
				? ["engineering-manager", "qa-manager", "product-manager"]
				: ["engineering-manager", "qa-manager"],
		);
		const replies = f.store
			.listMessages(first.matter.id, "user")
			.filter(
				(message) =>
					message.senderType === "member" &&
					(message.metadata?.sourceUserMessageId === request.message.id ||
						message.metadata?.inReplyToUserMessageId === request.message.id),
			);
		assert.deepEqual(
			replies.map(({ senderId }) => senderId),
			observersEnabled ? ["engineering-manager", "product-manager"] : ["engineering-manager"],
		);
		assert.equal(Boolean(replies[1]?.metadata?.observerIntervention), observersEnabled);
	};
	await delegate(true);
	const directed = await send("@Product Manager 补充配色意见");
	assert.equal((await reply(directed.message)).senderId, "engineering-manager");
	assert.equal(
		f.store
			.listMessages(first.matter.id, "user")
			.filter(
				(message) =>
					message.metadata?.inReplyToUserMessageId === directed.message.id &&
					message.metadata?.observerIntervention,
			).length,
		0,
	);
	const beforeHuman = f.workers.length;
	const humanWithObservers = await send("@张宁 补充配色意见");
	assert.equal(humanWithObservers.aiDiscussionTriggered, false);
	assert.equal(f.workers.length, beforeHuman);
	await delegate(false);

	await post(`/api/matters/${first.matter.id}`, { observersEnabled: true }, "PATCH");
	const parkedTurn = await send("暂留旁听演示");
	await Promise.race([
		observerStarted.promise,
		delay(3_000, undefined, { ref: false }).then(() => {
			throw new Error("Observer pass did not start");
		}),
	]);
	assert.equal(f.orchestrator.isMatterRunning(first.matter.id), true);
	const humanDuringObservation = await send("@张宁 这条只请你看一下");
	assert.equal(humanDuringObservation.aiDiscussionTriggered, false);
	assert.equal(observerInterrupted, false);
	const nextTurn = await send("请继续讨论刚才的配色");
	assert.equal(nextTurn.aiDiscussionTriggered, true);
	assert.equal((await reply(nextTurn.message)).senderId, "engineering-manager");
	const parkedLeadReply = await reply(parkedTurn.message);
	assert.equal(parkedLeadReply.senderId, "engineering-manager");
	assert.equal(parkedLeadReply.metadata?.aborted, false);
	assert.equal(observerInterrupted, true);
});

test("System One drives saved conversations, workbench help, roster data and lead matching with safe fallback", async (t) => {
	const lookedUp = "这件事目前有哪些队友呀";
	const activeWork = "我想看一下日志，顺手把自动重试改成三次";
	const featureQuestion = "我想看一下 现在 由用户待定 的使用";
	const featureDemo = "请演示一下「待你决定」现在怎么用";
	const interactiveDemo = "给我一个 pa 的 待你决定 的交互演示";
	const followupDemo = "给我一个 实例 演示 有我待定的使用";
	const runtimeQuestion = "你应该能使用 的工具和扩展有哪些，包含 human question  和 request_clarification 吗";
	const howToRun = "怎么进入 正式执行轮";
	const paAndPi = "你知道 当前 agent workbench 的 pa 和 pi 吗";
	const runtimeReply = "我当前已加载 request_clarification，可直接用 Human Question 提问。";
	const howToRunReply = "角色直接使用自己配置的工具与能力，按你的消息自行判断回复或执行。";
	const paAndPiReply = "PA 管理事项和成员，Pi 通过 RPC 运行岗位的模型会话与工具。";
	const helpReplies = new Map([
		[runtimeQuestion, runtimeReply],
		[howToRun, howToRunReply],
		[paAndPi, paAndPiReply],
	]);
	const defaultHelpReply = "主责根据问题给出的答复";
	const helpQuestions = new Map([
		[featureQuestion, { topic: "decisions", match: /提交答案/ }],
		[interactiveDemo, { topic: "decisions", match: /提交答案/ }],
		[followupDemo, { topic: "decisions", match: /找回密码/ }],
		["怎么安排旁听", { topic: "collaboration", match: /查看交接/ }],
		["PA 支持自己做插件吗", { topic: "capabilities", match: /维护者开发及发布/ }],
		[runtimeQuestion, { topic: "runtime_tools", match: /本轮启动时的工具.*request_clarification/ }],
		[howToRun, { topic: "starting_work", match: /直接使用 Pi 默认运行工具/ }],
		[paAndPi, { topic: "pa_and_pi", match: /Pi 是岗位的执行底座/ }],
		["怎么看成果版本", { topic: "deliverables", match: /资料空间/ }],
		["当前事项还有什么等我决定", { topic: "pending_decisions", match: /共 0 条/ }],
	]);
	const review = "我们现有岗位之间有没有做了同一件事的";
	const piFallback = "本事项的处理进度如何";
	const rulesFallback = "跑一下测试";
	const classifier: DecisionClassifier = {
		async evaluate(request) {
			const state = request.state as { latestHumanMessage: string };
			const text = state.latestHumanMessage;
			if (text === piFallback || text === rulesFallback) throw new Error("Classifier unavailable");
			const help = helpQuestions.get(text);
			const intent = text === lookedUp ? "roster" : "respond";
			return {
				intent: { type: "choice", choice: intent },
				target: { type: "choice", choice: text === review ? "role_architect_review" : "qa-manager" },
				workbenchHelp: {
					type: "noul",
					noul: text === interactiveDemo ? 0.55 : text === featureQuestion ? 0.74 : help ? 0.97 : 0.12,
				},
				decisionPreview: { type: "noul", noul: text === interactiveDemo ? 0.95 : 0.04 },
				workbenchTopic: { type: "choice", choice: help?.topic ?? "none", confidence: 0.95 },
			} as never;
		},
	};
	const f = await fixture(
		t,
		async (worker, prompt) => {
			if (worker.options.env?.PA_DECISION_NAME) {
				const state = JSON.parse(prompt.split("\n\n---\n\n").at(-1)!) as { latestHumanMessage: string };
				return state.latestHumanMessage === piFallback ? '{"intent":"reply"}' : "Malformed decision response";
			}
			if (worker.options.env?.PA_MEMBER_ID === "role-architect") {
				return JSON.stringify({
					reply: "发现角色职责重叠",
					healthFindings: [{ severity: "warning", title: "职责重叠", description: "两个岗位需要对齐验收职责。" }],
					recommendedFormation: {
						mode: "solo",
						existingMemberIds: ["qa-manager"],
						rationale: "应保留的不是这条建议",
					},
				});
			}
			const help = [...helpQuestions].find(([question]) => prompt.endsWith(question));
			if (help) {
				const [question, { match }] = help;
				const reference = prompt
					.split("[PA workbench reference for this turn]")[1]
					?.split("[/PA workbench reference]")[0];
				assert.match(reference ?? "", match);
				assert.doesNotMatch(reference ?? "", /other_workspace_tool/);
				if (question === howToRun) {
					assert.ok(worker.priorTranscript.includes(runtimeReply));
				}
				return helpReplies.get(question) ?? defaultHelpReply;
			}
			return `Reply from ${worker.options.env?.PA_MEMBER_ID}`;
		},
		classifier,
	);
	const templates = [...f.templates, BUILTIN_ROLE_ARCHITECT_TEMPLATE];
	const orchestrator = new TeamOrchestrator({ ...f.options, templates });
	const { server } = createPersonalAgentServer({
		store: f.store,
		orchestrator,
		templates,
		uploadsDir: join(f.root, "uploads"),
		dialogBroker: new DialogBroker(),
		previewManager: new PreviewManager(),
	});
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const send = async (path: string, body: object) => {
		const result = await fetch(`http://127.0.0.1:${address.port}${path}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		assert.equal(result.status, 201);
		const { matter, message } = (await result.json()) as { matter: Matter; message: MatterMessage };
		const deadline = Date.now() + 3_000;
		while (orchestrator.isMatterRunning(matter.id) && Date.now() < deadline) {
			await new Promise((ready) => setTimeout(ready, 10));
		}
		assert.equal(orchestrator.isMatterRunning(matter.id), false);
		return {
			matter: f.store.getMatter(matter.id)!,
			message: f.store.getMessage(message.id)!,
			reply: f.store
				.listMessages(matter.id, "user")
				.find((entry) => entry.metadata?.sourceUserMessageId === message.id),
		};
	};
	const created = await send("/api/matters/conversation", {
		prompt: "可以讲讲这套方案如何验收吗",
		workspaceId: f.workspace.id,
		aiMemberIds: ["product-manager", "qa-manager"],
		observerMemberIds: ["product-manager"],
		observersEnabled: false,
		discussionAiEnabled: false,
	});
	assert.equal(created.matter.leadMemberId, "qa-manager");
	assert.deepEqual(created.matter.observerMemberIds, ["product-manager"]);
	assert.equal(created.message.metadata?.conversationDecisionSource, "system_one");
	assert.equal(created.reply?.senderId, "qa-manager");
	assert.equal(f.workers.length, 1);
	const path = `/api/matters/${created.matter.id}/messages/conversation`;
	const roster = await send(path, { prompt: lookedUp });
	assert.equal(roster.reply?.metadata?.matterRosterSnapshot, true);
	assert.match(roster.reply?.content ?? "", /QA Manager.*负责人/);
	assert.equal(f.workers.length, 1);
	const mentioned = await send(path, { prompt: "@Product Manager 可以讲讲现状吗" });
	assert.equal(mentioned.reply?.senderId, "qa-manager");
	assert.equal(mentioned.matter.leadMemberId, "qa-manager");
	const response = await send(path, { prompt: featureDemo });
	assert.equal(response.message.metadata?.conversationDecisionSource, "system_one");
	assert.equal(response.message.metadata?.mode, "conversation");
	assert.equal(response.reply?.senderId, "qa-manager");
	assert.equal(response.reply?.metadata?.humanDecision, undefined);
	assert.match(f.workers.at(-1)?.options.env?.PA_REQUIRED_TOOLS ?? "", /bash/);
	assert.match(f.workers.at(-1)?.options.env?.PA_REQUIRED_TOOLS ?? "", /request_clarification/);
	f.store.appendMessage({
		matterId: created.matter.id,
		channel: "notice",
		senderType: "system",
		senderId: "qa-manager",
		content: JSON.stringify({ method: "runtime_ready", tools: ["other_workspace_tool"] }),
		metadata: { workspaceId: "other_workspace", repoPath: join(f.root, "other"), orgId: f.workspace.orgId },
	});
	const workerCount = f.workers.length;
	for (const [prompt, { topic }] of helpQuestions) {
		const example = await send(path, { prompt });
		assert.equal(example.message.metadata?.conversationDecisionSource, "system_one");
		assert.equal(example.message.metadata?.mode, "conversation");
		assert.equal(example.reply?.senderType, "member");
		assert.equal(example.reply?.senderId, "qa-manager");
		assert.equal(example.reply?.metadata?.matterLeadReply, true);
		assert.equal(example.reply?.metadata?.workbenchHelpTopic, topic);
		assert.equal(example.reply?.metadata?.humanDecision, undefined);
		assert.equal(example.reply?.content, helpReplies.get(prompt) ?? defaultHelpReply);
	}
	assert.equal(f.workers.length, workerCount + helpQuestions.size);
	const work = await send(path, { prompt: activeWork });
	assert.equal(work.message.metadata?.mode, "conversation");
	assert.equal(work.message.metadata?.targetMemberId, "qa-manager");
	assert.equal(work.reply?.senderId, "qa-manager");
	const scopedQuestion = await send(path, { prompt: review });
	assert.equal(scopedQuestion.reply?.senderId, "qa-manager");
	assert.equal(scopedQuestion.matter.leadMemberId, "qa-manager");
	const audit = await send("/api/matters/conversation", { prompt: review, workspaceId: f.workspace.id });
	assert.equal(audit.reply?.senderId, "role-architect");
	assert.equal(audit.matter.leadMemberId, null);
	const proposal = audit.reply?.metadata?.roleProposals as {
		healthFindings?: unknown[];
		recommendedFormation?: unknown;
	};
	assert.ok(proposal.healthFindings?.length);
	assert.equal(proposal.recommendedFormation, undefined);
	const fallback = await send(path, { prompt: piFallback });
	assert.equal(fallback.message.metadata?.conversationDecisionSource, "pi");
	assert.equal(fallback.reply?.senderId, "qa-manager");
	const offline = await send(path, { prompt: rulesFallback });
	assert.equal(offline.message.metadata?.conversationDecisionSource, "rules");
	assert.equal(offline.message.metadata?.mode, "conversation");
	assert.equal(offline.reply?.senderId, "qa-manager");
	assert.equal(offline.reply?.metadata?.humanDecision, undefined);
});

test("workers receive PA_INSTALL_ROOT, deployment mode, and pending human decisions in turnContext without read_pa_help", async (t) => {
	for (const topic of Object.keys(WORKBENCH_TOPICS)) {
		if (!isWorkbenchTopic(topic) || !isGuideTopic(topic)) continue;
		assert.ok((await readWorkbenchGuide(topic, true)).content);
		assert.ok((await readWorkbenchGuide(topic, false)).content);
	}
	const f = await fixture(t, async (worker) => {
		assert.ok(worker.options.env?.PA_INSTALL_ROOT);
		assert.ok(worker.options.env?.PA_DEPLOYMENT_MODE);
		assert.equal(worker.tools.has("read_pa_help"), false);
		assert.match(worker.options.env?.PA_TURN_CONTEXT ?? "", /Pending human decisions in this matter/);
		assert.match(worker.options.env?.PA_TURN_CONTEXT ?? "", /持续跟进的审批/);
		return "已查阅工作台";
	});
	const oldWorkspace = f.workspace;
	const repoPath = join(f.root, "B");
	await mkdir(repoPath);
	const workspace = f.store.upsertWorkspace({ name: "B", repoPath });
	const matter = f.store.createMatter({
		title: "交付与审批",
		workspaceId: oldWorkspace.id,
		leadMemberId: "qa-manager",
	});
	const append = (title: string, scope: { workspaceId: string; repoPath: string; orgId: string | null }) => {
		f.store.appendMessage({
			matterId: matter.id,
			channel: "user",
			senderType: "member",
			senderId: "qa-manager",
			content: title,
			metadata: {
				...scope,
				humanDecision: {
					kind: "role_clarification",
					status: "pending",
					revision: 1,
					assignedUserId: null,
					requests: [{ question: title }],
				},
			},
		});
	};
	f.store.spaces.ensureAllDefaultSpaces();
	const publish = async (title: string, scope?: { workspaceId: string; repoPath: string; orgId: string | null }) => {
		const workspaceId = scope?.workspaceId ?? workspace.id;
		const space = f.store.spaces.listSpaces().find((item) => item.workspaceId === workspaceId);
		assert.ok(space);
		const document = await f.store.spaces.createDocument({
			spaceId: space.id,
			matterId: matter.id,
			title,
			content: "evidence",
			actorId: "qa-manager",
		});
		if (scope)
			f.store.appendMessage({
				matterId: matter.id,
				channel: "user",
				senderType: "member",
				senderId: "qa-manager",
				content: title,
				metadata: { ...scope, spaceDocuments: [{ id: document.id }] },
			});
	};
	const oldScope = { workspaceId: oldWorkspace.id, repoPath: oldWorkspace.repoPath, orgId: oldWorkspace.orgId };
	append("旧工作区审批", oldScope);
	await publish("旧工作区验收", oldScope);
	f.store.updateMatterWorkspace(matter.id, workspace.id);
	const currentScope = { workspaceId: workspace.id, repoPath, orgId: workspace.orgId };
	append("被替代的审批", currentScope);
	append("持续跟进的审批", currentScope);
	append("其他组织审批", { ...currentScope, orgId: "org_elsewhere" });
	await publish("新工作区验收", currentScope);
	await publish("仅存在于数据库");
	const response = await f.orchestrator.dispatchMatter({
		matterId: matter.id,
		prompt: "读一下工作台帮助和当前事项",
	});
	assert.equal(response.replyText, "已查阅工作台");
	assert.equal(f.store.spaces.listDocuments({ matterId: matter.id }).length, 3);
});
