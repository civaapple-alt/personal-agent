import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
	type DispatchProgressEvent,
	TeamOrchestrator,
} from "../../packages/server/src/orchestrator/team-orchestrator.ts";
import { invokeTool } from "../worker-helpers.ts";

import { fixture } from "./continuity-fixture.ts";

test("internal specialists cannot publish user deliverables and the lead receives their failure", async (t) => {
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			const draft = { type: "document", changeNote: "内部讨论不应归档", title: "不完整草稿", content: "尚未验证" };
			assert.equal(worker.tools.has("save_space_page"), false);
			await assert.rejects(worker.call("save_space_page", draft), /Missing shipped extension tool/);
			// Even a forged transport request must be rejected by the host, beyond model tool filtering.
			await assert.rejects(invokeTool(worker.options, "save_space_page", draft), /Only the matter lead/);
			throw new Error("colleague provider failure");
		}
		await assert.rejects(
			worker.call("delegate_to_member", { memberId: "engineering-manager", task: "技术意见" }),
			/colleague provider failure/,
		);
		return "研发暂时未能完成，现有信息不足以确认技术方案。";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "设计咨询",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	assert.equal(f.store.spaces.listDocuments({ matterId: result.matter.id }).length, 0);
	assert.equal(result.matter.status, "open");
	assert.ok(f.store.listMessages(result.matter.id, "internal_collab").some((message) => message.metadata?.failed));
});

test("delegations enforce depth and turn budget without preventing professional handoffs", async (t) => {
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			await worker.call("delegate_to_member", { memberId: "qa-manager", task: "复核风险" });
			return "技术建议";
		}
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			if (!worker.prompt.includes("Internal delegation from Engineering Manager")) return "测试意见";
			await assert.rejects(
				worker.call("delegate_to_member", { memberId: "marketing-lead", task: "第四层委托" }),
				/depth limit/,
			);
			return "测试意见";
		}
		await worker.call("delegate_to_member", { memberId: "engineering-manager", task: "建议" });
		for (let i = 0; i < 6; i++)
			await worker.call("delegate_to_member", { memberId: "qa-manager", task: `独立问题 ${i}` });
		await assert.rejects(
			worker.call("delegate_to_member", { memberId: "qa-manager", task: "第九次" }),
			/limit reached/,
		);
		return "已整合专业意见";
	});
	const progress: DispatchProgressEvent[] = [];
	const result = await f.orchestrator.dispatchMatter({
		prompt: "协作边界",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
		onProgress: (event) => progress.push(event),
	});
	assert.equal(f.workers.length, 9);
	const [turn] = f.store.listMessages(result.matter.id, "user");
	const records = f.store.listMessages(result.matter.id, "internal_collab");
	assert.equal(records.length, 16);
	assert.ok(records.every((message) => message.metadata?.sourceUserMessageId === turn?.id));
	const [first, nested] = records.filter((message) => message.metadata?.toMemberId);
	assert.ok(first && nested);
	assert.equal(first.metadata?.delegationNumber, 1);
	assert.equal(nested.metadata?.delegationNumber, 2);
	assert.equal(nested.metadata?.parentRequestMessageId, first.id);
	assert.ok(progress.every((event) => event.sourceUserMessageId === turn?.id));
	const handoffIndex = progress.findIndex((event) => event.collabUpdated && event.activeDelegations?.length === 2);
	assert.notEqual(handoffIndex, -1);
	const handoff = progress[handoffIndex];
	assert.deepEqual(
		handoff?.activeDelegations?.map((edge) => [
			edge.kind === "delegation" && edge.requestMessageId,
			edge.fromMemberId,
			edge.memberId,
		]),
		[
			[first.id, "product-manager", "engineering-manager"],
			[nested.id, "engineering-manager", "qa-manager"],
		],
	);
	assert.equal(handoff?.activeDelegations?.[0]?.stageLabel, "等待下游回报");
	assert.ok(
		progress
			.slice(handoffIndex + 1)
			.some(
				(event) =>
					event.collabUpdated &&
					event.activeDelegations?.length === 1 &&
					event.activeDelegations[0]?.kind === "delegation" &&
					event.activeDelegations[0]?.requestMessageId === first.id,
			),
	);
});

test("delegated engineer can request independent QA and return the review chain to the lead", async (t) => {
	const f = await fixture(t, async (worker, prompt) => {
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			assert.equal(worker.options.env?.PA_BLOCK_EDIT_WRITE, "true");
			assert.equal(worker.tools.has("delegate_to_member"), false);
			const revised = prompt.includes("Reviewed version");
			return JSON.stringify({
				verdict: revised ? "passed" : "changes_requested",
				summary: revised ? "Accepted" : "Revise",
				evidence: ["Read supplied snapshot"],
			});
		}
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			await writeFile(join(f.root, "review.md"), "First version");
			const verify = () =>
				worker.call("delegate_to_member", {
					memberId: "qa-manager",
					task: "Verify the current file",
					verification: { target: { kind: "file", reference: "review.md" }, criteria: "Check version" },
				});
			await assert.rejects(
				worker.call("delegate_to_member", {
					memberId: "engineering-manager",
					task: "Self-review",
					verification: { target: { kind: "file", reference: "review.md" }, criteria: "Check" },
				}),
				/cycle/,
			);
			assert.match(JSON.stringify(await verify()), /changes_requested/);
			await writeFile(join(f.root, "review.md"), "Reviewed version");
			assert.match(JSON.stringify(await verify()), /passed/);
			return "Implemented and reviewed by QA";
		}
		const handoff = await worker.call("delegate_to_member", {
			memberId: "engineering-manager",
			task: "Implement and ask QA to verify",
		});
		assert.match(JSON.stringify(handoff), /Implemented and reviewed by QA/);
		assert.match(JSON.stringify(handoff), /changes_requested/);
		assert.match(JSON.stringify(handoff), /passed/);
		assert.match(JSON.stringify(handoff), /qa-manager/);
		return "Lead summary";
	});
	const progress: DispatchProgressEvent[] = [];
	const result = await f.orchestrator.dispatchMatter({
		prompt: "Implement and review",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
		onProgress: (event) => progress.push(event),
	});
	const records = f.store.listMessages(result.matter.id, "internal_collab");
	const parent = records.find((message) => message.metadata?.toMemberId === "engineering-manager");
	const reviews = records.filter((message) => message.metadata?.toMemberId === "qa-manager");
	assert.equal(reviews.length, 2);
	assert.ok(reviews.every((message) => message.metadata?.parentRequestMessageId === parent?.id));
	assert.ok(
		records.some((message) => JSON.stringify(message.metadata?.verification ?? null).includes("changes_requested")),
	);
	assert.ok(records.some((message) => JSON.stringify(message.metadata?.verification ?? null).includes("passed")));
	assert.ok(progress.some((event) => event.activeDelegations?.length === 2));
});

test("discussion delegates cannot request formal independent verification", async (t) => {
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			await assert.rejects(
				worker.call("delegate_to_member", {
					memberId: "qa-manager",
					task: "Review",
					verification: { target: { kind: "file", reference: "review.md" }, criteria: "Review" },
				}),
				/authorized work turn/,
			);
			return "Discussion only";
		}
		await worker.call("delegate_to_member", { memberId: "engineering-manager", task: "Discuss" });
		return "Discussion complete";
	});
	const matter = f.store.createMatter({
		title: "Discussion",
		workspaceId: f.workspace.id,
		leadMemberId: "product-manager",
		discussionAiEnabled: true,
	});
	await f.orchestrator.dispatchMatter({
		matterId: matter.id,
		prompt: "@product-manager discuss",
		interactionMode: "discussion",
	});
});

test("independent review links to a completed assignment and reviews the saved space document", async (t) => {
	const title = "Implementation report";
	const evidence = "Checked the exact supplied version and acceptance criteria";
	const f = await fixture(t, async (worker, prompt) => {
		const member = worker.options.env?.PA_MEMBER_ID;
		if (member === "engineering-manager") return "First version of report completed";
		if (member === "qa-manager") {
			assert.match(prompt, /\[Acceptance criteria\]/);
			assert.match(prompt, /\[Document snapshot\]/);
			const manifest = JSON.parse(worker.options.env?.PA_REQUIRED_TOOLS ?? "[]");
			assert.ok(["read", "bash"].every((name) => manifest.includes(name)));
			assert.ok(["edit", "write"].every((name) => !manifest.includes(name)));
			assert.equal(worker.options.env?.PA_BLOCK_EDIT_WRITE, "true");
			assert.ok(worker.options.args?.includes("--exclude-tools"));
			assert.ok(worker.options.args?.includes("builtin:mcp"));
			assert.ok(worker.options.args?.includes("/tmp/operator-extension.ts"));
			assert.equal(worker.tools.has("delegate_to_member"), false);
			assert.equal(worker.tools.has("save_space_page"), false);
			assert.equal(worker.tools.has("propose_experience"), false);
			const revised = prompt.includes("Reviewed content with checks");
			const report = JSON.stringify({
				verdict: revised ? "passed" : "changes_requested",
				summary: revised ? "OK" : "Missing checks",
				evidence: [evidence],
			});
			return revised ? `已完成核验。\n\n\`\`\`json\n${report}\n\`\`\`` : report;
		}
		await worker.call("delegate_to_member", { memberId: "engineering-manager", task: "Write the report" });
		const stage = (content: string) =>
			worker.call("save_space_page", {
				type: "document",
				title,
				content,
				changeNote: "Include check evidence",
			});
		const verify = (memberId: string) =>
			worker.call("delegate_to_member", {
				memberId,
				task: "Verify the report",
				verification: {
					assignmentNumber: 1,
					target: { kind: "draft", reference: title },
					criteria: "Include check results",
				},
			});
		await stage("First version without checks");
		await assert.rejects(verify("engineering-manager"), /cannot verify their own work/);
		assert.match(JSON.stringify(await verify("qa-manager")), /changes_requested/);
		await stage("Reviewed content with checks");
		assert.match(JSON.stringify(await verify("qa-manager")), /"verdict"\s*:\s*"passed"/);
		if (prompt.endsWith("Change after inspection")) await stage("Unreviewed different version");
		return "Report ready";
	});
	const orchestrator = new TeamOrchestrator({
		...f.options,
		extensions: ["/tmp/operator-extension.ts"],
		templates: f.templates.map((template) =>
			template.id === "qa-manager"
				? { ...template, tools: ["read", "bash", "edit", "write"], mcpDependencies: ["untrusted"] }
				: template,
		),
	});
	const result = await orchestrator.dispatchMatter({
		prompt: "Review and publish the exact report",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	const saved = f.store.spaces.listDocuments({ matterId: result.matter.id });
	assert.equal((await f.store.spaces.getDocument(saved[0]!.id))?.content, "Reviewed content with checks");
	const records = f.store.listMessages(result.matter.id, "internal_collab");
	const [work] = records;
	const reviews = records.filter(
		(entry) => entry.metadata?.verification && typeof entry.metadata?.toMemberId === "string",
	);
	assert.equal(reviews.length, 2);
	for (const entry of reviews)
		assert.match(JSON.stringify(entry.metadata?.verification), new RegExp(work?.id ?? "missing"));
	assert.notDeepEqual(reviews[0]?.metadata?.verification, reviews[1]?.metadata?.verification);
	assert.ok(
		records.some((entry) => entry.metadata?.requestMessageId === reviews[1]?.id && entry.content.includes(evidence)),
	);
	await orchestrator.dispatchMatter({ matterId: result.matter.id, prompt: "Change after inspection" });
	const latest = f.store.spaces.listDocuments({ matterId: result.matter.id });
	assert.ok(
		(await Promise.all(latest.map((entry) => f.store.spaces.getDocument(entry.id)))).some(
			(doc) => doc?.content === "Unreviewed different version",
		),
	);
});

test("file reviews detect changed snapshots and commit reviews require observed workspace checks", async (t) => {
	let revision = "";
	const f = await fixture(t, async (worker, prompt) => {
		if (worker.options.env?.PA_MEMBER_ID === "qa-manager") {
			if (prompt.includes("[File snapshot]")) {
				assert.match(prompt, /Original fixture source/);
				await writeFile(join(f.root, "notes.md"), "Changed during the review");
			} else assert.ok(prompt.includes(revision));
			return JSON.stringify({ verdict: "passed", summary: "Checked", evidence: ["Reported result"] });
		}
		const review = (kind: "file" | "commit", reference: string) =>
			worker.call("delegate_to_member", {
				memberId: "qa-manager",
				task: "Review the pinned source",
				verification: { target: { kind, reference }, criteria: "Check contents" },
			});
		await assert.rejects(review("commit", "HEAD"), /full Git commit hash/);
		const fileReview = JSON.stringify(await review("file", "notes.md"));
		assert.match(fileReview, /inconclusive.*验收对象已变更/);
		const commitReview = JSON.stringify(await review("commit", revision));
		assert.match(commitReview, /inconclusive.*未观察到成功完成的仓库读取/);
		return "Review records saved";
	});
	const git = (...args: string[]) => execFileSync("git", args, { cwd: f.root, encoding: "utf8" });
	await writeFile(join(f.root, "notes.md"), "Original fixture source");
	git("init", "-q");
	git("add", "notes.md");
	git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Initial fixture");
	revision = git("rev-parse", "HEAD").trim();
	const result = await f.orchestrator.dispatchMatter({
		prompt: "Review the exact inputs",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	const board = f.store.listMessages(result.matter.id, "internal_collab");
	assert.equal(board.length, 4);
	assert.ok(board.some((post) => JSON.stringify(post.metadata?.verification).includes(revision)));
});

test("a changed saved session header is rejected, and the session directory alone never chooses a conversation", async (t) => {
	const f = await fixture(t, async () => "ok");
	const result = await f.orchestrator.dispatchMatter({ prompt: "私有内容", workspaceId: f.workspace.id });
	await writeFile(f.workers[0]!.sessionFile, `${JSON.stringify({ type: "session", id: "foreign", cwd: f.root })}\n`);
	await assert.rejects(
		f.orchestrator.dispatchMatter({ matterId: result.matter.id, prompt: "继续" }),
		/identity or workspace/,
	);
	const another = await f.orchestrator.dispatchMatter({ prompt: "另一事项", workspaceId: f.workspace.id });
	assert.notEqual(result.matter.id, another.matter.id);
	assert.equal(f.workers[1]?.options.sessionFile, undefined);
});

test("turn deadline cancels the entire collaboration without treating it as successful completion", async (t) => {
	const f = await fixture(t, async (_worker, _prompt, options) => {
		options.signal?.throwIfAborted();
		await new Promise<void>((_resolve, reject) =>
			options.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true }),
		);
		return "unreachable";
	});
	const matter = f.store.createMatter({
		title: "deadline",
		leadMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	await assert.rejects(
		f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "执行", timeoutMs: 100 }),
		/timed out/,
	);
	assert.ok(f.workers.every((worker) => worker.stopped));
	assert.equal(f.store.getMatter(matter.id)?.status, "open");
	assert.equal(f.store.spaces.listDocuments({ matterId: matter.id }).length, 0);
});

test("shutdown cancels a host dialog wait and waits for cleanup before releasing the database", async (t) => {
	let dialogOpened!: () => void;
	const opened = new Promise<void>((resolve) => {
		dialogOpened = resolve;
	});
	const f = await fixture(t, async (worker) => {
		await worker.askDialog();
		return "not reached";
	});
	f.orchestrator.setDialogHandler(() => {
		dialogOpened();
		return new Promise(() => {});
	});
	const running = f.orchestrator.dispatchMatter({ prompt: "提问", workspaceId: f.workspace.id });
	await opened;
	await f.orchestrator.shutdown();
	const res = await running;
	assert.equal(res.runResult.aborted, true);
	assert.match(res.replyText, /服务正在关闭或重启/);
	assert.ok(f.workers.every((worker) => worker.stopped));
	assert.equal(f.db.prepare("SELECT * FROM matter_execution_leases").all().length, 0);
});

test("abortMatter waits for execution cleanup and releases the lease before reporting completion", async (t) => {
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const f = await fixture(t, async (_worker, _prompt, options) => {
		entered.resolve();
		await new Promise<void>((done) => options.signal?.addEventListener("abort", () => done(), { once: true }));
		await release.promise;
		return "已停止";
	});
	const matter = f.store.createMatter({ title: "stop then change context", workspaceId: f.workspace.id });
	const pending = f.orchestrator.dispatchMatter({ matterId: matter.id, prompt: "work" });
	await entered.promise;
	let stopped = false;
	const stopping = f.orchestrator.abortMatter(matter.id).then(() => {
		stopped = true;
	});
	try {
		await new Promise<void>((done) => setImmediate(done));
		assert.equal(stopped, false);
	} finally {
		release.resolve();
		await pending;
		await stopping;
	}
	assert.equal(f.orchestrator.isMatterRunning(matter.id), false);
	assert.equal(f.db.prepare("SELECT count(*) AS n FROM matter_execution_leases").get()?.n, 0);
});

test("legacy sessions without proven organization scope remain archived while a fresh scoped session starts", async (t) => {
	const f = await fixture(t, async () => "ok");
	const first = await f.orchestrator.dispatchMatter({ prompt: "old", workspaceId: f.workspace.id });
	f.db.exec("UPDATE worker_sessions SET context_key = NULL, message_cursor = NULL");
	f.store.appendMessage({
		matterId: first.matter.id,
		channel: "user",
		senderType: "member",
		senderId: first.assignedMember.id,
		content: "LEGACY_UNSCOPED_BACKGROUND",
	});
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "continue" });
	assert.equal(f.workers[1]?.options.sessionFile, undefined);
	assert.notEqual(f.workers[1]?.sessionFile, f.workers[0]?.sessionFile);
	assert.match(await readFile(f.workers[0]!.sessionFile, "utf8"), /old/);
	assert.doesNotMatch(f.workers[1]?.prompt ?? "", /LEGACY_UNSCOPED_BACKGROUND/);
	assert.ok(f.store.listMessages(first.matter.id).some((message) => message.content === "LEGACY_UNSCOPED_BACKGROUND"));
});

test("conversations stay in chat and a saved space document carries its change basis", async (t) => {
	const f = await fixture(t, async (worker, prompt) => {
		if (prompt.includes("发布阶段设计版本")) {
			await worker.call("save_space_page", {
				type: "document",
				title: "便笺设计",
				content: "已整合单人、本地文本范围，定义保存与恢复的验收条件。",
				changeNote: "根据前面三轮范围澄清，形成可审阅的阶段设计版本。",
				summary: "便笺阶段设计",
			});
		}
		return "已记下本次讨论。";
	});
	const first = await f.orchestrator.dispatchMatter({
		prompt: "先讨论目标",
		preferredMemberId: "product-manager",
		workspaceId: f.workspace.id,
	});
	for (const prompt of ["澄清一个限制", "修改「便笺设计」的一个术语，先讨论不发布"]) {
		await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt });
		assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 0);
	}
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "发布阶段设计版本" });
	const [document] = f.store.spaces.listDocuments({ matterId: first.matter.id });
	assert.ok(document);
	assert.equal(document.revision, 1);
	const reply = f.store.listMessages(first.matter.id, "user").at(-1);
	assert.match(JSON.stringify(reply?.metadata?.spaceDocuments), /前面三轮范围澄清/);
	assert.match(JSON.stringify(reply?.metadata?.spaceDocuments), new RegExp(document.id));
	assert.ok(reply?.metadata?.sourceUserMessageId);
	await f.orchestrator.dispatchMatter({ matterId: first.matter.id, prompt: "随后继续讨论一个小问题" });
	assert.equal(f.store.spaces.listDocuments({ matterId: first.matter.id }).length, 1);
});

test("delegation suspends parent idle watchdog and forwards colleague progress and collab updates", async (t) => {
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			assert.equal(f.workers[0]?.idleSuspendActive, true);
			worker.emitEvent({
				type: "tool_execution_start",
				toolName: "read",
				toolCallId: "eng-read",
				args: { path: "docs/prd.md" },
			});
			worker.emitEvent({ type: "tool_execution_end", toolName: "read", toolCallId: "eng-read" });
			return "技术方案已完成读取分析。";
		}
		assert.equal(worker.idleSuspendActive, false);
		await worker.call("delegate_to_member", {
			memberId: "engineering-manager",
			task: "分析架构与读取关键文件",
		});
		assert.equal(worker.idleSuspendActive, false);
		assert.ok(worker.idleSuspendCount >= 1);
		return "已汇总研发分析结论。";
	});
	const events: Array<{
		stage: string;
		label: string;
		collabUpdated?: boolean;
		activeNames: string[];
		recentSummaries: string[];
	}> = [];
	const result = await f.orchestrator.dispatchMatter({
		prompt: "用户目标：启动并行技术评估",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
		onProgress: (evt) => {
			events.push({
				stage: evt.stage,
				label: evt.label,
				collabUpdated: evt.collabUpdated,
				activeNames: (evt.activeDelegations ?? []).map((entry) => entry.memberName),
				recentSummaries: (evt.recentLogs ?? []).map((item) => `${item.memberName}:${item.summary}`),
			});
		},
	});
	assert.match(result.replyText, /已汇总研发分析结论/);
	assert.ok(events.some((evt) => evt.collabUpdated === true && evt.activeNames.includes("Engineering Manager")));
	assert.ok(
		events.some((evt) => evt.stage === "tool" && /Engineering Manager/.test(evt.label) && /读取文件/.test(evt.label)),
	);
	assert.ok(
		events.some((evt) =>
			evt.recentSummaries.some((line) => /Engineering Manager:读取文件：docs\/prd\.md/.test(line)),
		),
	);
	assert.ok(events.some((evt) => evt.collabUpdated === true && evt.activeNames.length === 0));
});

test("failed delegation is not permanently cached so same-task retry runs a fresh worker", async (t) => {
	let engineerAttempts = 0;
	const f = await fixture(t, async (worker) => {
		if (worker.options.env?.PA_MEMBER_ID === "engineering-manager") {
			engineerAttempts += 1;
			if (engineerAttempts === 1) throw new Error("temporary network interruption");
			return "重试后已完成评估。";
		}
		const args = { memberId: "engineering-manager", task: "核查可行性与工作量" };
		await assert.rejects(worker.call("delegate_to_member", args, "attempt-1"), /temporary network interruption/);
		const retryResult = await worker.call("delegate_to_member", args, "attempt-2");
		assert.match(JSON.stringify(retryResult), /重试后已完成评估/);
		return "已通过重试拿到研发经理评估。";
	});
	const result = await f.orchestrator.dispatchMatter({
		prompt: "请让研发经理核查评估",
		workspaceId: f.workspace.id,
		preferredMemberId: "product-manager",
	});
	assert.equal(engineerAttempts, 2);
	assert.match(result.replyText, /已通过重试拿到研发经理评估/);
});
