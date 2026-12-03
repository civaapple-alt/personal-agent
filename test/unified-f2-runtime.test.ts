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
			prepareWebAccess: async () => ({
				entry: "/tmp/test-web-access.ts",
				tools: ["web_search", "get_search_content", "fetch_content"],
				env: { EXA_API_KEY: "fixture-only" },
			}),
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
								activeTools: ["read", "report_artifacts"],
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

						if (role === "main" && !prompt.includes("已结算")) {
							const invokeRes = await fetch(`${bridgeUrl}/subagents/invoke`, {
								method: "POST",
								headers: {
									"Content-Type": "application/json",
									Authorization: `Bearer ${bridgeToken}`,
								},
								body: JSON.stringify({
									profile: "scout",
									instanceName: "scout-1",
									title: "检查目录结构",
									task: "请检查目录结构",
								}),
							});
							assert.equal(invokeRes.status, 200);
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
							const artRes = await fetch(`${bridgeUrl}/subagents/artifacts`, {
								method: "POST",
								headers: {
									"Content-Type": "application/json",
									Authorization: `Bearer ${bridgeToken}`,
								},
								body: JSON.stringify({
									artifacts: [{ kind: "note", label: "目录检查通过" }],
								}),
							});
							assert.equal(artRes.status, 200);
							emit("scout-1 完成汇报");
							return {
								assistantText: "scout-1 完成汇报",
								assistantMessages: [],
								events: [],
								notices: [],
								dialogs: [],
								toolExecutions: [
									{
										toolCallId: "next-1",
										toolName: "suggest_next_steps",
										args: { suggestions: [{ label: "继续", prompt: "继续工作" }] },
										isError: false,
									},
									{
										toolCallId: "search-1",
										toolName: "web_search",
										args: { query: "test" },
										result: {
											structuredContent: {
												queries: [
													{ results: [{ title: "Result", url: "https://example.org/page?key=secret" }] },
												],
											},
										},
										isError: false,
									},
								],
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

			assert.equal(result.usedSubagents, true);
			assert.equal(result.finalReply, "最终汇总：目录检查通过。");
			assert.equal(spawnedConfigs.length, 3);
			for (const config of spawnedConfigs) {
				const tools = config.args?.[config.args.indexOf("--tools") + 1] ?? "";
				assert.ok(tools.split(",").includes("visualize"));
				assert.ok(tools.split(",").includes("suggest_next_steps"));
				assert.ok(tools.split(",").includes("web_search"));
				assert.equal(config.env?.EXA_API_KEY, "fixture-only");
			}
			// Verify P-0919 actualModel captured from /ready on subagent run
			const scoutRun = result.allRuns.find((r) => r.instanceName === "scout-1");
			assert.ok(scoutRun);
			assert.equal(scoutRun.artifacts?.length, 1);
			assert.deepEqual(store.getTaskRun(scoutRun.id)?.toolCards?.[0]?.args, {
				suggestions: [{ label: "继续", prompt: "继续工作" }],
			});
			assert.deepEqual(store.getTaskRun(scoutRun.id)?.toolCards?.[1]?.args, {
				failed: false,
				links: [{ title: "Result", url: "https://example.org/page" }],
			});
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

	it("P-1005 S2: bridges read_space/save_space_page, DialogBroker approvals, image/file attachments, and SSE deltas", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-s2-parity-"));
		const db = openPersonalAgentDatabase(join(dir, "pa.db"));
		const store = new PersonalAgentStore(db, { spacesDir: join(dir, "spaces") });
		const dialogBroker = new DialogBroker();
		const previewManager = new PreviewManager();

		const capturedImages: Array<unknown> = [];
		const capturedPrompts: string[] = [];
		let capturedSpaceDocId = "";
		let dialogApproved: boolean | undefined;

		const { server } = createPersonalAgentServer({
			store,
			previewManager,
			dialogBroker,
			defaultWorkspacesRoot: dir,
			dataDir: dir,
			unifiedExecutorFactory: () => async (req) => {
				capturedPrompts.push(req.prompt);
				if (req.images) capturedImages.push(...req.images);

				// 1. Stream incremental deltas over SSE
				req.emitTextDelta("第一段流式输出 · ");

				// 2. Main calls save_space_page + read_space through spaceTools
				assert.ok(req.spaceTools, "Main turn must mount spaceTools");
				const saved = (await req.spaceTools.saveSpacePage({
					title: "S2 架构方案",
					docType: "docs",
					content: "# S2 方案\n\n已通过统一底座保存。",
				})) as { page: { id: string; revision: number } };
				capturedSpaceDocId = saved.page.id;
				assert.equal(saved.page.revision, 1);

				const listed = (await req.spaceTools.readSpace({ docType: "docs" })) as {
					pages: Array<{ id: string; title: string }>;
				};
				assert.ok(listed.pages.some((p) => p.id === saved.page.id));

				// 3. Request human approval via DialogBroker
				const response = await dialogBroker.requestApproval({
					matterId: req.run.chatId,
					member: { id: req.instanceName, displayName: "Main Agent" },
					request: {
						type: "extension_ui_request",
						id: "dlg_s2_confirm_1",
						method: "confirm",
						title: "确认执行受控操作",
						message: "是否允许继续执行？",
					},
				});
				dialogApproved = "confirmed" in response ? response.confirmed : false;

				req.emitTextDelta(dialogApproved ? "已获批完成" : "已拒绝");
				return {
					status: "completed",
					finalText: `第一段流式输出 · ${dialogApproved ? "已获批完成" : "已拒绝"}`,
				};
			},
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const port = (server.address() as AddressInfo).port;
		const baseUrl = `http://127.0.0.1:${port}`;

		try {
			// Create a Project with its shared Git Space
			const projRes = await fetch(`${baseUrl}/api/projects`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name: "S2 Parity Project" }),
			});
			assert.equal(projRes.status, 201);
			const { project, mainChat } = (await projRes.json()) as {
				project: { id: string; sharedSpaceId: string | null };
				mainChat: { id: string };
			};
			assert.ok(project.sharedSpaceId);

			// Open real SSE stream to verify unified_chat_* and dialog_requested events
			const sseAbort = new AbortController();
			const sseEvents: Array<{ event: string; data: unknown }> = [];
			const sseRes = await fetch(`${baseUrl}/api/events`, { signal: sseAbort.signal });
			assert.equal(sseRes.status, 200);
			const reader = sseRes.body!.getReader();
			const decoder = new TextDecoder();
			let sseBuf = "";
			const pumpSse = (async () => {
				try {
					while (true) {
						const { done, value } = await reader.read();
						if (done) break;
						sseBuf += decoder.decode(value, { stream: true });
						let sepIdx = sseBuf.indexOf("\n\n");
						while (sepIdx >= 0) {
							const frame = sseBuf.slice(0, sepIdx);
							sseBuf = sseBuf.slice(sepIdx + 2);
							let event = "";
							let dataLine = "";
							for (const line of frame.split("\n")) {
								if (line.startsWith("event:")) event = line.slice(6).trim();
								if (line.startsWith("data:")) dataLine = line.slice(5).trim();
							}
							if (event && dataLine) {
								try {
									sseEvents.push({ event, data: JSON.parse(dataLine) });
								} catch {
									// ignore
								}
							}
							sepIdx = sseBuf.indexOf("\n\n");
						}
					}
				} catch {
					// closed
				}
			})();

			// Send message with 1x1 PNG image + text file attachment
			const tinyPngBase64 =
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN9sAAAAASUVORK5CYII=";
			const msgRes = await fetch(`${baseUrl}/api/chats/${mainChat.id}/messages`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					prompt: "请分析附件并保存方案",
					images: [{ name: "pixel.png", mimeType: "image/png", data: tinyPngBase64 }],
					files: [{ kind: "file", name: "notes.md", mimeType: "text/markdown", content: "重要上下文 42" }],
				}),
			});
			assert.equal(msgRes.status, 202);

			// Wait until DialogBroker dialog appears in /api/projects/:id/board
			let pendingDialogs: Array<{ id: string }> = [];
			for (let i = 0; i < 40; i += 1) {
				const bRes = await fetch(`${baseUrl}/api/projects/${project.id}/board`);
				assert.equal(bRes.status, 200);
				pendingDialogs = ((await bRes.json()) as { pendingDialogs?: Array<{ id: string }> }).pendingDialogs ?? [];
				if (pendingDialogs.length > 0) break;
				await new Promise((r) => setTimeout(r, 20));
			}
			assert.equal(pendingDialogs.length, 1);
			assert.equal(pendingDialogs[0]?.id, "dlg_s2_confirm_1");

			// Respond to unified dialog via POST /api/dialogs/:id/respond
			const respondRes = await fetch(`${baseUrl}/api/dialogs/dlg_s2_confirm_1/respond`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ confirmed: true }),
			});
			assert.equal(respondRes.status, 200);

			// Wait for run settlement
			let settledRun: { status: string; outputText: string } | undefined;
			for (let i = 0; i < 40; i += 1) {
				const rRes = await fetch(`${baseUrl}/api/chats/${mainChat.id}/runs`);
				const rBody = (await rRes.json()) as { runs: Array<{ status: string; outputText: string }> };
				settledRun = rBody.runs.find((r) => r.status === "completed");
				if (settledRun) break;
				await new Promise((r) => setTimeout(r, 20));
			}
			assert.ok(settledRun);
			assert.equal(settledRun.outputText, "第一段流式输出 · 已获批完成");
			assert.equal(dialogApproved, true);

			// Verify attachments reached executor
			assert.equal(capturedImages.length, 1);
			assert.ok(capturedPrompts[0]?.includes('<attached_file name="notes.md">'));
			assert.ok(capturedPrompts[0]?.includes("重要上下文 42"));

			// Verify Space document persisted in project's Git Space
			assert.ok(capturedSpaceDocId);
			const spaceDocs = store.spaces.listDocuments({ spaceId: project.sharedSpaceId! });
			assert.ok(spaceDocs.some((d) => d.id === capturedSpaceDocId && d.title === "S2 架构方案"));

			// Verify real SSE events arrived
			assert.ok(sseEvents.some((e) => e.event === "unified_chat_started"));
			assert.ok(sseEvents.some((e) => e.event === "unified_chat_delta"));
			assert.ok(sseEvents.some((e) => e.event === "dialog_requested"));
			assert.ok(sseEvents.some((e) => e.event === "dialog_resolved"));
			assert.ok(sseEvents.some((e) => e.event === "space_page_updated"));
			assert.ok(sseEvents.some((e) => e.event === "unified_chat_settled"));

			sseAbort.abort();
			await pumpSse;
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
