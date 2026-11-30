import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import {
	createPersonalAgentServer,
	DialogBroker,
	loadRoleTemplatesFromDir,
	openPersonalAgentDatabase,
	PersonalAgentStore,
	PreviewManager,
} from "../../packages/server/src/index.ts";
import { createBoardTestOrchestrator } from "./board-orchestration-fixture.ts";

test("HTTP Board post during an active run wakes the mentioned worker once", async () => {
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
		email: "board-wake@example.com",
		displayName: "Board Owner",
		password: "password-123",
		platformRole: "user",
	});
	const org = store.upsertOrganization({ name: "Board Wake Org", createdByUserId: owner.id });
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
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-http-wake",
					boardRole: "builder",
					brief: "Handle new Board posts while working",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-http-wake"],
					summary: "Initial assignment",
				});
				return;
			}
			if (agentId === "builder-http-wake" && turnIndex === 1) {
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Confirm the public field name",
				});
				signalBuilderStarted();
				await builderGate;
				return;
			}
			if (agentId === "builder-http-wake" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["coordinator"],
					summary: "Processed the concurrent owner update",
				});
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Concurrent post processed",
				});
				return { assistantText: "Concurrent post processed" };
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
	const emittedPosts: number[] = [];

	try {
		const matter = store.createMatter({
			title: "Concurrent HTTP Board post",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const dispatch = orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Start the Board run",
			onBoardPostCreated: ({ post }) => emittedPosts.push(post.postNo),
		});
		await builderStarted;

		const postResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-http-wake"],
				summary: "Owner answered the concurrent clarification",
				body: "Preserve the existing public field name.",
			}),
		});
		assert.equal(postResponse.status, 201);
		const duplicateAnswerResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-http-wake"],
				summary: "Owner answered the concurrent clarification",
				body: "Preserve the existing public field name.",
			}),
		});
		assert.equal(duplicateAnswerResponse.status, 201);
		releaseBuilder();
		const result = await dispatch;

		assert.equal(result.replyText, "Concurrent post processed");
		assert.equal(store.getMatter(matter.id)?.status, "open");
		const builderLaunches = launches.filter((launch) => launch.agentId === "builder-http-wake");
		assert.equal(builderLaunches.length, 2);
		assert.ok(builderLaunches[1]?.turnContext.includes("Owner answered the concurrent clarification"));
		assert.deepEqual(
			emittedPosts.filter((postNo) => postNo === 3),
			[3],
		);
		assert.deepEqual(
			emittedPosts.filter((postNo) => postNo === 4),
			[4],
		);
		assert.equal(store.getBoardPost(matter.id, 3)?.summary, store.getBoardPost(matter.id, 4)?.summary);
		assert.equal(store.getBoardMember(matter.id, "builder-http-wake")?.lastReadPostNo, 4);
	} finally {
		releaseBuilder();
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});

test("answer arriving after cancellation is resumed from its unread Board post", async () => {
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
		email: "board-cancel-answer@example.com",
		displayName: "Board Owner",
		password: "password-123",
		platformRole: "user",
	});
	const org = store.upsertOrganization({ name: "Board Cancel Answer Org", createdByUserId: owner.id });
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
	const { orchestrator, launches, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-cancel-answer",
					boardRole: "builder",
					brief: "Ask for a decision and resume after cancellation",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-cancel-answer"],
					summary: "Initial work before user cancellation",
				});
				return;
			}
			if (agentId === "builder-cancel-answer" && turnIndex === 1) {
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Confirm behavior before implementation",
				});
				signalBuilderStarted();
				await builderGate;
				return;
			}
			if (agentId === "builder-cancel-answer" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["coordinator"],
					summary: "Continued after the cancellation-race answer",
				});
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Resumed after the cancellation-race answer",
				});
				return { assistantText: "Resumed after the cancellation-race answer" };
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
	let matterId = "";

	try {
		const createResponse = await fetch(`${baseUrl}/api/matters`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				prompt: "Start the Board run",
				orgId: org.id,
				collaborationMode: "board",
				coordinatorMemberId: "product-manager",
			}),
		});
		assert.equal(createResponse.status, 202);
		const created = (await createResponse.json()) as { matter: { id: string } };
		matterId = created.matter.id;
		await builderStarted;

		const cancellation = orchestrator.abortMatter(matterId);
		const answer = fetch(`${baseUrl}/api/matters/${matterId}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-cancel-answer"],
				summary: "Owner answers while cancellation is settling",
				body: "Keep the existing public field name.",
			}),
		});
		for (let attempt = 0; attempt < 100 && store.getLatestBoardPostNo(matterId) < 3; attempt += 1) {
			await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
		}
		assert.equal(store.getLatestBoardPostNo(matterId), 3);
		releaseBuilder();
		assert.equal(await cancellation, true);
		assert.equal((await answer).status, 201);

		for (let attempt = 0; attempt < 100; attempt += 1) {
			if (turnCounts.get("builder-cancel-answer") === 2 && !orchestrator.isMatterRunning(matterId)) break;
			await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
		}
		assert.equal(turnCounts.get("builder-cancel-answer"), 2);
		assert.equal(store.getMatter(matterId)?.status, "open");
		assert.ok(
			launches.some(
				(launch) =>
					launch.agentId === "builder-cancel-answer" &&
					launch.turnContext.includes("Owner answers while cancellation is settling"),
			),
		);
		assert.equal(store.getBoardMember(matterId, "builder-cancel-answer")?.lastReadPostNo, 3);
		const messages = store.listMessages(matterId, "user");
		assert.ok(messages.some((message) => message.metadata?.cancelReason === "user"));
		assert.equal(messages.at(-1)?.content, "Resumed after the cancellation-race answer");
		assert.equal(store.getBoardPost(matterId, 3)?.summary, "Owner answers while cancellation is settling");
	} finally {
		releaseBuilder();
		await orchestrator.shutdown();
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});

test("answer queued before cancellation remains unread for the next explicit run", async () => {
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
		email: "board-answer-cancel@example.com",
		displayName: "Board Owner",
		password: "password-123",
		platformRole: "user",
	});
	const org = store.upsertOrganization({ name: "Board Answer Cancel Org", createdByUserId: owner.id });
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
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-answer-cancel",
					boardRole: "builder",
					brief: "Wait for a human decision before continuing",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-answer-cancel"],
					summary: "Initial work before answer-first cancellation",
				});
				return;
			}
			if (agentId === "builder-answer-cancel" && turnIndex === 1) {
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Choose whether the public field remains optional",
				});
				signalBuilderStarted();
				await builderGate;
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Explicit continuation read the preserved human answer",
				});
				return { assistantText: "Explicit continuation read the preserved human answer" };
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
			title: "Board answer before cancellation",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const firstRun = orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Start and ask for a decision" });
		await builderStarted;

		const answerResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-answer-cancel"],
				summary: "Owner chooses to keep the field optional",
			}),
		});
		assert.equal(answerResponse.status, 201);
		assert.equal(store.getLatestBoardPostNo(matter.id), 3);
		const cancellation = orchestrator.abortMatter(matter.id);
		releaseBuilder();
		assert.equal(await cancellation, true);
		const interruptedRun = await firstRun;

		assert.match(interruptedRun.replyText, /已中断执行/);
		assert.equal(store.getBoardMember(matter.id, "builder-answer-cancel")?.lastReadPostNo, 0);
		assert.equal(store.getBoardPost(matter.id, 3)?.summary, "Owner chooses to keep the field optional");
		assert.ok(
			store
				.listEvents(matter.id, { eventType: "monitor_alert" })
				.events.some((event) => event.payload.reason === "user_cancelled"),
		);

		const resumed = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Continue after checking the interrupted work",
		});
		assert.equal(resumed.replyText, "Explicit continuation read the preserved human answer");
		assert.ok(
			launches.some(
				(launch) =>
					launch.agentId === "coordinator" &&
					launch.turnContext.includes("Owner chooses to keep the field optional"),
			),
		);
	} finally {
		releaseBuilder();
		await orchestrator.shutdown();
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});
