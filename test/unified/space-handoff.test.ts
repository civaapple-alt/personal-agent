import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ProjectEventDto, TaskRunArtifactDto } from "../../packages/contracts/src/task-run.ts";
import {
	buildUnifiedSystemPrompt,
	collectSpaceDocArtifactsFromSettledBatch,
	formatSettledBatchPrompt,
	promoteAdoptedSpaceDocsIfNeeded,
	UNIFIED_MAIN_PROMPT_BUDGET_CHARS,
	UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS,
	openUnifiedDatabase,
	UnifiedRunStore,
} from "../../packages/server/src/orchestrator/unified/index.ts";

function settledEvent(
	seq: number,
	payload: Record<string, unknown>,
): ProjectEventDto {
	return {
		seq,
		id: `ev-${seq}`,
		projectId: "proj-1",
		eventType: "task.settled",
		producer: "agents/scout-1",
		consumer: "main",
		runId: `run-${seq}`,
		payload,
		wakeupSuppressed: false,
		createdAt: new Date().toISOString(),
	};
}

describe("Space-first subagent → Main handoff", () => {
	it("prompts steer Main to read_space / short-adopt and subagents to save substantive Space docs", () => {
		const main = buildUnifiedSystemPrompt({ role: "main", profiles: [] });
		assert.ok(main.includes("read_space"));
		assert.ok(main.includes("save_space_page"));
		assert.ok(main.includes("短收口"));
		assert.ok(main.length < UNIFIED_MAIN_PROMPT_BUDGET_CHARS);

		const sub = buildUnifiedSystemPrompt({
			role: "subagent",
			subagentProfile: {
				id: "p-scout",
				name: "scout",
				description: "scout",
				tools: ["read", "grep"],
				inheritProjectContext: false,
				userInvocable: false,
				modelPin: null,
				skills: [],
				systemPrompt: "You are a scout.",
				scope: "builtin",
				orgId: null,
				ownerUserId: null,
				enabled: true,
				source: "builtin",
				createdAt: "",
				updatedAt: "",
			},
		});
		assert.ok(sub.includes("save_space_page"));
		assert.ok(sub.includes("substantive deliverables"));
		assert.ok(sub.includes("chat-only"));
		assert.ok(sub.length < UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS);
	});

	it("formatSettledBatchPrompt prefers Space pointers and omits long chat summary when space_doc present", () => {
		const longSummary = "TECH STACK DETAILS: ".padEnd(400, "x");
		const withSpace = formatSettledBatchPrompt([
			settledEvent(1, {
				instanceName: "scout-1",
				title: "侦察技术栈",
				status: "completed",
				summary: longSummary,
				artifacts: [
					{
						kind: "space_doc",
						label: "技术栈侦察",
						docId: "doc-stack",
						path: "agents/scout-1/docs/stack.md",
					} satisfies TaskRunArtifactDto,
				],
			}),
		]);
		assert.ok(withSpace.includes("read_space"));
		assert.ok(withSpace.includes("docId=doc-stack"));
		assert.ok(withSpace.includes("Space 交付"));
		assert.equal(withSpace.includes(longSummary), false);

		const chatOnly = formatSettledBatchPrompt([
			settledEvent(2, {
				instanceName: "scout-1",
				title: "快查",
				status: "completed",
				summary: "found package.json",
				artifacts: [],
			}),
		]);
		assert.ok(chatOnly.includes("found package.json"));
		assert.equal(chatOnly.includes("Space 交付"), false);
	});

	it("collectSpaceDocArtifactsFromSettledBatch dedupes by docId", () => {
		const docs = collectSpaceDocArtifactsFromSettledBatch([
			settledEvent(1, {
				artifacts: [
					{ kind: "space_doc", label: "A", docId: "d1", path: "a.md" },
					{ kind: "note", label: "n" },
				],
			}),
			settledEvent(2, {
				artifacts: [{ kind: "space_doc", label: "A-dup", docId: "d1", path: "a.md" }],
			}),
			settledEvent(3, {
				artifacts: [{ kind: "space_doc", label: "B", docId: "d2" }],
			}),
		]);
		assert.equal(docs.length, 2);
		assert.deepEqual(
			docs.map((d) => d.docId),
			["d1", "d2"],
		);
	});

	it("promoteAdoptedSpaceDocsIfNeeded copies batch docs when Main has none, skips when Main already wrote Space", () => {
		const db = openUnifiedDatabase(":memory:");
		const store = new UnifiedRunStore(db);
		try {
			const project = store.createProject({
				name: "Handoff",
				orgId: "org-1",
				createdByUserId: "user-1",
			});
			const chat = store.createChat({
				projectId: project.id,
				ownerUserId: "user-1",
				chatRole: "main",
				title: "Main",
			});
			const adoptRun = store.createTaskRun({
				chatId: chat.id,
				projectId: project.id,
				parentRunId: null,
				instanceName: "main",
				profileId: null,
				tools: ["read"],
				initiatorUserId: "user-1",
				title: "汇总子代理结果",
				triggerSource: "user_main",
			});
			store.transitionTaskRunStatus(adoptRun.id, "running");
			store.transitionTaskRunStatus(adoptRun.id, "completed", { outputText: "已采用 @scout 的技术栈侦察" });

			const batch = [
				settledEvent(1, {
					instanceName: "scout-1",
					artifacts: [
						{
							kind: "space_doc",
							label: "技术栈侦察",
							docId: "doc-stack",
							path: "agents/scout-1/docs/stack.md",
						},
					],
				}),
			];
			const promoted = promoteAdoptedSpaceDocsIfNeeded(store, adoptRun.id, batch);
			assert.equal(promoted.length, 1);
			assert.equal(promoted[0]?.docId, "doc-stack");
			assert.equal(store.getTaskRun(adoptRun.id)?.artifacts?.length, 1);

			const rewriteRun = store.createTaskRun({
				chatId: chat.id,
				projectId: project.id,
				parentRunId: null,
				instanceName: "main",
				profileId: null,
				tools: ["read"],
				initiatorUserId: "user-1",
				title: "汇总子代理结果",
				triggerSource: "user_main",
			});
			store.transitionTaskRunStatus(rewriteRun.id, "running");
			store.transitionTaskRunStatus(rewriteRun.id, "completed", { outputText: "已合并两份侦察" });
			store.appendTaskRunArtifacts(rewriteRun.id, [
				{ kind: "space_doc", label: "合并版技术栈", docId: "doc-main", path: "main/docs/merged.md" },
			]);
			const kept = promoteAdoptedSpaceDocsIfNeeded(store, rewriteRun.id, batch);
			assert.equal(kept.length, 1);
			assert.equal(kept[0]?.docId, "doc-main");
			assert.equal(store.getTaskRun(rewriteRun.id)?.artifacts?.length, 1);
		} finally {
			db.close();
		}
	});
});
