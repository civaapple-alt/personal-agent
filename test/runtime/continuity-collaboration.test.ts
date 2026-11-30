import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { invokeTool } from "../worker-helpers.ts";

import { fixture } from "./continuity-fixture.ts";

test("keeps a Solo matter on the direct execution path even with invalid persisted Board metadata", async (t) => {
	const f = await fixture(t, async () => "Solo direct response");
	const matter = f.store.createMatter({
		title: "Invalid Solo Board metadata",
		leadMemberId: "pi-default",
		collaborationMode: "board",
		coordinatorMemberId: "pi-default",
		workspaceId: f.workspace.id,
		orgId: f.workspace.orgId,
	});
	const result = await f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Run without a Board" });
	assert.equal(result.replyText, "Solo direct response");
	assert.equal(f.store.listBoardMembers(matter.id).length, 0);
});

test("persists intermediate Lead replies as ordered stage messages before the final reply", async (t) => {
	const f = await fixture(t, async (worker) => {
		worker.assistantMessages = [
			{ role: "assistant", content: "第一段阶段回复" },
			{ role: "assistant", content: "第二段阶段回复" },
			{ role: "assistant", content: "最终回复" },
		];
		return "最终回复";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "分段展示并保留回复",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	const messages = f.store.listMessages(result.matter.id, "user");
	assert.deepEqual(
		messages.map((message) => message.content),
		["分段展示并保留回复", "第一段阶段回复", "第二段阶段回复", "最终回复"],
	);
	assert.equal(messages[1]?.metadata?.turnSegment, "intermediate");
	assert.equal(messages[1]?.metadata?.segmentIndex, 1);
	assert.equal(messages[2]?.metadata?.segmentIndex, 2);
	assert.equal(messages[3]?.metadata?.matterLeadReply, true);
});

test("persists completed stage replies and the partial reply when the user stops the turn", async (t) => {
	let notifyStarted!: () => void;
	const started = new Promise<void>((resolve) => {
		notifyStarted = resolve;
	});
	const f = await fixture(t, async (worker, _prompt, options) => {
		worker.assistantMessages = [
			{ role: "assistant", content: "第一段阶段回复" },
			{ role: "assistant", content: "第二段阶段回复" },
			{ role: "assistant", content: "写到一半的回复" },
		];
		notifyStarted();
		await new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
		return "写到一半的回复";
	});
	const matter = f.store.createMatter({
		title: "中断保留阶段回复",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	const running = f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "分段展示后停止" });
	await started;
	assert.equal(await f.orchestrator.abortMatter(matter.id), true);
	const result = await running;
	assert.equal(result.runResult.aborted, true);
	const messages = f.store.listMessages(matter.id, "user");
	assert.deepEqual(
		messages.map((message) => message.content),
		["分段展示后停止", "第一段阶段回复", "第二段阶段回复", "[已中断执行]\n\n写到一半的回复"],
	);
	assert.equal(messages[1]?.metadata?.turnSegment, "intermediate");
	assert.equal(messages[1]?.metadata?.segmentIndex, 1);
	assert.equal(messages[1]?.metadata?.aborted, true);
	assert.equal(messages[2]?.metadata?.turnSegment, "intermediate");
	assert.equal(messages[2]?.metadata?.segmentIndex, 2);
	assert.equal(messages[2]?.metadata?.aborted, true);
	assert.equal(messages[3]?.metadata?.aborted, true);
	assert.equal(messages[3]?.metadata?.matterLeadReply, true);
	// No text is duplicated between the last intermediate segment and the final reply.
	assert.ok(!messages[2]?.content.includes("写到一半"));
});

test("workspace writes stay in the workspace without duplicating documents", async (t) => {
	let version = 0;
	const f = await fixture(t, async (worker) => {
		assert.equal(worker.tools.has("publish_deliverable"), false);
		await assert.rejects(
			invokeTool(worker.options, "publish_deliverable", {
				type: "document",
				title: "old",
				content: "old",
				changeNote: "old",
			}),
			/Unsupported tool/,
		);
		version++;
		await writeFile(join(f.root, "plan.md"), `# Plan ${version}`);
		await writeFile(join(f.root, "code.ts"), "export const code = true;");
		worker.toolExecutions = [
			{
				toolCallId: "doc",
				toolName: version === 1 ? "write" : "edit",
				args: { path: "plan.md" },
				result: { content: [] },
				isError: false,
			},
			{ toolCallId: "code", toolName: "write", args: { path: "code.ts" }, result: { content: [] }, isError: false },
			{
				toolCallId: "failed",
				toolName: "write",
				args: { path: "missing.md" },
				result: { error: "failed" },
				isError: true,
			},
			{ toolCallId: "unfinished", toolName: "write", args: { path: "unsettled.md" }, isError: false },
		];
		return "Work complete";
	});
	const first = await f.orchestrator.dispatchMatter({ prompt: "Prepare the plan", workspaceId: f.workspace.id });
	assert.equal(await readFile(join(f.root, "plan.md"), "utf8"), "# Plan 1");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "Revise the plan" });
	assert.equal(await readFile(join(f.root, "plan.md"), "utf8"), "# Plan 2");
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
});

test("space pages retain draft revisions, reject stale edits, and stay inside the active matter", async (t) => {
	let createdId = "";
	const f = await fixture(t, async (worker) => {
		const created = await worker.call("save_space_page", { title: "Working plan", content: "First draft" });
		const page = (created.details as { result: { page: { id: string; revision: number } } }).result.page;
		createdId = page.id;
		assert.equal(page.revision, 1);
		const read = await worker.call("read_space", { pageId: page.id });
		assert.equal((read.details as { result: { page: { content: string } } }).result.page.content, "First draft");
		await worker.call("save_space_page", {
			pageId: page.id,
			revision: 1,
			title: "Working plan",
			content: "Revised plan",
		});
		await assert.rejects(
			worker.call("save_space_page", { pageId: page.id, revision: 1, title: "Stale", content: "Lost update" }),
			/changed/i,
		);
		await assert.rejects(worker.call("read_space", { pageId: "page_other" }), /not found/i);
		return "Plan saved";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "Save a working plan",
		preferredMemberId: "engineering-manager",
		workspaceId: f.workspace.id,
	});
	assert.ok(createdId);
	const doc = await f.store.spaces.getDocument(createdId);
	assert.equal(doc?.matterId, result.matter.id);
	assert.equal(doc?.content, "Revised plan");
	assert.equal((await f.store.spaces.listDocumentCommits(createdId)).length, 2);
});

test("a human edit during a turn preserves the saved Git revision", async (t) => {
	let pageId = "";
	const f = await fixture(t, async (worker) => {
		const saved = await worker.call("save_space_page", { title: "Shared plan", content: "Role draft" });
		pageId = (saved.details as { result: { page: { id: string } } }).result.page.id;
		assert.ok(
			await f.store.spaces.updateDocument(pageId, {
				revision: 1,
				title: "Shared plan",
				content: "Human update",
				actorId: "human",
			}),
		);
		return "Draft saved";
	});
	const result = await f.orchestrator.dispatchMatter({ prompt: "Prepare plan", workspaceId: f.workspace.id });
	assert.equal((await f.store.spaces.getDocument(pageId))?.content, "Human update");
	const commits = await f.store.spaces.listDocumentCommits(pageId);
	assert.equal(commits.length, 2);
	assert.equal((await f.store.spaces.getDocumentCommitDetail(pageId, commits[1]!.hash))?.content, "Role draft");
	assert.equal(result.matter.id, (await f.store.spaces.getDocument(pageId))?.matterId);
});

test("a later workspace edit leaves the saved space snapshot unchanged", async (t) => {
	const f = await fixture(t, async (worker) => {
		await writeFile(join(f.root, "plan.md"), "Draft");
		await worker.call("save_space_page", { title: "Shared plan", sourcePath: "plan.md" });
		await writeFile(join(f.root, "plan.md"), "Updated draft");
		worker.toolExecutions = [
			{ toolCallId: "edit", toolName: "edit", args: { path: "plan.md" }, result: { content: [] }, isError: false },
		];
		return "Updated";
	});
	const result = await f.orchestrator.dispatchMatter({ prompt: "Update the plan", workspaceId: f.workspace.id });
	const pages = f.store.spaces.listDocuments({ matterId: result.matter.id });
	assert.equal(pages.length, 1);
	assert.equal((await f.store.spaces.getDocument(pages[0]!.id))?.content, "Draft");
	assert.equal(await readFile(join(f.root, "plan.md"), "utf8"), "Updated draft");
});

test("space tools do not expose another matter's private documents", async (t) => {
	let privateId = "";
	const f = await fixture(t, async (worker) => {
		const listed = await worker.call("read_space", {});
		const pages = (listed.details as { result: { pages: Array<{ id: string }> } }).result.pages;
		assert.ok(!pages.some((page) => page.id === privateId));
		await assert.rejects(worker.call("read_space", { pageId: privateId }), /not found/i);
		await assert.rejects(
			worker.call("save_space_page", { pageId: privateId, revision: 1, title: "Secret", content: "overwrite" }),
			/not found/i,
		);
		return "Done";
	});
	const privateMatter = f.store.createMatter({
		title: "private",
		workspaceId: f.workspace.id,
		leadMemberId: "engineering-manager",
		visibility: "private",
	});
	f.store.spaces.ensureAllDefaultSpaces();
	const space = f.store.spaces.listSpaces().find((entry) => entry.workspaceId === f.workspace.id);
	assert.ok(space);
	const doc = await f.store.spaces.createDocument({
		spaceId: space.id,
		matterId: privateMatter.id,
		title: "Secret",
		content: "private content",
		actorId: "owner",
	});
	privateId = doc.id;
	await f.orchestrator.dispatchMatter({ prompt: "Inspect space", workspaceId: f.workspace.id });
	assert.equal((await f.store.spaces.getDocument(privateId))?.content, "private content");
});
