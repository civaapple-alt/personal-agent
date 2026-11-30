import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
	loadRoleTemplatesFromDir,
	openPersonalAgentDatabase,
	PersonalAgentStore,
} from "../../packages/server/src/index.ts";
import { createBoardTestOrchestrator } from "./board-orchestration-fixture.ts";

test("Board matter created via Web conversation mode enters runBoardCollaborationTurn without conversation intent hijack", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();

	const { orchestrator, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-web",
					boardRole: "builder",
					brief: "Fix feature from Web conversation mode",
					ownedScope: ["src/index.ts"],
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-web"],
					summary: "Start web conversation task",
				});
				return;
			}
			if (agentId === "builder-web") {
				await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["coordinator"],
					summary: "Task done",
				});
				return { assistantText: "Built via board mode" };
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Final web board summary",
				});
				return { assistantText: "Final coordinator report" };
			}
		},
	});

	try {
		const matter = store.createMatter({
			title: "Web Conversation Board Test",
			leadMemberId: null,
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const userMsg = store.appendMessage({
			matterId: matter.id,
			channel: "user",
			senderType: "user",
			senderId: "usr_local_owner",
			content: "Start board collaboration from conversation endpoint",
			metadata: {
				mode: "conversation",
				workspaceId: null,
				repoPath: process.cwd(),
			},
		});

		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			interactionMode: "conversation",
			existingUserMessageId: userMsg.id,
			prompt: userMsg.content,
		});

		assert.equal(turnCounts.get("coordinator"), 2);
		assert.equal(turnCounts.get("builder-web"), 1);
		assert.equal(store.getMatter(matter.id)?.leadMemberId, "product-manager");
		assert.ok(store.getBoardMember(matter.id, "coordinator"));
		assert.ok(store.getBoardMember(matter.id, "builder-web"));
		assert.equal(result.replyText, "Final coordinator report");
	} finally {
		db.close();
	}
});

test("cancelled Board worker keeps unread post cursor available for explicit continuation", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator, launches } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-cancel",
					boardRole: "builder",
					brief: "Handle the assigned post",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-cancel"],
					summary: "Assigned work that must remain visible after cancellation",
				});
				return;
			}
			if (agentId === "builder-cancel") {
				signalBuilderStarted();
				await builderGate;
			}
		},
	});

	try {
		const matter = store.createMatter({
			title: "Board cancellation cursor recovery",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const dispatch = orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Assign and pause" });
		await builderStarted;

		const abort = orchestrator.abortMatter(matter.id);
		releaseBuilder();
		assert.equal(await abort, true);
		const result = await dispatch;

		assert.match(result.replyText, /已中断执行/);
		assert.equal(store.getBoardMember(matter.id, "builder-cancel")?.lastReadPostNo, 0);
		assert.equal(store.getBoardMember(matter.id, "builder-cancel")?.status, "waiting");
		assert.equal(
			store.getBoardPost(matter.id, 1)?.summary,
			"Assigned work that must remain visible after cancellation",
		);
		const finalMessage = store.listMessages(matter.id, "user").at(-1);
		assert.equal(finalMessage?.metadata?.aborted, true);
		assert.equal(finalMessage?.metadata?.cancelReason, "user");

		await orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Resume after reviewing the interrupted work" });
		const resumedCoordinator = [...launches].reverse().find((launch) => launch.agentId === "coordinator");
		assert.match(resumedCoordinator?.turnContext ?? "", /Previous Board run interruption and resume brief/);
		assert.match(resumedCoordinator?.turnContext ?? "", /The user stopped the run/);
		assert.match(resumedCoordinator?.turnContext ?? "", /do not blindly replay the interrupted operation/);
		await orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Continue with a fresh task" });
		const cleanCoordinator = [...launches].reverse().find((launch) => launch.agentId === "coordinator");
		assert.doesNotMatch(cleanCoordinator?.turnContext ?? "", /Previous Board run interruption and resume brief/);
	} finally {
		db.close();
	}
});

test("timed out Board worker records failure and keeps unread post cursor", async (t) => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	let signalBuilderStarted!: () => void;
	let releaseBuilder!: () => void;
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const { orchestrator } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-timeout",
					boardRole: "builder",
					brief: "Handle work that will time out",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-timeout"],
					summary: "Assignment remains unread after timeout",
				});
				return;
			}
			if (agentId === "builder-timeout") {
				signalBuilderStarted();
				await builderGate;
			}
		},
	});
	try {
		const matter = store.createMatter({
			title: "Board timeout cursor recovery",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const dispatch = orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Assign and time out",
			timeoutMs: 250,
		});
		await Promise.race([
			builderStarted,
			dispatch.then(() => {
				throw new Error("Board run finished before the builder started");
			}),
		]);
		t.mock.timers.tick(250);
		releaseBuilder();
		const result = await dispatch;

		assert.match(result.replyText, /协作超过时限/);
		assert.equal(result.runResult.aborted, true);
		assert.equal(store.getBoardMember(matter.id, "builder-timeout")?.lastReadPostNo, 0);
		assert.equal(store.getBoardPost(matter.id, 1)?.summary, "Assignment remains unread after timeout");
		const timeoutEvent = store
			.listEvents(matter.id, { eventType: "monitor_alert" })
			.events.find((event) => event.payload.reason === "matter_turn_timeout");
		assert.ok(timeoutEvent);
		const finalMessage = store.listMessages(matter.id, "user").at(-1);
		assert.equal(finalMessage?.metadata?.failed, true);
		assert.match(String(finalMessage?.metadata?.error), /timed out/);
	} finally {
		releaseBuilder();
		t.mock.timers.reset();
		db.close();
	}
});

test("graceful shutdown interrupts Board work and preserves its unread cursor", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-shutdown",
					boardRole: "builder",
					brief: "Handle work interrupted by graceful shutdown",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-shutdown"],
					summary: "Assignment remains unread after graceful shutdown",
				});
				return;
			}
			if (agentId === "builder-shutdown") {
				signalBuilderStarted();
				await builderGate;
			}
		},
	});
	let resumeHost: ReturnType<typeof createBoardTestOrchestrator> | undefined;

	try {
		const matter = store.createMatter({
			title: "Board graceful shutdown recovery",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const dispatch = orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Assign and shut down" });
		await builderStarted;

		const shutdown = orchestrator.shutdown();
		releaseBuilder();
		await shutdown;
		const result = await dispatch;

		assert.match(result.replyText, /服务关闭中断/);
		assert.equal(result.runResult.aborted, true);
		assert.equal(store.getBoardMember(matter.id, "builder-shutdown")?.lastReadPostNo, 0);
		assert.equal(store.getBoardPost(matter.id, 1)?.summary, "Assignment remains unread after graceful shutdown");
		const shutdownEvent = store
			.listEvents(matter.id, { eventType: "monitor_alert" })
			.events.find((event) => event.payload.reason === "host_shutdown_interrupted");
		assert.ok(shutdownEvent);
		const finalMessage = store.listMessages(matter.id, "user").at(-1);
		assert.equal(finalMessage?.metadata?.cancelReason, "shutdown");
		resumeHost = createBoardTestOrchestrator({
			store,
			templates,
			async onWorkerTurn({ agentId }) {
				return agentId === "coordinator"
					? { assistantText: "Continued after checking the shutdown interruption." }
					: undefined;
			},
		});
		await resumeHost.orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Resume after checking the graceful shutdown",
		});
		assert.match(resumeHost.launches[0]?.turnContext ?? "", /Previous Board run interruption and resume brief/);
		assert.match(resumeHost.launches[0]?.turnContext ?? "", /The PA host shut down/);
	} finally {
		releaseBuilder();
		await resumeHost?.orchestrator.shutdown();
		db.close();
	}
});

test("Board step limit is persisted as failure when work remains unresolved", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const { orchestrator, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-loop",
					boardRole: "builder",
					brief: "Continue until the Board reaches its explicit step limit",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-loop"],
					summary: "Begin the repeated progress handoff",
				});
				return;
			}
			if (agentId === "builder-loop") {
				await callTool("post_to_board", {
					kind: "progress",
					mentions: ["coordinator"],
					summary: `Builder progress ${turnIndex}`,
				});
				return;
			}
			if (agentId !== "coordinator") return;
			await callTool("post_to_board", {
				kind: "progress",
				mentions: ["builder-loop"],
				summary: `Continue coordinator wakeup ${turnIndex}`,
			});
		},
	});

	try {
		const matter = store.createMatter({
			title: "Board step limit settlement",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Keep processing coordinator updates",
		});

		assert.equal((turnCounts.get("coordinator") ?? 0) + (turnCounts.get("builder-loop") ?? 0), 48);
		assert.match(result.replyText, /48 个执行步骤的上限/);
		assert.equal(store.getMatter(matter.id)?.status, "open");
		const limitEvent = store
			.listEvents(matter.id, { eventType: "monitor_alert" })
			.events.find((event) => event.payload.reason === "board_step_limit");
		assert.ok(limitEvent);
		const finalMessage = store.listMessages(matter.id, "user").at(-1);
		assert.equal(finalMessage?.metadata?.failed, true);
		assert.match(String(finalMessage?.metadata?.error), /48 个执行步骤/);
	} finally {
		db.close();
	}
});

test("Coordinator failure after a Board tool call is not auto-retried and warns about uncertain side effects", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const sideEffectDir = mkdtempSync(join(tmpdir(), "pa-board-partial-side-effect-"));
	const sideEffectPath = join(sideEffectDir, "external-operation.txt");
	const { orchestrator, launches, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool, emitEvent }) {
			if (agentId !== "coordinator") return;
			if (turnIndex > 1) return { assistantText: "Resumed after inspecting the prior side effect." };
			await callTool("spawn_board_agent", {
				agentId: "builder-partial-coordinator",
				boardRole: "builder",
				brief: "Handle the task after a Coordinator interruption",
			});
			await callTool("post_to_board", {
				kind: "assign",
				mentions: ["builder-partial-coordinator"],
				summary: "Assignment persisted before the Coordinator interruption",
			});
			emitEvent({
				type: "tool_execution_start",
				toolCallId: "coordinator_file_write",
				toolName: "write",
				args: { path: sideEffectPath },
			});
			writeFileSync(sideEffectPath, "External operation completed before the Coordinator interruption.\n", "utf8");
			throw new Error("Coordinator RPC failed after writing a file and posting an assignment");
		},
	});

	try {
		const matter = store.createMatter({
			title: "Coordinator partial side effect",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Write the file and create a Board assignment",
		});
		assert.match(result.replyText, /可能已产生未完整记录的文件或外部副作用/);
		assert.equal(turnCounts.get("coordinator"), 1);
		assert.equal(
			readFileSync(sideEffectPath, "utf8"),
			"External operation completed before the Coordinator interruption.\n",
		);
		assert.ok(
			store
				.listEvents(matter.id, { eventType: "tool_start", order: "asc" })
				.events.some((event) => event.agentId === "coordinator" && event.payload.toolName === "write"),
		);
		assert.equal(
			store.getBoardPost(matter.id, 1)?.summary,
			"Assignment persisted before the Coordinator interruption",
		);
		assert.equal(store.getBoardMember(matter.id, "coordinator")?.status, "stopped");
		const alerts = store.listEvents(matter.id, { eventType: "monitor_alert", order: "asc" }).events;
		assert.ok(alerts.some((event) => event.payload.reason === "worker_execution_failed"));
		assert.equal(
			alerts.some((event) => event.payload.reason === "coordinator_retry"),
			false,
		);
		await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Resume only after checking the file and assignment",
		});
		const resumedCoordinator = [...launches].reverse().find((launch) => launch.agentId === "coordinator");
		assert.match(resumedCoordinator?.turnContext ?? "", /Previous Board run interruption and resume brief/);
		assert.match(resumedCoordinator?.turnContext ?? "", /The previous Board run failed/);
		assert.match(resumedCoordinator?.turnContext ?? "", /Coordinator RPC failed after writing a file/);
	} finally {
		await orchestrator.shutdown();
		rmSync(sideEffectDir, { recursive: true, force: true });
		db.close();
	}
});

test("Coordinator tool activity suppresses retry when persisting its start event fails", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const sideEffectDir = mkdtempSync(join(tmpdir(), "pa-board-event-write-failure-"));
	const sideEffectPath = join(sideEffectDir, "external-operation.txt");
	const appendEvent = store.appendEvent.bind(store);
	let failedToolStartWrites = 0;
	store.appendEvent = (input) => {
		if (input.eventType === "tool_start" && input.agentId === "coordinator") {
			failedToolStartWrites += 1;
			throw new Error("Injected tool_start persistence failure");
		}
		return appendEvent(input);
	};
	const { orchestrator, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, emitEvent }) {
			if (agentId !== "coordinator") return;
			try {
				emitEvent({
					type: "tool_execution_start",
					toolCallId: "coordinator_file_write",
					toolName: "write",
					args: { path: sideEffectPath },
				});
			} catch {
				// The simulated external tool can continue after telemetry persistence fails.
			}
			writeFileSync(sideEffectPath, "External operation completed despite telemetry failure.\n", "utf8");
			throw new Error("Coordinator RPC failed after an unrecorded file write");
		},
	});

	try {
		const matter = store.createMatter({
			title: "Coordinator tool event persistence failure",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Write a file and report the result",
		});
		assert.match(result.replyText, /可能已产生未完整记录的文件或外部副作用/);
		assert.equal(turnCounts.get("coordinator"), 1);
		assert.equal(failedToolStartWrites, 1);
		assert.equal(readFileSync(sideEffectPath, "utf8"), "External operation completed despite telemetry failure.\n");
		const alerts = store.listEvents(matter.id, { eventType: "monitor_alert", order: "asc" }).events;
		assert.ok(alerts.some((event) => event.payload.reason === "worker_execution_failed"));
		assert.equal(
			alerts.some((event) => event.payload.reason === "coordinator_retry"),
			false,
		);
	} finally {
		await orchestrator.shutdown();
		rmSync(sideEffectDir, { recursive: true, force: true });
		db.close();
	}
});
