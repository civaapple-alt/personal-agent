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
	createUnifiedBoardHttpBridge,
	openUnifiedDatabase,
	UnifiedRunStore,
} from "../../packages/server/src/orchestrator/unified/index.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const unifiedBoardExtensionPath = resolve(repoRoot, "pi-extensions/unified-board/index.ts");
const askUserQuestionExtensionPath = resolve(repoRoot, "pi-extensions/ask-user-question/index.ts");

function hasLocalPiBinary(): boolean {
	const res = spawnSync("pi", ["--version"], { stdio: "ignore" });
	return res.status === 0;
}

test(
	"P-1012 Main Pi session exposes ask_user_question without enabling it for subagents",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async () => {
		const tmpRoot = mkdtempSync(join(tmpdir(), "pa-question-pi-rpc-"));
		const bridge = await createUnifiedBoardHttpBridge(
			{
				defineSubagent: () => ({ profile: { id: "p1", name: "custom", tools: ["read"] } }),
				invokeSubagent: () => ({ runId: "r1", instanceName: "scout", status: "running" }),
				reportArtifacts: () => ({ artifacts: [] }),
			},
			new AbortController().signal,
		);
		const config = buildUnifiedPiSpawnConfig({
			role: "main",
			tools: ["read"],
			sessionFile: join(tmpRoot, "main.jsonl"),
			unifiedBoardExtensionPath,
			askUserQuestionExtensionPath,
			bridgeUrl: bridge.url,
			bridgeToken: bridge.token,
			projectId: "p1",
			instanceName: "main",
		});
		const extraArgs = ["--offline"];
		for (let i = 0; i < config.args.length; i += 1) {
			const arg = config.args[i]!;
			if (arg === "--mode" || arg === "--session") i += 1;
			else extraArgs.push(arg);
		}
		const worker = new PiRpcWorker({
			cwd: tmpRoot,
			noSession: true,
			args: extraArgs,
			env: { ...config.env, PI_CODING_AGENT_DIR: join(tmpRoot, "pi-agent") },
		});
		try {
			await worker.start();
			const deadline = Date.now() + 5000;
			while (!bridge.getReadyTelemetry() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
			assert.ok(bridge.getReadyTelemetry()?.activeTools.includes("ask_user_question"));
			const subagent = buildUnifiedPiSpawnConfig({
				role: "subagent",
				tools: ["read"],
				sessionFile: join(tmpRoot, "subagent.jsonl"),
				askUserQuestionExtensionPath,
				instanceName: "scout",
			});
			assert.ok(!subagent.args.includes(askUserQuestionExtensionPath));
		} finally {
			await worker.stop();
			await bridge.close();
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	},
);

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

		const abortCtrl = new AbortController();
		const bridge = await createUnifiedBoardHttpBridge(
			{
				defineSubagent: () => ({ profile: { id: "p1", name: "custom", tools: ["read"] } }),
				invokeSubagent: () => ({ runId: "r1", instanceName: "scout-proto", status: "running" }),
				reportArtifacts: (args) => ({
					artifacts: args.artifacts.map((a) => ({ kind: "note" as const, label: a.label ?? "note" })),
				}),
			},
			abortCtrl.signal,
		);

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
			const deadline = Date.now() + 5_000;
			while (!bridge.getReadyTelemetry() && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 50));
			}

			// 1. Verify disable-model-invocation: true skill appears in Pi native get_commands.
			const commands = await worker.getCommands();
			const manualSkillCmd = commands.find(
				(cmd) => cmd.name === "skill:manual-audit" || cmd.name === "manual-audit",
			);
			assert.ok(
				manualSkillCmd,
				`expected manual-audit skill in get_commands, got: ${commands.map((c) => c.name).join(", ")}`,
			);

			// 2. Verify real Pi process final active tool list for scout: strictly read-only + report_artifacts, no edit/write/bash/invoke_subagent.
			const readyInfo = bridge.getReadyTelemetry();
			assert.ok(readyInfo, "expected unified-board extension to report activeTools via /ready");
			assert.ok(readyInfo.activeTools.includes("read"), `missing read in ${readyInfo.activeTools.join(",")}`);
			assert.ok(readyInfo.activeTools.includes("grep"), `missing grep in ${readyInfo.activeTools.join(",")}`);
			assert.ok(readyInfo.activeTools.includes("find"), `missing find in ${readyInfo.activeTools.join(",")}`);
			assert.ok(readyInfo.activeTools.includes("ls"), `missing ls in ${readyInfo.activeTools.join(",")}`);
			assert.ok(
				readyInfo.activeTools.includes("report_artifacts"),
				`missing report_artifacts in ${readyInfo.activeTools.join(",")}`,
			);
			assert.equal(readyInfo.activeTools.includes("edit"), false, "scout must not have edit");
			assert.equal(readyInfo.activeTools.includes("write"), false, "scout must not have write");
			assert.equal(readyInfo.activeTools.includes("bash"), false, "scout must not have bash");
			assert.equal(
				readyInfo.activeTools.includes("invoke_subagent"),
				false,
				"subagent must not mount invoke_subagent",
			);
			assert.equal(
				readyInfo.activeTools.includes("define_subagent"),
				false,
				"subagent must not mount define_subagent",
			);

			// 3. Verify controlled loopback bridge transport for report_artifacts.
			const artRes = await fetch(new URL("/subagents/artifacts", bridge.url), {
				method: "POST",
				headers: {
					Authorization: `Bearer ${bridge.token}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ artifacts: [{ kind: "note", label: "Protocol transport verified" }] }),
			});
			assert.equal(artRes.status, 200);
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

		const abortCtrl = new AbortController();
		const bridge = await createUnifiedBoardHttpBridge(
			{
				defineSubagent: () => ({ profile: { id: "p1", name: "custom", tools: ["read"] } }),
				invokeSubagent: () => ({ runId: "r1", instanceName: "reviewer-proto", status: "running" }),
				reportArtifacts: () => ({ artifacts: [] }),
			},
			abortCtrl.signal,
		);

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
			const deadline = Date.now() + 5_000;
			while (!bridge.getReadyTelemetry() && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 50));
			}

			const readyInfo = bridge.getReadyTelemetry();
			assert.ok(readyInfo, "expected unified-board extension to report reviewer activeTools via /ready");

			// Reviewer must have read-only tools + bash + report_artifacts, and strictly NO edit/write/invoke_subagent.
			assert.ok(readyInfo.activeTools.includes("read"));
			assert.ok(readyInfo.activeTools.includes("grep"));
			assert.ok(readyInfo.activeTools.includes("find"));
			assert.ok(readyInfo.activeTools.includes("ls"));
			assert.ok(readyInfo.activeTools.includes("bash"));
			assert.ok(readyInfo.activeTools.includes("report_artifacts"));
			assert.equal(readyInfo.activeTools.includes("edit"), false, "reviewer must not have edit");
			assert.equal(readyInfo.activeTools.includes("write"), false, "reviewer must not have write");
			assert.equal(
				readyInfo.activeTools.includes("invoke_subagent"),
				false,
				"reviewer must not mount invoke_subagent",
			);
			assert.equal(
				readyInfo.activeTools.includes("define_subagent"),
				false,
				"reviewer must not mount define_subagent",
			);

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
