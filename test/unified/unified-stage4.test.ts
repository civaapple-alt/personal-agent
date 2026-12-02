import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	buildUnifiedSystemPrompt,
	canonicalizeWorkspacePath,
	openUnifiedDatabase,
	runUnifiedTurn,
	UNIFIED_MAIN_PROMPT_BUDGET_CHARS,
	UnifiedRunStore,
	WorkspaceWriteQueue,
} from "../../packages/server/src/orchestrator/unified/index.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function setupStage4Env() {
	const db = openUnifiedDatabase(":memory:");
	const store = new UnifiedRunStore(db);
	const project = store.createProject({
		name: "Unified Stage 4",
		orgId: "org-alpha",
		createdByUserId: "user-owner",
	});
	const chat = store.createChat({
		projectId: project.id,
		ownerUserId: "user-owner",
		chatRole: "main",
		title: "Main Thread",
	});
	return { db, store, project, chat };
}

describe("P-1004-D Stage 4 workspace serial write queue & Skill collaboration", () => {
	it("1. serializes same-repo writers across symlink aliases while allowing cross-repo writers in parallel", async () => {
		const tmpRoot = mkdtempSync(join(tmpdir(), "pa-stage4-queue-"));
		const repoA = join(tmpRoot, "repo-a");
		const repoASymlink = join(tmpRoot, "repo-a-alias");
		const repoB = join(tmpRoot, "repo-b");
		mkdirSync(repoA, { recursive: true });
		mkdirSync(repoB, { recursive: true });
		symlinkSync(repoA, repoASymlink);

		try {
			assert.equal(canonicalizeWorkspacePath(repoA), canonicalizeWorkspacePath(repoASymlink));

			const queue = new WorkspaceWriteQueue();
			let sameRepoActive = 0;
			let sameRepoMax = 0;
			let crossRepoActive = 0;
			let crossRepoMax = 0;

			// Two writers targeting repoA via different path aliases must serialize strictly.
			await Promise.all([
				queue.runExclusive([repoA], undefined, async () => {
					sameRepoActive += 1;
					sameRepoMax = Math.max(sameRepoMax, sameRepoActive);
					await new Promise((r) => setTimeout(r, 35));
					sameRepoActive -= 1;
				}),
				queue.runExclusive([repoASymlink], undefined, async () => {
					sameRepoActive += 1;
					sameRepoMax = Math.max(sameRepoMax, sameRepoActive);
					await new Promise((r) => setTimeout(r, 35));
					sameRepoActive -= 1;
				}),
			]);
			assert.equal(sameRepoMax, 1, "same-repo symlink aliases must serialize");

			// Two writers targeting repoA and repoB run in parallel.
			await Promise.all([
				queue.runExclusive([repoA], undefined, async () => {
					crossRepoActive += 1;
					crossRepoMax = Math.max(crossRepoMax, crossRepoActive);
					await new Promise((r) => setTimeout(r, 40));
					crossRepoActive -= 1;
				}),
				queue.runExclusive([repoB], undefined, async () => {
					crossRepoActive += 1;
					crossRepoMax = Math.max(crossRepoMax, crossRepoActive);
					await new Promise((r) => setTimeout(r, 40));
					crossRepoActive -= 1;
				}),
			]);
			assert.equal(crossRepoMax, 2, "cross-repo writers should run concurrently");
		} finally {
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("2. Main releases per-turn write lock before draining subagents, avoiding Main->Worker deadlock while serializing workers and reviewers", async () => {
		const tmpRoot = mkdtempSync(join(tmpdir(), "pa-stage4-deadlock-"));
		const { db, store, project, chat } = setupStage4Env();
		try {
			const queue = new WorkspaceWriteQueue();
			let writerActive = 0;
			let writerMax = 0;
			let readOnlyOverlapWithWriter = false;

			const result = await runUnifiedTurn({
				store,
				projectId: project.id,
				chatId: chat.id,
				initiatorUserId: "user-owner",
				orgId: "org-alpha",
				userPrompt: "Implement two slices, review, and scout in parallel",
				allowReviewerProfiles: true,
				allowWriteProfiles: true,
				workspaceDir: tmpRoot,
				writeQueue: queue,
				executor: async (req) => {
					if (req.role === "main" && (req.settledEvents?.length ?? 0) === 0) {
						req.subagentTools.invokeSubagent({
							profile: "worker",
							instanceName: "worker-1",
							title: "Slice 1",
							task: "Edit slice 1",
						});
						req.subagentTools.invokeSubagent({
							profile: "worker",
							instanceName: "worker-2",
							title: "Slice 2",
							task: "Edit slice 2",
						});
						req.subagentTools.invokeSubagent({
							profile: "reviewer",
							instanceName: "reviewer-1",
							title: "Review",
							task: "Run checks",
						});
						req.subagentTools.invokeSubagent({
							profile: "scout",
							instanceName: "scout-1",
							title: "Scout",
							task: "Read docs concurrently",
						});
						return { status: "completed", finalText: "Dispatched" };
					}
					if (
						req.instanceName === "worker-1" ||
						req.instanceName === "worker-2" ||
						req.instanceName === "reviewer-1"
					) {
						writerActive += 1;
						writerMax = Math.max(writerMax, writerActive);
						await new Promise((r) => setTimeout(r, 30));
						writerActive -= 1;
						return { status: "completed", finalText: `${req.instanceName} done` };
					}
					if (req.instanceName === "scout-1") {
						// Scout is pure read-only and must NOT be blocked by the workspace write queue.
						await new Promise((r) => setTimeout(r, 10));
						if (writerActive > 0) readOnlyOverlapWithWriter = true;
						return { status: "completed", finalText: "scout-1 done" };
					}
					return { status: "completed", finalText: "All finished without deadlock" };
				},
			});

			assert.equal(writerMax, 1, "worker-1, worker-2, and reviewer-1 must serialize on the same repo");
			assert.equal(readOnlyOverlapWithWriter, true, "pure read-only scout must not be blocked by write lock");
			assert.equal(result.finalReply, "All finished without deadlock");
		} finally {
			db.close();
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("3. queued writer responds to AbortSignal immediately and unblocks subsequent queued writers", async () => {
		const tmpRoot = mkdtempSync(join(tmpdir(), "pa-stage4-abort-"));
		try {
			const queue = new WorkspaceWriteQueue();
			const releaseHolder = await queue.acquire([tmpRoot]);

			const abortSecond = new AbortController();
			const secondPromise = queue.acquire([tmpRoot], abortSecond.signal);
			let thirdAcquired = false;
			const thirdPromise = queue.acquire([tmpRoot]).then((rel) => {
				thirdAcquired = true;
				return rel;
			});

			abortSecond.abort("cancelled-while-waiting");
			await assert.rejects(secondPromise, /cancelled-while-waiting/);

			// Releasing the first holder should grant the lock cleanly to the third waiter.
			releaseHolder();
			const releaseThird = await thirdPromise;
			assert.equal(thirdAcquired, true);
			releaseThird();
		} finally {
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("4. Main Agent prompt summary with profiles & model pool is byte-stable regardless of input order and stays within budget", () => {
		const { db, store } = setupStage4Env();
		try {
			const profiles = store.listAgentProfiles();
			const reversedProfiles = [...profiles].reverse();
			const poolA = {
				models: [
					{ provider: "openai", model: "gpt-5", thinkingLevel: "low" as const },
					{ provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" as const },
				],
			};
			const poolB = {
				models: [...poolA.models].reverse(),
			};

			const prompt1 = buildUnifiedSystemPrompt({ role: "main", profiles, modelPool: poolA });
			const prompt2 = buildUnifiedSystemPrompt({ role: "main", profiles: reversedProfiles, modelPool: poolB });

			assert.equal(
				prompt1,
				prompt2,
				"profile & model pool summary must be byte-identical regardless of input order",
			);
			assert.ok(prompt1.length < UNIFIED_MAIN_PROMPT_BUDGET_CHARS);
			assert.match(prompt1, /模型池（严格白名单）/);
			assert.equal(prompt1.includes("Active tools:"), false);

			const emptyPoolPrompt = buildUnifiedSystemPrompt({ role: "main", profiles, modelPool: { models: [] } });
			assert.match(emptyPoolPrompt, /模型池：未限制/);
		} finally {
			db.close();
		}
	});

	it("5. builtin example collaboration Skills (team-queue, independent-review) exist on disk with disable-model-invocation: true", () => {
		const skillsRoot = resolve(repoRoot, "pi-extensions/unified-board/skills");
		for (const skillName of ["team-queue", "independent-review"]) {
			const content = readFileSync(join(skillsRoot, skillName, "SKILL.md"), "utf8");
			assert.match(content, new RegExp(`^name:\\s*${skillName}$`, "m"));
			assert.match(content, /^disable-model-invocation:\s*true$/m);
			assert.match(content, /invoke_subagent/);
		}
	});
});
