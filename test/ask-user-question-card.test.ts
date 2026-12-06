import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { TaskRunToolCard } from "@pa/contracts";
import type { SessionEventListener } from "@pa/pi-rpc";
import { splitByAskCards } from "../apps/web/src/components/unified/unified-task-run-card.ts";
import { buildAskUserQuestionCard } from "../packages/server/src/orchestrator/unified/ask-user-question-card.ts";
import {
	createPiRpcUnifiedExecutor,
	type UnifiedRpcWorkerLike,
} from "../packages/server/src/orchestrator/unified/pi-rpc-executor.ts";
import { openUnifiedDatabase, UnifiedRunStore } from "../packages/server/src/orchestrator/unified/run-state.ts";
import { runUnifiedTurn } from "../packages/server/src/orchestrator/unified/unified-runner.ts";

const ASK_ARGS = {
	questions: [
		{
			header: "文档采纳",
			question: "如何纳入 spec graph？",
			preview: "```yaml\nid: backend\n```",
			options: [
				{ label: "原地采纳", description: "加 frontmatter" },
				{ label: "新建 SPEC.md", description: "独立文件" },
			],
		},
		{
			header: "范围",
			question: "包含哪些模块？",
			multiSelect: true,
			options: [{ label: "backend", description: "" }],
		},
	],
};

const ASK_RESULT = {
	content: [{ type: "text", text: "User has answered your questions: ..." }],
	details: {
		cancelled: false,
		answers: [
			{ questionIndex: 0, question: "如何纳入 spec graph？", kind: "option", answer: "原地采纳", preview: "x" },
			{ questionIndex: 1, question: "包含哪些模块？", kind: "multi", answer: null, selected: ["backend"] },
		],
	},
};

describe("ask_user_question transcript record", () => {
	it("compacts questions and answers without previews", () => {
		const card = buildAskUserQuestionCard("call-1", ASK_ARGS, ASK_RESULT, false);
		assert.deepEqual(card, {
			toolCallId: "call-1",
			toolName: "ask_user_question",
			args: {
				questions: [
					{ header: "文档采纳", question: "如何纳入 spec graph？", options: ["原地采纳", "新建 SPEC.md"] },
					{ header: "范围", question: "包含哪些模块？", options: ["backend"], multiSelect: true },
				],
				answers: [
					{ questionIndex: 0, kind: "option", answer: "原地采纳" },
					{ questionIndex: 1, kind: "multi", selected: ["backend"] },
				],
				cancelled: false,
			},
		});
	});

	it("marks chat-deferred rounds and skips failed calls", () => {
		const deferred = buildAskUserQuestionCard("call-2", ASK_ARGS, { details: { kind: "ack" } }, false);
		assert.equal(deferred?.args.deferred, true);
		assert.equal(buildAskUserQuestionCard("call-3", ASK_ARGS, ASK_RESULT, true), null);
		assert.equal(buildAskUserQuestionCard("call-4", { questions: [] }, ASK_RESULT, false), null);
	});

	it("splits reply text at each card offset", () => {
		const card = (id: string, textOffset?: number): TaskRunToolCard => ({
			toolCallId: id,
			toolName: "ask_user_question",
			args: {},
			...(textOffset === undefined ? {} : { textOffset }),
		});
		const segments = splitByAskCards("前文。后文。", [card("b", 3), card("tail")]);
		assert.deepEqual(
			segments.map((s) => (s.kind === "text" ? s.text : `[${s.card.toolCallId}]`)),
			["前文。", "[b]", "后文。", "[tail]"],
		);
		assert.deepEqual(
			splitByAskCards("", [card("only", 0)]).map((s) => s.kind),
			["card"],
		);
	});

	it("keeps pre-question text after settle and records the Q&A card where the user answered", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-ask-card-"));
		const db = openUnifiedDatabase(join(dir, "unified.db"));
		const store = new UnifiedRunStore(db);
		const project = store.createProject({ name: "Ask Card", createdByUserId: "user-alice" });
		const mainChat = store.createChat({
			projectId: project.id,
			ownerUserId: "user-alice",
			chatRole: "main",
			title: "Main",
		});
		const executor = createPiRpcUnifiedExecutor({
			cwd: dir,
			workerFactory: (): UnifiedRpcWorkerLike => {
				const listeners = new Set<SessionEventListener>();
				const send = (event: Record<string, unknown>) => {
					for (const fn of listeners) fn(event as unknown as Parameters<SessionEventListener>[0]);
				};
				const delta = (text: string) =>
					send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } });
				return {
					async start() {},
					async stop() {},
					async abort() {},
					async getState() {
						return {};
					},
					onEvent(listener) {
						listeners.add(listener);
						return () => listeners.delete(listener);
					},
					async runPromptAndWait() {
						send({ type: "message_start", message: { role: "assistant" } });
						delta("先确认几个决策。");
						send({
							type: "tool_execution_start",
							toolCallId: "ask-1",
							toolName: "ask_user_question",
							args: ASK_ARGS,
						});
						send({
							type: "tool_execution_end",
							toolCallId: "ask-1",
							toolName: "ask_user_question",
							result: ASK_RESULT,
						});
						send({ type: "message_start", message: { role: "assistant" } });
						delta("导入完成。");
						return {
							assistantText: "导入完成。",
							assistantMessages: [],
							events: [],
							notices: [],
							dialogs: [],
							toolExecutions: [],
							aborted: false,
							disposition: "started",
						};
					},
				};
			},
		});

		try {
			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: mainChat.id,
				initiatorUserId: "user-alice",
				userPrompt: "导入 spec graph",
				mainSessionFile: join(dir, "main.jsonl"),
				executor,
			});
			const run = store.getTaskRun(result.allRuns[0]?.id ?? "");
			const card = run?.toolCards?.find((item) => item.toolName === "ask_user_question");
			assert.ok(card);
			assert.equal(run?.outputText, "先确认几个决策。\n\n导入完成。");
			assert.equal(card.textOffset, "先确认几个决策。".length);
			assert.equal((card.args.questions as unknown[]).length, 2);
			assert.deepEqual((card.args.answers as Array<{ answer?: string }>)[0]?.answer, "原地采纳");
		} finally {
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("hands Main only the concluding segment of a multi-segment subagent reply", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-summary-"));
		const db = openUnifiedDatabase(join(dir, "unified.db"));
		const store = new UnifiedRunStore(db);
		const project = store.createProject({ name: "Summary Split", createdByUserId: "user-alice" });
		const mainChat = store.createChat({
			projectId: project.id,
			ownerUserId: "user-alice",
			chatRole: "main",
			title: "Main",
		});
		const executor = createPiRpcUnifiedExecutor({
			cwd: dir,
			workerFactory: (opts): UnifiedRpcWorkerLike => {
				const listeners = new Set<SessionEventListener>();
				const role = opts.env?.PA_UNIFIED_ROLE ?? "main";
				const bridgeUrl = opts.env?.PA_TEAM_BRIDGE_URL ?? "";
				const bridgeToken = opts.env?.PA_TEAM_BRIDGE_TOKEN ?? "";
				const send = (event: Record<string, unknown>) => {
					for (const fn of listeners) fn(event as unknown as Parameters<SessionEventListener>[0]);
				};
				const segment = (text: string) => {
					send({ type: "message_start", message: { role: "assistant" } });
					send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } });
				};
				const done = (assistantText: string) => ({
					assistantText,
					assistantMessages: [],
					events: [],
					notices: [],
					dialogs: [],
					toolExecutions: [],
					aborted: false,
					disposition: "started" as const,
				});
				return {
					async start() {},
					async stop() {},
					async abort() {},
					async getState() {
						return {};
					},
					onEvent(listener) {
						listeners.add(listener);
						return () => listeners.delete(listener);
					},
					async runPromptAndWait(prompt) {
						if (role === "subagent") {
							segment("我先看一下目录结构。");
							segment("结论：目录结构符合约定。");
							return done("结论：目录结构符合约定。");
						}
						if (!prompt.includes("已结算")) {
							const res = await fetch(`${bridgeUrl}/subagents/invoke`, {
								method: "POST",
								headers: { "Content-Type": "application/json", Authorization: `Bearer ${bridgeToken}` },
								body: JSON.stringify({
									profile: "scout",
									instanceName: "scout-1",
									title: "检查目录",
									task: "检查目录",
								}),
							});
							assert.equal(res.status, 200);
							segment("已派发 @scout-1");
							return done("已派发 @scout-1");
						}
						segment("汇总完成。");
						return done("汇总完成。");
					},
				};
			},
		});

		try {
			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: mainChat.id,
				initiatorUserId: "user-alice",
				userPrompt: "检查目录",
				mainSessionFile: join(dir, "main.jsonl"),
				executor,
			});
			const scoutRun = result.allRuns.find((r) => r.instanceName === "scout-1");
			assert.ok(scoutRun);
			assert.equal(store.getTaskRun(scoutRun.id)?.outputText, "我先看一下目录结构。\n\n结论：目录结构符合约定。");
			const row = db
				.prepare("SELECT payload_json FROM project_events WHERE event_type = 'task.settled' AND run_id = ?")
				.get(scoutRun.id) as { payload_json: string } | undefined;
			assert.ok(row);
			assert.equal(JSON.parse(row.payload_json).summary, "结论：目录结构符合约定。");
		} finally {
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
