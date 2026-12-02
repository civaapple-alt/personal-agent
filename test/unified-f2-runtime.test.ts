import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { PiRpcWorkerOptions, SessionEventListener } from "@pa/pi-rpc";
import {
	createPiRpcUnifiedExecutor,
	type UnifiedRpcWorkerLike,
} from "../packages/server/src/orchestrator/unified/pi-rpc-executor.ts";
import { openUnifiedDatabase, UnifiedRunStore } from "../packages/server/src/orchestrator/unified/run-state.ts";
import { runUnifiedTurn } from "../packages/server/src/orchestrator/unified/unified-runner.ts";
import { createPersonalAgentServer } from "../packages/server/src/server/app.ts";
import { DialogBroker } from "../packages/server/src/server/dialog-broker.ts";
import { PreviewManager } from "../packages/server/src/server/preview-manager.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";

describe("P-1004-F2: PiRpc unified executor, loopback bridge, and live unified HTTP routes", () => {
	it("createPiRpcUnifiedExecutor bridges /ready, /board/add, /board/post and captures actualModel", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-f2-exec-"));
		const db = openUnifiedDatabase(join(dir, "unified.db"));
		const store = new UnifiedRunStore(db);
		const project = store.createProject({
			name: "Bridge Exec Project",
			createdByUserId: "user-alice",
		});
		const mainChat = store.createChat({
			projectId: project.id,
			ownerUserId: "user-alice",
			chatRole: "main",
			title: "Main",
		});

		const spawnedConfigs: PiRpcWorkerOptions[] = [];

		const executor = createPiRpcUnifiedExecutor({
			cwd: dir,
			workerFactory: (opts): UnifiedRpcWorkerLike => {
				spawnedConfigs.push(opts);
				const listeners = new Set<SessionEventListener>();
				const bridgeUrl = opts.env?.PA_TEAM_BRIDGE_URL ?? "";
				const bridgeToken = opts.env?.PA_TEAM_BRIDGE_TOKEN ?? "";
				const role = opts.env?.PA_UNIFIED_ROLE ?? "main";

				return {
					async start() {
						await fetch(`${bridgeUrl}/ready`, {
							method: "POST",
							headers: {
								"Content-Type": "application/json",
								Authorization: `Bearer ${bridgeToken}`,
							},
							body: JSON.stringify({
								activeTools: ["read", "board_post"],
								actualModel: { provider: "openai", model: "gpt-5-mini", thinkingLevel: "low" },
							}),
						});
					},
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
						const emit = (delta: string) => {
							for (const fn of listeners) {
								fn({
									type: "message_update",
									assistantMessageEvent: { type: "text_delta", delta },
								} as unknown as Parameters<SessionEventListener>[0]);
							}
						};

						if (role === "main" && !prompt.includes("已全部结算")) {
							const addRes = await fetch(`${bridgeUrl}/board/add`, {
								method: "POST",
								headers: {
									"Content-Type": "application/json",
									Authorization: `Bearer ${bridgeToken}`,
								},
								body: JSON.stringify({
									profile: "scout",
									name: "scout-1",
									brief: "请检查目录结构",
								}),
							});
							assert.equal(addRes.status, 200);
							emit("已派发 @scout-1");
							return {
								assistantText: "已派发 @scout-1",
								assistantMessages: [],
								events: [],
								notices: [],
								dialogs: [],
								toolExecutions: [],
								aborted: false,
								disposition: "started",
							};
						}

						if (role === "subagent") {
							const postRes = await fetch(`${bridgeUrl}/board/post`, {
								method: "POST",
								headers: {
									"Content-Type": "application/json",
									Authorization: `Bearer ${bridgeToken}`,
								},
								body: JSON.stringify({
									mentions: ["main"],
									message: "目录检查完成，一切正常",
								}),
							});
							assert.equal(postRes.status, 200);
							emit("scout-1 完成汇报");
							return {
								assistantText: "scout-1 完成汇报",
								assistantMessages: [],
								events: [],
								notices: [],
								dialogs: [],
								toolExecutions: [],
								aborted: false,
								disposition: "started",
							};
						}

						emit("最终汇总：目录检查通过。");
						return {
							assistantText: "最终汇总：目录检查通过。",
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
				userPrompt: "请并行检查项目结构",
				mainSessionFile: join(dir, "main.jsonl"),
				executor,
			});

			assert.equal(result.usedBoardCollaboration, true);
			assert.equal(result.finalReply, "最终汇总：目录检查通过。");
			assert.equal(result.boardPosts.length, 2);
			assert.equal(spawnedConfigs.length, 3);
			// Verify P-0919 actualModel captured from /ready on subagent run
			const scoutRun = result.allRuns.find((r) => r.instanceName === "scout-1");
			assert.ok(scoutRun);
			assert.deepEqual(scoutRun.actualModel, {
				provider: "openai",
				model: "gpt-5-mini",
				thinkingLevel: "low",
			});
		} finally {
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("createPiRpcUnifiedExecutor preserves partial streamed output when aborted (P-0915)", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-f2-abort-"));
		const db = openUnifiedDatabase(join(dir, "unified.db"));
		const store = new UnifiedRunStore(db);
		const project = store.createProject({
			name: "Abort Project",
			createdByUserId: "user-alice",
		});
		const mainChat = store.createChat({
			projectId: project.id,
			ownerUserId: "user-alice",
			chatRole: "main",
			title: "Main",
		});

		const controller = new AbortController();
		let abortCalled = false;

		const executor = createPiRpcUnifiedExecutor({
			cwd: dir,
			workerFactory: (): UnifiedRpcWorkerLike => {
				const listeners = new Set<SessionEventListener>();
				return {
					async start() {},
					async stop() {},
					async abort() {
						abortCalled = true;
					},
					async getState() {
						return {};
					},
					onEvent(listener) {
						listeners.add(listener);
						return () => listeners.delete(listener);
					},
					async runPromptAndWait(_prompt, options) {
						for (const fn of listeners) {
							fn({
								type: "message_update",
								assistantMessageEvent: { type: "text_delta", delta: "前半段正文" },
							} as unknown as Parameters<SessionEventListener>[0]);
						}
						controller.abort(new Error("user cancel"));
						await new Promise((r) => setTimeout(r, 10));
						return {
							assistantText: "",
							assistantMessages: [],
							events: [],
							notices: [],
							dialogs: [],
							toolExecutions: [],
							aborted: Boolean(options?.signal?.aborted),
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
				userPrompt: "长任务",
				mainSessionFile: join(dir, "main.jsonl"),
				signal: controller.signal,
				executor,
			});

			assert.equal(abortCalled, true);
			assert.equal(result.cancelled, true);
			assert.equal(result.finalReply, "前半段正文");
			assert.equal(result.mainRuns[0]?.status, "cancelled");
		} finally {
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("serves /api/chats/:chatId/messages, /abort, /runs, /api/projects/:id/board, /runs, and /api/pi/commands", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-f2-http-"));
		const db = openPersonalAgentDatabase(join(dir, "pa.db"));
		const store = new PersonalAgentStore(db);
		const dialogBroker = new DialogBroker();
		const previewManager = new PreviewManager();

		const { server } = createPersonalAgentServer({
			store,
			orchestrator: {} as never,
			templates: [],
			previewManager,
			dialogBroker,
			dataDir: dir,
			readPiNativeCommands: async () => [
				{
					name: "skill:team-queue",
					description: "并行派发与同仓写串行约束",
					source: "skill",
					scope: "user",
					origin: "package",
					filePath: "/skills/team-queue/SKILL.md",
				},
			],
			unifiedExecutorFactory: () => async (req) => {
				req.emitTextDelta(`收到：${req.prompt}`);
				return {
					status: "completed",
					finalText: `收到：${req.prompt}`,
					actualModel: { provider: "anthropic", model: "claude-sonnet-4" },
				};
			},
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const port = (server.address() as AddressInfo).port;
		const baseUrl = `http://127.0.0.1:${port}`;

		try {
			// 1. GET /api/pi/commands
			const cmdRes = await fetch(`${baseUrl}/api/pi/commands`);
			assert.equal(cmdRes.status, 200);
			const cmdBody = (await cmdRes.json()) as { commands: Array<{ name: string }> };
			assert.equal(cmdBody.commands.length, 1);
			assert.equal(cmdBody.commands[0]?.name, "skill:team-queue");

			// 2. Create Project and send a message
			const projRes = await fetch(`${baseUrl}/api/projects`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name: "Live Unified Project" }),
			});
			assert.equal(projRes.status, 201);
			const { project, mainChat } = (await projRes.json()) as {
				project: { id: string };
				mainChat: { id: string };
			};

			const msgRes = await fetch(`${baseUrl}/api/chats/${mainChat.id}/messages`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ prompt: "Hello Unified F2" }),
			});
			assert.equal(msgRes.status, 202);

			// Poll briefly until completed
			let runs: Array<{ status: string; outputText: string }> = [];
			for (let i = 0; i < 30; i += 1) {
				const runsRes = await fetch(`${baseUrl}/api/projects/${project.id}/runs`);
				assert.equal(runsRes.status, 200);
				runs = ((await runsRes.json()) as { runs: typeof runs }).runs;
				if (runs.some((r) => r.status === "completed")) break;
				await new Promise((r) => setTimeout(r, 20));
			}
			assert.equal(runs.length, 1);
			assert.equal(runs[0]?.outputText, "收到：Hello Unified F2");

			const boardRes = await fetch(`${baseUrl}/api/projects/${project.id}/board`);
			assert.equal(boardRes.status, 200);
			const boardBody = (await boardRes.json()) as {
				project: { id: string };
				boardMembers: unknown[];
				posts: unknown[];
			};
			assert.equal(boardBody.project.id, project.id);
			assert.deepEqual(boardBody.boardMembers, []);
			assert.deepEqual(boardBody.posts, []);

			// 3. Personal lightweight chat
			const chatRes = await fetch(`${baseUrl}/api/chats`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: "单仓轻量对话" }),
			});
			assert.equal(chatRes.status, 201);
			const { chat } = (await chatRes.json()) as { chat: { id: string } };

			const chatMsgRes = await fetch(`${baseUrl}/api/chats/${chat.id}/messages`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ prompt: "个人对话测试" }),
			});
			assert.equal(chatMsgRes.status, 202);

			let chatRuns: Array<{ status: string; outputText: string }> = [];
			for (let i = 0; i < 30; i += 1) {
				const r = await fetch(`${baseUrl}/api/chats/${chat.id}/runs`);
				assert.equal(r.status, 200);
				chatRuns = ((await r.json()) as { runs: typeof chatRuns }).runs;
				if (chatRuns.some((item) => item.status === "completed")) break;
				await new Promise((res) => setTimeout(res, 20));
			}
			assert.equal(chatRuns.length, 1);
			assert.equal(chatRuns[0]?.outputText, "收到：个人对话测试");

			// 4. Abort endpoint when idle returns ok: true, aborted: false
			const abortRes = await fetch(`${baseUrl}/api/chats/${chat.id}/abort`, { method: "POST" });
			assert.equal(abortRes.status, 200);
			const abortBody = (await abortRes.json()) as { ok: boolean; aborted: boolean };
			assert.equal(abortBody.ok, true);
			assert.equal(abortBody.aborted, false);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
