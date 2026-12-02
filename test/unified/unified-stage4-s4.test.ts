import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BackgroundCommandService, UnifiedChatRuntime } from "../../packages/server/src/orchestrator/unified/index.ts";
import { openPersonalAgentDatabase } from "../../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../../packages/server/src/storage/repositories.ts";
import unifiedBoardExtension from "../../pi-extensions/unified-board/index.ts";

describe("P-1010 S4: background_command service, command.settled bus, and interrupted TaskRun explicit resume", () => {
	it("1. runs background command with bounded output truncation and fires onSettled once", async () => {
		const settled: Array<{ id: string; status: string; tail: string }> = [];
		const svc = new BackgroundCommandService({
			maxOutputBytes: 1024,
			onSettled: (cmd, tail) => {
				settled.push({ id: cmd.id, status: cmd.status, tail });
			},
		});
		try {
			const started = svc.start({
				projectId: "proj_bg_1",
				chatId: "chat_bg_1",
				ownerInstanceName: "main",
				command: `node -e "process.stdout.write('A'.repeat(2500) + 'TAIL_MARKER_OK')"`,
				cwd: process.cwd(),
			});
			assert.equal(started.status, "running");

			// Wait for command to finish
			const deadline = Date.now() + 5000;
			while (svc.get(started.id)?.status === "running" && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 40));
			}

			const finalOut = svc.output(started.id);
			assert.equal(finalOut.command.status, "completed");
			assert.equal(finalOut.command.exitCode, 0);
			assert.equal(finalOut.command.outputTruncated, true);
			assert.ok(Buffer.byteLength(finalOut.output, "utf8") <= 1024);
			assert.ok(finalOut.output.includes("TAIL_MARKER_OK"));
			assert.equal(settled.length, 1);
			assert.ok(settled[0]!.tail.includes("TAIL_MARKER_OK"));
		} finally {
			await svc.dispose({ timeoutMs: 500 });
		}
	});

	it("2. stops a long-running command manually and disposes remaining process trees on shutdown", async () => {
		const svc = new BackgroundCommandService();
		try {
			const cmd1 = svc.start({
				projectId: "proj_bg_2",
				chatId: "chat_bg_2",
				ownerInstanceName: "worker-1",
				command: `node -e "setTimeout(() => {}, 30000)"`,
				cwd: process.cwd(),
			});
			assert.equal(cmd1.status, "running");
			const stopped = await svc.stop(cmd1.id, { timeoutMs: 800 });
			assert.equal(stopped.status, "stopped");

			const cmd2 = svc.start({
				projectId: "proj_bg_2",
				chatId: "chat_bg_2",
				ownerInstanceName: "main",
				command: `node -e "setTimeout(() => {}, 30000)"`,
				cwd: process.cwd(),
			});
			const cmd3 = svc.start({
				projectId: "proj_bg_2",
				chatId: "chat_bg_2",
				ownerInstanceName: "worker-1",
				command: `node -e "setTimeout(() => {}, 30000)"`,
				cwd: process.cwd(),
			});
			await svc.dispose({ timeoutMs: 800 });
			assert.equal(svc.get(cmd2.id)?.status, "stopped");
			assert.equal(svc.get(cmd3.id)?.status, "stopped");
		} finally {
			await svc.dispose({ timeoutMs: 500 });
		}
	});

	it("3. publishes command.settled to SQLite project_events and supports explicit resumeInterruptedRun with ACL", async () => {
		const tmpDir = mkdtempSync(join(tmpdir(), "pa-s4-runtime-"));
		const db = openPersonalAgentDatabase(join(tmpDir, "test.db"));
		const store = new PersonalAgentStore(db);
		const capturedPrompts: string[] = [];
		const runtime = new UnifiedChatRuntime({
			store,
			broadcast: () => {},
			defaultCwd: tmpDir,
			sessionsDir: join(tmpDir, "sessions"),
			executorFactory: () => async (req) => {
				capturedPrompts.push(req.prompt);
				req.emitTextDelta("已按简报完成续接。");
				return { status: "completed", finalText: "已按简报完成续接。" };
			},
		});

		try {
			const ownerUser = store.createUser({
				email: "owner@s4.local",
				displayName: "Owner",
				password: "password1234",
			});
			const viewerUser = store.createUser({
				email: "viewer@s4.local",
				displayName: "Viewer",
				password: "password1234",
			});
			const { project, mainChat } = store.unified.createProject({
				name: "S4 Runtime Test",
				createdByUserId: ownerUser.id,
			});
			store.unified.upsertProjectMember(project.id, viewerUser.id, "viewer");

			// 3a. Background command settlement publishes `command.settled` to project_events for main
			const cmd = runtime.getBackgroundCommands().start({
				projectId: project.id,
				chatId: mainChat.id,
				ownerInstanceName: "worker-1",
				command: `node -e "console.log('BG_SETTLED_EVENT_OK')"`,
				cwd: tmpDir,
			});
			const deadline = Date.now() + 5000;
			while (runtime.getBackgroundCommands().get(cmd.id)?.status === "running" && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 40));
			}
			const events = runtime.getRunStore().events.listUnconsumedEvents(project.id, "main");
			const settledEvent = events.find((e) => e.eventType === "command.settled");
			assert.ok(settledEvent, "expected command.settled event in project_events");
			assert.equal(settledEvent.producer, "background_command");
			assert.ok(String(settledEvent.payload.outputTail ?? "").includes("BG_SETTLED_EVENT_OK"));

			// 3b. Seed an interrupted TaskRun and a completed TaskRun
			const interruptedRun = runtime.getRunStore().createTaskRun({
				chatId: mainChat.id,
				projectId: project.id,
				parentRunId: null,
				instanceName: "main",
				profileId: null,
				tools: ["read"],
				initiatorUserId: ownerUser.id,
				title: "架构梳理中断任务",
				triggerSource: "user_main",
			});
			runtime.getRunStore().transitionTaskRunStatus(interruptedRun.id, "running");
			runtime.getRunStore().appendTaskRunOutputText(interruptedRun.id, "中断前半截分析结论_XYZ");
			runtime.getRunStore().transitionTaskRunStatus(interruptedRun.id, "interrupted");

			const completedRun = runtime.getRunStore().createTaskRun({
				chatId: mainChat.id,
				projectId: project.id,
				parentRunId: null,
				instanceName: "main",
				profileId: null,
				tools: ["read"],
				initiatorUserId: ownerUser.id,
				title: "已完成任务",
				triggerSource: "user_main",
			});
			runtime.getRunStore().transitionTaskRunStatus(completedRun.id, "running");
			runtime.getRunStore().transitionTaskRunStatus(completedRun.id, "completed");

			// Viewer cannot resume
			await assert.rejects(
				() =>
					runtime.resumeInterruptedRun({
						projectId: project.id,
						runId: interruptedRun.id,
						userId: viewerUser.id,
					}),
				/无权续接/,
			);

			// Non-interrupted run cannot be resumed
			await assert.rejects(
				() =>
					runtime.resumeInterruptedRun({
						projectId: project.id,
						runId: completedRun.id,
						userId: ownerUser.id,
					}),
				/仅支持续接 interrupted/,
			);

			// Owner resumes interrupted run with briefing
			const resumed = await runtime.resumeInterruptedRun({
				projectId: project.id,
				runId: interruptedRun.id,
				userId: ownerUser.id,
				note: "请继续补齐测试",
			});
			assert.equal(resumed.resumedFromRunId, interruptedRun.id);
			assert.equal(resumed.accepted, true);
			await runtime.waitForIdle(mainChat.id);

			// Prompt #1 is the explicit resume briefing; Prompt #2 is the single-batch wakeup consuming `command.settled`
			assert.equal(capturedPrompts.length, 2);
			assert.ok(capturedPrompts[0]!.includes("[显式续接简报"));
			assert.ok(capturedPrompts[0]!.includes("架构梳理中断任务"));
			assert.ok(capturedPrompts[0]!.includes("中断前半截分析结论_XYZ"));
			assert.ok(capturedPrompts[0]!.includes("请继续补齐测试"));
			assert.ok(capturedPrompts[1]!.includes("command.settled"));
		} finally {
			runtime.closeAll();
			db.close();
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("4. unified-board Pi extension registers background_command strictly when PA_UNIFIED_HAS_BASH=1", () => {
		const toolsWithBash: string[] = [];
		unifiedBoardExtension(
			{
				registerTool(def) {
					toolsWithBash.push(def.name);
				},
				on() {},
			},
			{
				PA_TEAM_BRIDGE_URL: "http://127.0.0.1:1",
				PA_TEAM_BRIDGE_TOKEN: "tok",
				PA_UNIFIED_ROLE: "subagent",
				PA_UNIFIED_HAS_BASH: "1",
			},
		);
		assert.ok(toolsWithBash.includes("background_command"));
		assert.ok(toolsWithBash.includes("report_artifacts"));

		const toolsWithoutBash: string[] = [];
		unifiedBoardExtension(
			{
				registerTool(def) {
					toolsWithoutBash.push(def.name);
				},
				on() {},
			},
			{
				PA_TEAM_BRIDGE_URL: "http://127.0.0.1:1",
				PA_TEAM_BRIDGE_TOKEN: "tok",
				PA_UNIFIED_ROLE: "subagent",
				PA_UNIFIED_HAS_BASH: "0",
			},
		);
		assert.ok(!toolsWithoutBash.includes("background_command"));
		assert.ok(toolsWithoutBash.includes("report_artifacts"));
	});

	it("5. appendTaskRunArtifacts deduplicates repeated space_doc entries by docId in place", () => {
		const tmpDir = mkdtempSync(join(tmpdir(), "pa-s4-dedupe-"));
		const db = openPersonalAgentDatabase(join(tmpDir, "test.db"));
		const store = new PersonalAgentStore(db);
		const runtime = new UnifiedChatRuntime({
			store,
			broadcast: () => {},
			defaultCwd: tmpDir,
			sessionsDir: join(tmpDir, "sessions"),
		});
		try {
			const owner = store.ensureLocalBootstrapAdmin("Dedupe Owner");
			const { project, mainChat } = store.unified.createProject({
				name: "Dedupe Project",
				createdByUserId: owner.id,
			});
			const run = runtime.getRunStore().createTaskRun({
				chatId: mainChat.id,
				projectId: project.id,
				parentRunId: null,
				instanceName: "scout-1",
				profileId: "builtin:scout",
				tools: ["read"],
				initiatorUserId: owner.id,
				title: "Dedupe Run",
				triggerSource: "main_delegation",
			});
			runtime.getRunStore().appendTaskRunArtifacts(run.id, [
				{
					kind: "space_doc",
					label: "Scout Live Report",
					docId: "doc_same_1",
					path: "agents/scout-1/artifacts/doc_same_1.md",
				},
			]);
			const afterSecond = runtime.getRunStore().appendTaskRunArtifacts(run.id, [
				{
					kind: "space_doc",
					label: "Scout Live Report (含 Token)",
					docId: "doc_same_1",
					path: "agents/scout-1/artifacts/doc_same_1.md",
				},
				{ kind: "workspace_file", label: "README.md", path: "README.md" },
			]);
			assert.equal(afterSecond.length, 2);
			assert.equal(afterSecond[0]?.docId, "doc_same_1");
			assert.equal(afterSecond[0]?.label, "Scout Live Report (含 Token)");
			assert.equal(afterSecond[1]?.path, "README.md");
		} finally {
			runtime.closeAll();
			db.close();
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});
