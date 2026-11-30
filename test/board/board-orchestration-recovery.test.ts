import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
	createPersonalAgentServer,
	DialogBroker,
	loadRoleTemplatesFromDir,
	openPersonalAgentDatabase,
	PersonalAgentStore,
	PreviewManager,
} from "../../packages/server/src/index.ts";
import { closeHttpServer } from "../../packages/server/src/server/http-lifecycle.ts";
import { createBoardTestOrchestrator } from "./board-orchestration-fixture.ts";

test("Board worker session survives orchestrator restart and explicit recovery", async () => {
	const root = mkdtempSync(join(tmpdir(), "pa-board-session-restart-"));
	const dbPath = join(root, "personal-agent.db");
	const sessionDir = join(root, "sessions");
	mkdirSync(sessionDir, { recursive: true });
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	let db = openPersonalAgentDatabase(dbPath);
	let store = new PersonalAgentStore(db);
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
	const matter = store.createMatter({
		title: "Board session recovery",
		leadMemberId: "product-manager",
		collaborationMode: "board",
		coordinatorMemberId: "product-manager",
		orgId: org.id,
	});
	const firstHost = createBoardTestOrchestrator({
		store,
		templates,
		sessionDir,
		noSession: false,
		async onWorkerTurn({ agentId, callTool }) {
			if (agentId !== "coordinator") return;
			await callTool("post_to_board", {
				kind: "summary",
				mentions: [],
				summary: "First host recorded a checkpoint",
			});
			return { assistantText: "First host recorded a checkpoint" };
		},
	});
	let secondHost: ReturnType<typeof createBoardTestOrchestrator> | undefined;
	try {
		const firstResult = await firstHost.orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Start the Board run",
		});
		assert.equal(firstResult.replyText, "First host recorded a checkpoint");
		const firstSession = store.listWorkerSessions({ matterId: matter.id })[0];
		assert.ok(firstSession?.sessionFile);
		assert.equal(store.getBoardMember(matter.id, "coordinator")?.status, "waiting");

		store.updateBoardMemberState(matter.id, "coordinator", { status: "working" });
		db.prepare("UPDATE worker_sessions SET status = 'active' WHERE id = ?").run(firstSession.id);
		await firstHost.orchestrator.shutdown();
		db.close();

		db = openPersonalAgentDatabase(dbPath);
		store = new PersonalAgentStore(db);
		const recovered = store.markWorkingBoardMembersInterrupted(matter.id);
		assert.deepEqual(
			recovered.map((member) => member.agentId),
			["coordinator"],
		);
		assert.equal(store.getBoardMember(matter.id, "coordinator")?.status, "stopped");
		store.updateBoardMemberState(matter.id, "coordinator", { status: "waiting" });
		secondHost = createBoardTestOrchestrator({
			store,
			templates,
			sessionDir,
			noSession: false,
			async onWorkerTurn({ agentId, callTool }) {
				if (agentId !== "coordinator") return;
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Explicit recovery reused the saved worker session",
				});
				return { assistantText: "Explicit recovery reused the saved worker session" };
			},
		});
		const resumed = await secondHost.orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Continue after reviewing the interrupted work",
		});

		assert.equal(resumed.replyText, "Explicit recovery reused the saved worker session");
		assert.equal(secondHost.launches[0]?.sessionFile, firstSession.sessionFile);
		assert.match(secondHost.launches[0]?.turnContext ?? "", /Previous Board run interruption and resume brief/);
		assert.match(secondHost.launches[0]?.turnContext ?? "", /host stopped unexpectedly/);
		assert.ok(store.getBoardPost(matter.id, 2));
	} finally {
		await firstHost.orchestrator.shutdown();
		await secondHost?.orchestrator.shutdown();
		db.close();
		rmSync(root, { recursive: true, force: true });
	}
});

test("host shutdown drops an incomplete Board HTTP request before settling the active run", async () => {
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
		async onWorkerTurn({ agentId, callTool }) {
			if (agentId === "coordinator") {
				await callTool("spawn_board_agent", {
					agentId: "builder-shutdown-inflight",
					boardRole: "builder",
					brief: "Work remains active while the host closes its listener",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-shutdown-inflight"],
					summary: "Assignment stays unread during shutdown",
				});
				return;
			}
			if (agentId === "builder-shutdown-inflight") {
				signalBuilderStarted();
				await builderGate;
			}
		},
	});
	const previewManager = new PreviewManager();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager,
		requireAuth: false,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;
	let signalPartialPostAccepted!: () => void;
	const partialPostAccepted = new Promise<void>((resolveAccepted) => {
		signalPartialPostAccepted = resolveAccepted;
	});

	try {
		const matter = store.createMatter({
			title: "Board listener shutdown boundary",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const postPath = `/api/matters/${encodeURIComponent(matter.id)}/board/posts`;
		server.on("request", (incoming) => {
			if (incoming.method === "POST" && incoming.url === postPath) signalPartialPostAccepted();
		});
		const dispatchResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/messages`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ prompt: "Start Board work before listener shutdown", mode: "dispatch" }),
		});
		assert.equal(dispatchResponse.status, 202);
		await builderStarted;

		const partialRequest = httpRequest(`${baseUrl}${postPath}`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "Content-Length": "120" },
		});
		const partialRequestResult = new Promise<number | null>((resolveResult) => {
			partialRequest.once("response", (response) => {
				response.resume();
				response.once("end", () => resolveResult(response.statusCode ?? null));
				response.once("aborted", () => resolveResult(null));
			});
			partialRequest.once("error", () => resolveResult(null));
		});
		partialRequest.write('{"kind":"clarification","mentions":["builder-shutdown-inflight"],"summary":"incomplete');
		await partialPostAccepted;

		const listenerClosed = closeHttpServer(server);
		const latePostResponse = await fetch(`${baseUrl}${postPath}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ kind: "clarification", summary: "Request after listener close" }),
		})
			.then((response) => response.status)
			.catch(() => null);
		const shutdown = orchestrator.shutdown();
		releaseBuilder();
		await Promise.all([shutdown, listenerClosed]);
		assert.notEqual(await partialRequestResult, 201);
		assert.equal(latePostResponse, null);
		assert.equal(store.getLatestBoardPostNo(matter.id), 1);
		assert.equal(store.getBoardPost(matter.id, 1)?.summary, "Assignment stays unread during shutdown");
		assert.equal(store.getBoardMember(matter.id, "builder-shutdown-inflight")?.lastReadPostNo, 0);
		assert.match(store.listMessages(matter.id, "user").at(-1)?.content ?? "", /服务关闭中断/);
		assert.ok(
			store
				.listEvents(matter.id, { eventType: "monitor_alert" })
				.events.some((event) => event.payload.reason === "host_shutdown_interrupted"),
		);
	} finally {
		releaseBuilder();
		await orchestrator.shutdown();
		await previewManager.stopAll();
		if (server.listening) await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});

test("Board answers accepted during shutdown stay unread without a failed auto-resume", async () => {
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
	const owner = store.createUser({
		email: "board-answer-shutdown@example.com",
		displayName: "Board Owner",
		password: "password-123",
		platformRole: "user",
	});
	const org = store.upsertOrganization({ name: "Board Answer Shutdown Org", createdByUserId: owner.id });
	store.upsertOrgMember({ orgId: org.id, userId: owner.id, orgRole: "org_owner" });
	const ownerCookie = `pa_session=${store.createSession(owner.id).rawToken}`;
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
		async onWorkerTurn({ agentId, callTool }) {
			if (agentId === "coordinator") {
				await callTool("spawn_board_agent", {
					agentId: "builder-shutdown-answer",
					boardRole: "builder",
					brief: "Wait for a human decision during host shutdown",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-shutdown-answer"],
					summary: "Start work that needs a decision",
				});
				return;
			}
			if (agentId === "builder-shutdown-answer") {
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Confirm the public field behavior",
				});
				signalBuilderStarted();
				await builderGate;
			}
		},
	});
	const previewManager = new PreviewManager();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager,
		requireAuth: true,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;

	try {
		const matter = store.createMatter({
			title: "Board answer during shutdown",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const dispatchResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/messages`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({ prompt: "Start the Board work", mode: "dispatch" }),
		});
		assert.equal(dispatchResponse.status, 202);
		await builderStarted;

		const shutdown = orchestrator.shutdown();
		assert.equal(orchestrator.isShuttingDown(), true);
		const answerResponsePromises = [
			"Keep the public field optional",
			"Preserve the existing default for older clients",
		].map((summary) =>
			fetch(`${baseUrl}/api/matters/${matter.id}/board/posts`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Cookie: ownerCookie },
				body: JSON.stringify({
					kind: "clarification",
					mentions: ["builder-shutdown-answer"],
					summary,
				}),
			}),
		);
		for (let attempt = 0; attempt < 100 && store.getLatestBoardPostNo(matter.id) < 4; attempt += 1) {
			await new Promise((resolveWait) => setTimeout(resolveWait, 10));
		}
		assert.deepEqual(
			[store.getBoardPost(matter.id, 3)?.summary, store.getBoardPost(matter.id, 4)?.summary].sort(),
			["Keep the public field optional", "Preserve the existing default for older clients"].sort(),
		);

		releaseBuilder();
		await shutdown;
		const answerResponses = await Promise.all(answerResponsePromises);
		assert.deepEqual(
			answerResponses.map((response) => response.status),
			[201, 201],
		);
		await new Promise<void>((resolveTurn) => setImmediate(resolveTurn));

		assert.equal(launches.length, 2);
		assert.equal(store.getBoardMember(matter.id, "builder-shutdown-answer")?.lastReadPostNo, 0);
		assert.deepEqual(
			[store.getBoardPost(matter.id, 3)?.summary, store.getBoardPost(matter.id, 4)?.summary].sort(),
			["Keep the public field optional", "Preserve the existing default for older clients"].sort(),
		);
		assert.ok(
			!store
				.listMessages(matter.id, "user")
				.some((message) => message.content.includes("Orchestrator is shutting down")),
		);
	} finally {
		releaseBuilder();
		await orchestrator.shutdown();
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});
