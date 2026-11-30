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
import { readProcessStartToken } from "../../packages/server/src/storage/process-identity.ts";

import { createStubOrchestrator } from "./storage-board-fixture.ts";

test("process identity reader returns a stable start token for the current host process", () => {
	const token = readProcessStartToken(process.pid);
	assert.ok(token, `Expected a process start token on ${process.platform}`);
	assert.equal(readProcessStartToken(process.pid), token);
});

test("BoardRepo monotonic post_no, lazy body loading, member state, event pagination, and split-channel persistence", () => {
	const db = openPersonalAgentDatabase(":memory:");
	try {
		const store = new PersonalAgentStore(db);
		const org = store.ensureDefaultOrganization();
		store.upsertMember({
			id: "product-manager",
			templateId: "product-manager",
			displayName: "PM",
			roleTitle: "Product Manager",
			isPrimaryContact: true,
			keywords: [],
		});
		store.upsertMember({
			id: "qa-manager",
			templateId: "qa-manager",
			displayName: "QA",
			roleTitle: "QA Manager",
			isPrimaryContact: false,
			keywords: [],
		});
		const matter = store.createMatter({
			title: "Board Storage Test",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		assert.deepEqual(store.getMatterBoardMeta(matter.id), {
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
		});

		// Upsert and update board members
		const m1 = store.upsertBoardMember({
			matterId: matter.id,
			agentId: "coordinator",
			sourceMemberId: "product-manager",
			displayName: "Coordinator",
			boardRole: "coordinator",
			brief: "Orchestrate slices",
			skills: ["pa-self-inspection"],
			ownedScope: ["docs/"],
		});
		assert.equal(m1.status, "waiting");
		const m2 = store.upsertBoardMember({
			matterId: matter.id,
			agentId: "storage-slice",
			displayName: "Storage Builder",
			boardRole: "builder",
			ownedScope: ["packages/server/src/storage/"],
		});
		assert.equal(m2.sourceMemberId, null);
		const updatedMember = store.updateBoardMemberState(matter.id, "storage-slice", {
			status: "working",
			activePostNo: 1,
			lastReadPostNo: 1,
			metrics: { linesAdded: 120, testsPassed: 5, testsTotal: 5 },
		});
		assert.equal(updatedMember?.status, "working");
		assert.equal(updatedMember?.activePostNo, 1);
		assert.equal(store.listBoardMembers(matter.id).length, 2);

		// Create board posts and test monotonic post_no & lazy body
		const heavyBody = `${"A".repeat(5000)}\nFull technical details`;
		const post1 = store.createBoardPost({
			matterId: matter.id,
			authorType: "agent",
			authorId: "coordinator",
			kind: "assign",
			mentions: ["storage-slice"],
			summary: "Assign storage split slice",
			body: heavyBody,
		});
		assert.equal(post1.postNo, 1);

		// Mirroring through MatterRepo.appendMessage shares the same per-matter monotonic post_no sequence
		const collabMsg = store.appendMessage({
			matterId: matter.id,
			channel: "internal_collab",
			senderType: "member",
			senderId: "qa-manager",
			content: "Rework needed on pagination cursor",
			metadata: {
				replyToMemberId: "product-manager",
				verification: { verdict: "changes_requested", summary: "Rework needed", evidence: ["cursor test"] },
			},
		});
		const msgRow = db.prepare("SELECT board_post_no FROM matter_messages WHERE id = ?").get(collabMsg.id) as
			| {
					board_post_no: number | null;
			  }
			| undefined;
		assert.equal(msgRow, undefined, "new collaboration posts must not be written to matter_messages");
		assert.equal(store.getBoardPostBySourceMessageId(matter.id, collabMsg.id)?.postNo, 2);
		assert.equal(
			store.listMessages(matter.id, "internal_collab").find((message) => message.id === collabMsg.id)?.content,
			collabMsg.content,
		);

		const post3 = store.createBoardPost({
			matterId: matter.id,
			authorType: "user",
			authorId: "usr_local_owner",
			kind: "summary",
			refPostNos: [1, 2],
			summary: "Approved final direction",
			body: "Proceed with #2 fixes.",
		});
		assert.equal(post3.postNo, 3);

		const summaries = store.listBoardPostSummaries(matter.id);
		assert.deepEqual(
			summaries.map((s) => s.postNo),
			[1, 2, 3],
		);
		for (const item of summaries) {
			assert.equal("body" in item, false, "Summary listing must not include heavy body");
		}
		assert.equal(summaries[0]?.hasBody, true);
		assert.equal(store.listBoardPostSummaries(matter.id, { afterPostNo: 1 }).length, 2);
		assert.equal(store.getBoardPost(matter.id, 1)?.body, heavyBody);
		assert.equal(store.getBoardPost(matter.id, 2)?.kind, "verify_rework");
		assert.equal(store.getBoardPost(matter.id, 2)?.sourceMessageId, collabMsg.id);
		assert.deepEqual(store.getBoardPost(matter.id, 2)?.sourceMetadata, collabMsg.metadata);
		assert.equal(summaries[1]?.sourceMessageId, collabMsg.id);
		assert.ok(
			Object.keys(summaries[1]?.sourceMetadata ?? {}).length < Object.keys(collabMsg.metadata ?? {}).length,
			"Summary listing must include only projected source metadata",
		);
		assert.equal(store.getBoardPostBySourceMessageId(matter.id, collabMsg.id)?.body, collabMsg.content);
		assert.equal(store.getBoardPost(matter.id, 99), null);

		// New notice writes go straight to events; direct appendEvent pagination remains keyset-safe.
		const noticeMessage = store.appendMessage({
			matterId: matter.id,
			channel: "notice",
			senderType: "system",
			senderId: "product-manager",
			content: JSON.stringify({ type: "tool_execution_start", toolCallId: "tc1", toolName: "read" }),
			metadata: { sourceUserMessageId: "run_1" },
		});
		assert.equal(db.prepare("SELECT id FROM matter_messages WHERE id = ?").get(noticeMessage.id), undefined);
		assert.equal(
			store.listMessages(matter.id, "notice").find((message) => message.id === noticeMessage.id)?.metadata
				?.sourceUserMessageId,
			"run_1",
		);
		for (let i = 1; i <= 5; i++) {
			store.appendEvent({
				matterId: matter.id,
				runId: "run_2",
				agentId: "storage-slice",
				boardPostNo: 1,
				eventType: "tool_end",
				payload: { seq: i },
				createdAt: "2026-02-01T00:00:00.000Z",
			});
		}

		const page1 = store.listEvents(matter.id, { agentId: "storage-slice", limit: 2, order: "asc" });
		assert.equal(page1.total, 5);
		assert.equal(page1.hasMore, true);
		assert.ok(page1.nextCursor);
		assert.deepEqual(
			page1.events.map((e) => e.payload.seq),
			[1, 2],
		);

		const page2 = store.listEvents(matter.id, {
			agentId: "storage-slice",
			limit: 2,
			order: "asc",
			cursor: page1.nextCursor,
		});
		assert.equal(page2.hasMore, true);
		assert.deepEqual(
			page2.events.map((e) => e.payload.seq),
			[3, 4],
		);
		assert.equal(store.listEvents(matter.id, { runId: "run_1" }).total, 1);

		const page3 = store.listEvents(matter.id, {
			agentId: "storage-slice",
			limit: 2,
			order: "asc",
			cursor: page2.nextCursor,
		});
		assert.equal(page3.hasMore, false);
		assert.equal(page3.nextCursor, null);
		assert.deepEqual(
			page3.events.map((e) => e.payload.seq),
			[5],
		);
	} finally {
		db.close();
	}
});

test("Board startup recovery stops only members without a live matter lease and records an alert", () => {
	const db = openPersonalAgentDatabase(":memory:");
	try {
		const store = new PersonalAgentStore(db);
		const org = store.ensureDefaultOrganization();
		store.upsertMember({
			id: "product-manager",
			templateId: "product-manager",
			displayName: "PM",
			roleTitle: "Product Manager",
			isPrimaryContact: true,
			keywords: [],
		});
		const matter = store.createMatter({
			title: "Interrupted Board recovery",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		store.upsertBoardMember({
			matterId: matter.id,
			agentId: "builder",
			displayName: "Builder",
			boardRole: "builder",
			status: "working",
			activePostNo: 4,
			lastReadPostNo: 2,
		});

		const interrupted = store.markWorkingBoardMembersInterrupted(matter.id);
		assert.equal(interrupted.length, 1);
		assert.equal(interrupted[0]?.status, "stopped");
		assert.equal(interrupted[0]?.activePostNo, null);
		assert.equal(interrupted[0]?.lastReadPostNo, 2);
		const alert = store.listEvents(matter.id, { eventType: "monitor_alert" }).events[0];
		assert.equal(alert?.payload.reason, "host_restart_interrupted");
		assert.deepEqual(alert?.payload.interruptedAgentIds, ["builder"]);
		const recoveryMessages = store
			.listMessages(matter.id, "user")
			.filter(
				(message) =>
					(message.metadata?.boardRecovery as { reason?: string } | undefined)?.reason ===
					"host_restart_interrupted",
			);
		assert.equal(recoveryMessages.length, 1);
		assert.match(recoveryMessages[0]?.content ?? "", /检查未处理帖子和外部操作结果，再手动恢复/);

		store.upsertBoardMember({
			matterId: matter.id,
			agentId: "builder-live",
			displayName: "Live Builder",
			boardRole: "builder",
			status: "working",
		});
		assert.equal(store.acquireMatterLease(matter.id, "live-owner"), true);
		assert.deepEqual(store.markWorkingBoardMembersInterrupted(matter.id), []);
		assert.equal(store.getBoardMember(matter.id, "builder-live")?.status, "working");
		assert.equal(
			store
				.listMessages(matter.id, "user")
				.filter(
					(message) =>
						(message.metadata?.boardRecovery as { reason?: string } | undefined)?.reason ===
						"host_restart_interrupted",
				).length,
			1,
		);
		store.releaseMatterLease(matter.id, "live-owner");
	} finally {
		db.close();
	}
});

test("HTTP board & event endpoints enforce matter visibility, org ACL, lazy body loading, and pagination", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	const dialogBroker = new DialogBroker();
	const previewManager = new PreviewManager();
	const orchestrator = createStubOrchestrator(store, templates);
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker,
		previewManager,
		requireAuth: true,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;

	try {
		const alice = store.createUser({
			email: "alice@example.com",
			displayName: "Alice",
			password: "password-123",
			platformRole: "user",
		});
		const bob = store.createUser({
			email: "bob@example.com",
			displayName: "Bob",
			password: "password-123",
			platformRole: "user",
		});
		const charlie = store.createUser({
			email: "charlie@example.com",
			displayName: "Charlie",
			password: "password-123",
			platformRole: "user",
		});

		const orgA = store.upsertOrganization({ name: "Org A", createdByUserId: alice.id });
		const orgB = store.upsertOrganization({ name: "Org B", createdByUserId: charlie.id });
		store.upsertOrgMember({ orgId: orgA.id, userId: alice.id, orgRole: "org_owner" });
		store.upsertOrgMember({ orgId: orgA.id, userId: bob.id, orgRole: "org_member" });
		store.upsertOrgMember({ orgId: orgB.id, userId: charlie.id, orgRole: "org_owner" });

		const aliceToken = store.createSession(alice.id).rawToken;
		const bobToken = store.createSession(bob.id).rawToken;
		const charlieToken = store.createSession(charlie.id).rawToken;
		const aliceCookie = `pa_session=${aliceToken}`;
		const bobCookie = `pa_session=${bobToken}`;
		const charlieCookie = `pa_session=${charlieToken}`;

		const orgMatter = store.createMatter({
			title: "Org A Board Matter",
			orgId: orgA.id,
			createdByUserId: alice.id,
			visibility: "org",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
		});
		const privateMatter = store.createMatter({
			title: "Alice Private Matter",
			orgId: orgA.id,
			createdByUserId: alice.id,
			visibility: "private",
			collaborationMode: "board",
		});

		store.upsertBoardMember({
			matterId: orgMatter.id,
			agentId: "builder-1",
			displayName: "Builder 1",
			boardRole: "builder",
		});
		store.createBoardPost({
			matterId: orgMatter.id,
			authorType: "agent",
			authorId: "builder-1",
			kind: "handoff",
			summary: "Ready for review",
			body: "VERY_LONG_BODY_CONTENT_ONLY_LAZY_LOADED",
		});
		store.createBoardPost({
			matterId: privateMatter.id,
			authorType: "agent",
			authorId: "coordinator",
			kind: "assign",
			summary: "Private slice",
			body: "Secret body",
		});
		store.appendEvent({
			matterId: orgMatter.id,
			runId: "run_1",
			agentId: "builder-1",
			boardPostNo: 1,
			eventType: "tool_start",
			payload: { toolName: "read", metadata: { repoPath: "/private/host/path" } },
		});
		store.appendEvent({
			matterId: orgMatter.id,
			runId: "run_1",
			agentId: "builder-1",
			boardPostNo: 1,
			eventType: "tool_end",
			payload: { toolName: "read", isError: false },
		});

		// Unauthenticated -> 401
		assert.equal((await fetch(`${baseUrl}/api/matters/${orgMatter.id}/board`)).status, 401);

		// Missing matter -> 404
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/mat_missing/board`, { headers: { Cookie: aliceCookie } })).status,
			404,
		);
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/mat_missing/board/posts/1`, { headers: { Cookie: aliceCookie } })).status,
			404,
		);
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/mat_missing/events`, { headers: { Cookie: aliceCookie } })).status,
			404,
		);

		// Cross-org access -> 403
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/${orgMatter.id}/board`, { headers: { Cookie: charlieCookie } })).status,
			403,
		);
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/${orgMatter.id}/board/posts/1`, { headers: { Cookie: charlieCookie } }))
				.status,
			403,
		);
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/${orgMatter.id}/events`, { headers: { Cookie: charlieCookie } })).status,
			403,
		);

		// Same-org non-collaborator on private matter -> 403
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/${privateMatter.id}/board`, { headers: { Cookie: bobCookie } })).status,
			403,
		);
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/${privateMatter.id}/board/posts/1`, { headers: { Cookie: bobCookie } }))
				.status,
			403,
		);
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/${privateMatter.id}/events`, { headers: { Cookie: bobCookie } })).status,
			403,
		);

		// Same-org member on org matter -> 200 and lazy-read omits body in board summary
		const boardRes = await fetch(`${baseUrl}/api/matters/${orgMatter.id}/board`, {
			headers: { Cookie: bobCookie },
		});
		assert.equal(boardRes.status, 200);
		const boardJson = (await boardRes.json()) as {
			collaborationMode: string;
			coordinatorMemberId: string | null;
			members: Array<{ agentId: string }>;
			posts: Array<Record<string, unknown>>;
		};
		assert.equal(boardJson.collaborationMode, "board");
		assert.equal(boardJson.coordinatorMemberId, "product-manager");
		assert.equal(boardJson.members.length, 1);
		assert.equal(boardJson.posts.length, 1);
		assert.equal("body" in boardJson.posts[0]!, false);
		assert.equal(boardJson.posts[0]?.hasBody, true);

		// Lazy full post endpoint -> 200 with body, 404 for unknown postNo, 400 for invalid postNo
		const postRes = await fetch(`${baseUrl}/api/matters/${orgMatter.id}/board/posts/1`, {
			headers: { Cookie: bobCookie },
		});
		assert.equal(postRes.status, 200);
		const postJson = (await postRes.json()) as { post: { postNo: number; body: string } };
		assert.equal(postJson.post.postNo, 1);
		assert.equal(postJson.post.body, "VERY_LONG_BODY_CONTENT_ONLY_LAZY_LOADED");
		assert.equal(
			(
				await fetch(`${baseUrl}/api/matters/${orgMatter.id}/board/posts/by-source/msg_missing`, {
					headers: { Cookie: bobCookie },
				})
			).status,
			404,
		);
		assert.equal(
			(await fetch(`${baseUrl}/api/matters/${orgMatter.id}/board/posts/99`, { headers: { Cookie: bobCookie } }))
				.status,
			404,
		);
		assert.equal(
			(
				await fetch(`${baseUrl}/api/matters/${orgMatter.id}/board/posts/not-a-num`, {
					headers: { Cookie: bobCookie },
				})
			).status,
			400,
		);

		// Paginated events endpoint
		const eventsPage1Res = await fetch(`${baseUrl}/api/matters/${orgMatter.id}/events?limit=1&order=asc`, {
			headers: { Cookie: bobCookie },
		});
		assert.equal(eventsPage1Res.status, 200);
		const eventsPage1 = (await eventsPage1Res.json()) as {
			events: Array<{ eventType: string; payload: Record<string, unknown> }>;
			nextCursor: string | null;
			hasMore: boolean;
			total: number;
		};
		assert.equal(eventsPage1.total, 2);
		assert.equal(eventsPage1.hasMore, true);
		assert.equal(eventsPage1.events[0]?.eventType, "tool_start");
		assert.equal(
			"metadata" in (eventsPage1.events[0]?.payload ?? {}),
			false,
			"private scope metadata must not be returned by the event API",
		);
		const runEventsRes = await fetch(`${baseUrl}/api/matters/${orgMatter.id}/events?runId=run_1`, {
			headers: { Cookie: bobCookie },
		});
		assert.equal(runEventsRes.status, 200);
		assert.equal(((await runEventsRes.json()) as { total: number }).total, 2);
		assert.ok(eventsPage1.nextCursor);

		const eventsPage2Res = await fetch(
			`${baseUrl}/api/matters/${orgMatter.id}/events?limit=1&order=asc&cursor=${encodeURIComponent(eventsPage1.nextCursor)}`,
			{ headers: { Cookie: bobCookie } },
		);
		assert.equal(eventsPage2Res.status, 200);
		const eventsPage2 = (await eventsPage2Res.json()) as {
			events: Array<{ eventType: string }>;
			hasMore: boolean;
		};
		assert.equal(eventsPage2.hasMore, false);
		assert.equal(eventsPage2.events[0]?.eventType, "tool_end");

		// Invalid cursor -> 400
		assert.equal(
			(
				await fetch(`${baseUrl}/api/matters/${orgMatter.id}/events?cursor=invalid-cursor`, {
					headers: { Cookie: bobCookie },
				})
			).status,
			400,
		);
	} finally {
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});
