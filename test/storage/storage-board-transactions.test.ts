import assert from "node:assert/strict";
import test from "node:test";
import { openPersonalAgentDatabase, PersonalAgentStore } from "../../packages/server/src/index.ts";

test("Board run termination event, matter summary, and final reply commit atomically", () => {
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
			title: "Atomic Board finalization",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		store.updateMatterStatus(matter.id, "waiting_user", "Awaiting a previous clarification");
		const before = store.getMatter(matter.id);
		assert.ok(before);
		db.exec(`
			CREATE TRIGGER fail_board_final_reply
			BEFORE INSERT ON matter_messages
			WHEN NEW.matter_id = '${matter.id}' AND NEW.content = 'Final Board response'
			BEGIN
				SELECT RAISE(ABORT, 'injected Board final reply failure');
			END;
		`);
		const outcome = {
			matterId: matter.id,
			status: "open" as const,
			summary: "Final Board response",
			terminationEvent: {
				matterId: matter.id,
				runId: "run-atomic-finalization",
				agentId: "coordinator",
				eventType: "monitor_alert",
				payload: { reason: "user_cancelled", message: "Final Board response" },
			},
			leadingMessages: [
				{
					matterId: matter.id,
					channel: "user" as const,
					senderType: "member" as const,
					senderId: "product-manager",
					content: "Coordinator stage response",
					metadata: { turnSegment: "intermediate", segmentIndex: 1 },
				},
			],
			finalMessage: {
				matterId: matter.id,
				channel: "user" as const,
				senderType: "member" as const,
				senderId: "product-manager",
				content: "Final Board response",
				metadata: { workspaceId: null, repoPath: process.cwd(), orgId: org.id, aborted: true },
			},
		};

		assert.throws(() => store.persistBoardRunOutcome(outcome), /injected Board final reply failure/);
		assert.equal(store.getMatter(matter.id)?.status, before.status);
		assert.equal(store.getMatter(matter.id)?.summary, before.summary);
		assert.equal(store.listEvents(matter.id, { runId: "run-atomic-finalization" }).events.length, 0);
		assert.equal(store.listMessages(matter.id, "user").length, 0);

		db.exec("DROP TRIGGER fail_board_final_reply");
		const persisted = store.persistBoardRunOutcome(outcome);
		assert.equal(persisted.matter.status, "open");
		assert.equal(persisted.matter.summary, "Final Board response");
		assert.equal(persisted.terminationEvent?.payload.reason, "user_cancelled");
		assert.equal(persisted.finalMessage?.content, "Final Board response");
		assert.deepEqual(
			store.listMessages(matter.id, "user").map((message) => message.content),
			["Coordinator stage response", "Final Board response"],
		);
	} finally {
		db.close();
	}
});

test("Board human clarification post, waiting state, and chat request commit atomically", () => {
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
			title: "Atomic Board clarification request",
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
		});
		db.exec(`
			CREATE TRIGGER fail_board_clarification_message
			BEFORE INSERT ON matter_messages
			WHEN NEW.matter_id = '${matter.id}' AND NEW.content LIKE 'Clarification needed%'
			BEGIN
				SELECT RAISE(ABORT, 'injected Board clarification message failure');
			END;
		`);
		const request = {
			post: {
				matterId: matter.id,
				authorType: "agent" as const,
				authorId: "builder",
				kind: "clarification" as const,
				mentions: ["user"],
				summary: "Clarification needed before implementation",
				body: "Which compatibility mode should be preserved?",
				orgId: org.id,
				workspaceId: null,
			},
			coordinatorMemberId: "product-manager",
			repoPath: process.cwd(),
			sourceUserMessageId: "source-user-turn",
		};

		assert.throws(
			() => store.createAgentBoardClarificationAndApplyWaitState(request),
			/Injected Board clarification message failure/iu,
		);
		assert.equal(store.listBoardPostSummaries(matter.id).length, 0);
		assert.equal(store.getMatter(matter.id)?.status, "open");
		assert.equal(store.getBoardMember(matter.id, "builder")?.status, "working");
		assert.equal(store.listMessages(matter.id, "user").length, 0);

		db.exec("DROP TRIGGER fail_board_clarification_message");
		const persisted = store.createAgentBoardClarificationAndApplyWaitState(request);
		assert.equal(persisted.post.postNo, 1);
		assert.equal(persisted.member.status, "blocked_human");
		assert.equal(persisted.matter.status, "waiting_user");
		assert.equal(persisted.message.metadata?.boardPostNo, 1);
		assert.equal((persisted.message.metadata?.humanDecision as { status?: string } | undefined)?.status, "pending");
	} finally {
		db.close();
	}
});

test("user Board answers atomically persist the post and restore waiting matter and members", () => {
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
			title: "Atomic Board clarification answer",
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
			status: "blocked_human",
			lastReadPostNo: 2,
		});
		store.updateMatterStatus(matter.id, "waiting_user");

		db.exec(`CREATE TRIGGER reject_board_member_resume
			BEFORE UPDATE OF status ON matter_board_members
			WHEN NEW.status = 'waiting'
			BEGIN SELECT RAISE(ABORT, 'forced member resume failure'); END`);
		assert.throws(
			() =>
				store.createUserBoardPostAndApplyWaitState({
					matterId: matter.id,
					authorType: "user",
					authorId: "usr_local_owner",
					kind: "clarification",
					mentions: ["builder"],
					summary: "Keep the current config compatible",
				}),
			/forced member resume failure/,
		);
		db.exec("DROP TRIGGER reject_board_member_resume");
		assert.equal(store.getLatestBoardPostNo(matter.id), 0);
		assert.equal(store.getMatter(matter.id)?.status, "waiting_user");
		assert.equal(store.getBoardMember(matter.id, "builder")?.status, "blocked_human");

		const result = store.createUserBoardPostAndApplyWaitState({
			matterId: matter.id,
			authorType: "user",
			authorId: "usr_local_owner",
			kind: "clarification",
			mentions: ["builder"],
			summary: "Keep the current config compatible",
		});
		assert.equal(result.post.postNo, 1);
		assert.equal(result.matterStatusChanged, true);
		assert.equal(result.members.find((member) => member.agentId === "builder")?.status, "blocked_human");
		assert.equal(result.resumedMembers.find((member) => member.agentId === "builder")?.status, "waiting");
		assert.equal(store.getMatter(matter.id)?.status, "open");
		assert.equal(store.getBoardMember(matter.id, "builder")?.status, "waiting");
		assert.equal(store.getBoardMember(matter.id, "builder")?.lastReadPostNo, 2);
	} finally {
		db.close();
	}
});
