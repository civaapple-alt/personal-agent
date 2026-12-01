import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PiRpcWorker } from "@pa/pi-rpc";
import {
	buildUnifiedPiSpawnConfig,
	openUnifiedDatabase,
	startUnifiedBoardBridge,
	UnifiedBoardToolHandler,
	UnifiedRunStore,
} from "../../packages/server/src/orchestrator/unified/index.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const unifiedBoardExtensionPath = resolve(repoRoot, "pi-extensions/unified-board/index.ts");

function hasLocalPiBinary(): boolean {
	const res = spawnSync("pi", ["--version"], { stdio: "ignore" });
	return res.status === 0;
}

test(
	"P-1004-B zero-cost real Pi RPC protocol check: get_commands manual skill, scout final activeTools, and bridge transport",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async () => {
		const tmpRoot = mkdtempSync(join(tmpdir(), "pa-unified-pi-rpc-"));
		const piAgentDir = join(tmpRoot, "pi-agent");
		const skillDir = join(tmpRoot, "skills", "manual-audit");
		const sessionFile = join(tmpRoot, "scout.jsonl");
		mkdirSync(piAgentDir, { recursive: true });
		mkdirSync(skillDir, { recursive: true });

		// Skill with disable-model-invocation: true must be discoverable via get_commands without model invocation.
		writeFileSync(
			join(skillDir, "SKILL.md"),
			[
				"---",
				"name: manual-audit",
				"description: Manual audit workflow triggered explicitly via slash command",
				"disable-model-invocation: true",
				"---",
				"",
				"Run manual audit steps.",
			].join("\n"),
			"utf8",
		);

		const db = openUnifiedDatabase(":memory:");
		const store = new UnifiedRunStore(db);
		const project = store.createProject({
			name: "Pi Protocol Check",
			orgId: "org-proto",
			createdByUserId: "user-proto",
		});

		let reportedReady: { authorName: string; activeTools: string[] } | null = null;
		let resolveReady: (() => void) | null = null;
		const readyPromise = new Promise<void>((resolveFn) => {
			resolveReady = resolveFn;
		});

		const handler = new UnifiedBoardToolHandler(store, {
			onWorkerReady: (info) => {
				reportedReady = info;
				resolveReady?.();
			},
		});

		const bridge = await startUnifiedBoardBridge({
			handler,
			resolveCaller: () => ({
				projectId: project.id,
				authorName: "scout-proto",
				initiatorUserId: "user-proto",
				orgId: "org-proto",
			}),
		});

		const scoutProfile = store.getAgentProfileByName("scout");
		assert.ok(scoutProfile);

		const spawnConfig = buildUnifiedPiSpawnConfig({
			role: "subagent",
			tools: scoutProfile.tools,
			sessionFile,
			unifiedBoardExtensionPath,
			bridgeUrl: bridge.url,
			bridgeToken: bridge.token,
			projectId: project.id,
			instanceName: "scout-proto",
			subagentProfile: scoutProfile,
			skillDirs: [join(tmpRoot, "skills")],
		});

		// Strip `--mode rpc` and `--session <file>` because PiRpcWorker manages those flags directly.
		const extraArgs: string[] = ["--offline"];
		for (let i = 0; i < spawnConfig.args.length; i += 1) {
			const arg = spawnConfig.args[i];
			if (arg === "--mode" || arg === "--session") {
				i += 1;
				continue;
			}
			if (arg !== undefined) extraArgs.push(arg);
		}

		const worker = new PiRpcWorker({
			cwd: tmpRoot,
			noSession: true,
			args: extraArgs,
			env: {
				...spawnConfig.env,
				PI_CODING_AGENT_DIR: piAgentDir,
			},
		});

		try {
			await worker.start();
			// Wait briefly for session_start -> /ready telemetry from unified-board extension.
			await Promise.race([readyPromise, new Promise((resolveFn) => setTimeout(resolveFn, 5_000))]);

			// 1. Verify disable-model-invocation: true skill appears in Pi native get_commands.
			const commands = await worker.getCommands();
			const manualSkillCmd = commands.find(
				(cmd) => cmd.name === "skill:manual-audit" || cmd.name === "manual-audit",
			);
			assert.ok(
				manualSkillCmd,
				`expected manual-audit skill in get_commands, got: ${commands.map((c) => c.name).join(", ")}`,
			);

			// 2. Verify real Pi process final active tool list for scout: strictly read-only + board_post, no edit/write/bash/board_add.
			assert.ok(reportedReady, "expected unified-board extension to report activeTools via /ready");
			const readyInfo = reportedReady as { authorName: string; activeTools: string[] };
			assert.ok(readyInfo.activeTools.includes("read"), `missing read in ${readyInfo.activeTools.join(",")}`);
			assert.ok(readyInfo.activeTools.includes("grep"), `missing grep in ${readyInfo.activeTools.join(",")}`);
			assert.ok(readyInfo.activeTools.includes("find"), `missing find in ${readyInfo.activeTools.join(",")}`);
			assert.ok(readyInfo.activeTools.includes("ls"), `missing ls in ${readyInfo.activeTools.join(",")}`);
			assert.ok(
				readyInfo.activeTools.includes("board_post"),
				`missing board_post in ${readyInfo.activeTools.join(",")}`,
			);
			assert.equal(readyInfo.activeTools.includes("edit"), false, "scout must not have edit");
			assert.equal(readyInfo.activeTools.includes("write"), false, "scout must not have write");
			assert.equal(readyInfo.activeTools.includes("bash"), false, "scout must not have bash");
			assert.equal(readyInfo.activeTools.includes("board_add"), false, "subagent must not mount board_add");

			// 3. Verify controlled loopback bridge transport for board_post.
			const postRes = await fetch(new URL("/board/post", bridge.url), {
				method: "POST",
				headers: {
					Authorization: `Bearer ${bridge.token}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ mentions: ["main"], message: "Protocol transport verified" }),
			});
			assert.equal(postRes.status, 200);
			const posts = store.listBoardPosts(project.id);
			assert.equal(posts.length, 1);
			assert.equal(posts[0]?.message, "Protocol transport verified");
		} finally {
			await worker.stop();
			await bridge.close();
			db.close();
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	},
);

test(
	"P-1004-C zero-cost real Pi RPC protocol check: reviewer final activeTools exclude edit/write, include bash, and record runtime_ready telemetry",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async () => {
		const tmpRoot = mkdtempSync(join(tmpdir(), "pa-unified-reviewer-rpc-"));
		const piAgentDir = join(tmpRoot, "pi-agent");
		const sessionFile = join(tmpRoot, "reviewer.jsonl");
		mkdirSync(piAgentDir, { recursive: true });

		const db = openUnifiedDatabase(":memory:");
		const store = new UnifiedRunStore(db);
		const project = store.createProject({
			name: "Reviewer Protocol Check",
			orgId: "org-proto",
			createdByUserId: "user-proto",
		});

		let reportedReady: {
			authorName: string;
			activeTools: string[];
			actualModel: { provider: string; model: string; thinkingLevel?: string } | null;
		} | null = null;
		let resolveReady: (() => void) | null = null;
		const readyPromise = new Promise<void>((resolveFn) => {
			resolveReady = resolveFn;
		});

		const handler = new UnifiedBoardToolHandler(
			store,
			{
				onWorkerReady: (info) => {
					reportedReady = info;
					resolveReady?.();
				},
			},
			{ allowReviewerProfiles: true },
		);

		const bridge = await startUnifiedBoardBridge({
			handler,
			resolveCaller: () => ({
				projectId: project.id,
				authorName: "reviewer-proto",
				initiatorUserId: "user-proto",
				orgId: "org-proto",
			}),
		});

		const reviewerProfile = store.getAgentProfileByName("reviewer");
		assert.ok(reviewerProfile);

		const spawnConfig = buildUnifiedPiSpawnConfig({
			role: "subagent",
			tools: reviewerProfile.tools,
			sessionFile,
			unifiedBoardExtensionPath,
			bridgeUrl: bridge.url,
			bridgeToken: bridge.token,
			projectId: project.id,
			instanceName: "reviewer-proto",
			subagentProfile: reviewerProfile,
		});

		const extraArgs: string[] = ["--offline"];
		for (let i = 0; i < spawnConfig.args.length; i += 1) {
			const arg = spawnConfig.args[i];
			if (arg === "--mode" || arg === "--session") {
				i += 1;
				continue;
			}
			if (arg !== undefined) extraArgs.push(arg);
		}

		const worker = new PiRpcWorker({
			cwd: tmpRoot,
			noSession: true,
			args: extraArgs,
			env: {
				...spawnConfig.env,
				PI_CODING_AGENT_DIR: piAgentDir,
			},
		});

		try {
			await worker.start();
			await Promise.race([readyPromise, new Promise((resolveFn) => setTimeout(resolveFn, 5_000))]);

			assert.ok(reportedReady, "expected unified-board extension to report reviewer activeTools via /ready");
			const readyInfo = reportedReady as {
				authorName: string;
				activeTools: string[];
				actualModel: { provider: string; model: string; thinkingLevel?: string } | null;
			};

			// Reviewer must have read-only tools + bash + board_post, and strictly NO edit/write/board_add.
			assert.ok(readyInfo.activeTools.includes("read"));
			assert.ok(readyInfo.activeTools.includes("grep"));
			assert.ok(readyInfo.activeTools.includes("find"));
			assert.ok(readyInfo.activeTools.includes("ls"));
			assert.ok(readyInfo.activeTools.includes("bash"));
			assert.ok(readyInfo.activeTools.includes("board_post"));
			assert.equal(readyInfo.activeTools.includes("edit"), false, "reviewer must not have edit");
			assert.equal(readyInfo.activeTools.includes("write"), false, "reviewer must not have write");
			assert.equal(readyInfo.activeTools.includes("board_add"), false, "reviewer must not mount board_add");

			// Verify getState() + /ready actualModel telemetry contract (offline isolated agent dir may have null model when no key is configured).
			const state = await worker.getState();
			if (state.model) {
				assert.equal(readyInfo.actualModel?.provider, state.model.provider);
				assert.equal(readyInfo.actualModel?.model, state.model.id);
			} else {
				assert.equal(readyInfo.actualModel, null);
			}
		} finally {
			await worker.stop();
			await bridge.close();
			db.close();
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	},
);

test(
	"P-1004-D zero-cost real Pi RPC skill discovery: builtin example skills, custom user skill, and inherited ~/.pi skill via get_commands",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async () => {
		const tmpRoot = mkdtempSync(join(tmpdir(), "pa-unified-stage4-skills-"));
		const piAgentDir = join(tmpRoot, "pi-agent");
		const inheritedSkillDir = join(piAgentDir, "skills", "external-workflow");
		const customSkillsRoot = join(tmpRoot, "custom-skills");
		const customSkillDir = join(customSkillsRoot, "custom-collab");
		const builtinSkillsRoot = resolve(repoRoot, "pi-extensions/unified-board/skills");
		mkdirSync(inheritedSkillDir, { recursive: true });
		mkdirSync(customSkillDir, { recursive: true });

		writeFileSync(
			join(customSkillDir, "SKILL.md"),
			[
				"---",
				"name: custom-collab",
				"description: User custom collaboration skill",
				"disable-model-invocation: true",
				"---",
				"",
				"Custom collaboration steps.",
			].join("\n"),
			"utf8",
		);
		writeFileSync(
			join(inheritedSkillDir, "SKILL.md"),
			[
				"---",
				"name: external-workflow",
				"description: External standard Pi workflow package skill inherited from ~/.pi",
				"disable-model-invocation: true",
				"---",
				"",
				"External workflow steps.",
			].join("\n"),
			"utf8",
		);

		const worker = new PiRpcWorker({
			cwd: tmpRoot,
			noSession: true,
			args: ["--offline", "--no-extensions", "--skill", builtinSkillsRoot, "--skill", customSkillsRoot],
			env: {
				PI_CODING_AGENT_DIR: piAgentDir,
			},
		});

		try {
			await worker.start();
			const commands = await worker.getCommands();
			const names = new Set(commands.map((c) => c.name));

			for (const expected of [
				"skill:team-queue",
				"skill:independent-review",
				"skill:custom-collab",
				"skill:external-workflow",
			]) {
				assert.ok(
					names.has(expected) || names.has(expected.replace(/^skill:/, "")),
					`expected ${expected} in get_commands, got: ${[...names].join(", ")}`,
				);
			}
		} finally {
			await worker.stop();
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	},
);
