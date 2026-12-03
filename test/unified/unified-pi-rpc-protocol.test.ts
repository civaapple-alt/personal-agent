import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PiRpcWorker, readPiDiscoveredCommands } from "@pa/pi-rpc";
import {
	buildUnifiedPiSpawnConfig,
	createPiRpcUnifiedExecutor,
	createUnifiedBoardHttpBridge,
	openUnifiedDatabase,
	runUnifiedTurn,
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
	"P-1012 real Pi asks through RPC and returns the user's answer to the model",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async () => {
		const tmpRoot = mkdtempSync(join(tmpdir(), "pa-question-roundtrip-"));
		const agentDir = join(tmpRoot, "agent");
		mkdirSync(agentDir, { recursive: true });
		let calls = 0;
		let secondRequest = "";
		let cancelDialog = false;
		const server = createServer(async (req, res) => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(Buffer.from(chunk));
			const body = Buffer.concat(chunks).toString("utf8");
			calls += 1;
			res.writeHead(200, { "content-type": "text/event-stream" });
			const write = (delta: object, finish: string | null) =>
				res.write(
					`data: ${JSON.stringify({ id: "local-1", object: "chat.completion.chunk", created: 1, model: "fake-chat", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
				);
			write({ role: "assistant" }, null);
			if (calls === 1) {
				write(
					{
						tool_calls: [
							{
								index: 0,
								id: "ask-1",
								type: "function",
								function: {
									name: "ask_user_question",
									arguments: JSON.stringify({
										questions: [
											{
												header: "Storage",
												question: "Which storage?",
												options: [
													{ label: "SQLite", description: "Local database" },
													{ label: "Files", description: "Plain files" },
												],
											},
										],
									}),
								},
							},
							{
								index: 1,
								id: "read-1",
								type: "function",
								function: { name: "read", arguments: JSON.stringify({ path: "not-read.txt" }) },
							},
						],
					},
					null,
				);
				write({}, "tool_calls");
			} else {
				secondRequest = body;
				write({ content: "Answer received." }, null);
				write({}, "stop");
			}
			res.end("data: [DONE]\n\n");
		});
		await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		writeFileSync(
			join(agentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${address.port}/v1`,
						api: "openai-completions",
						apiKey: "local-test-key",
						models: [
							{
								id: "fake-chat",
								name: "Fake",
								reasoning: false,
								input: ["text"],
								contextWindow: 4096,
								maxTokens: 256,
							},
						],
					},
				},
			}),
		);
		const worker = new PiRpcWorker({
			cwd: tmpRoot,
			noSession: true,
			provider: "localtest",
			model: "fake-chat",
			env: { PI_CODING_AGENT_DIR: agentDir },
			args: [
				"--no-extensions",
				"--no-skills",
				"--extension",
				askUserQuestionExtensionPath,
				"--tools",
				"read,ask_user_question",
			],
			onDialog: (request) => {
				assert.equal(request.method, "select");
				assert.ok(request.method === "select" && request.options[0]?.includes("SQLite"));
				if (cancelDialog) return { cancelled: true };
				return { value: request.method === "select" ? request.options[0]! : "" };
			},
		});
		try {
			await worker.start();
			const result = await worker.runPromptAndWait("Ask which storage to use.", { timeoutMs: 15000 });
			assert.equal(result.aborted, false);
			assert.ok(result.toolExecutions.some((item) => item.toolName === "ask_user_question" && !item.isError));
			assert.ok(!result.toolExecutions.some((item) => item.toolName === "read"));
			assert.match(secondRequest, /SQLite/);
			assert.match(result.assistantText, /Answer received/);
			calls = 0;
			secondRequest = "";
			cancelDialog = true;
			const cancelled = await worker.runPromptAndWait("Ask again.", { timeoutMs: 15000 });
			assert.equal(cancelled.aborted, false);
			assert.match(secondRequest, /User declined to answer questions/);
		} finally {
			await worker.stop();
			await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	},
);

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

test(
	"P-1012 S5 real Pi respects isolated and inherited Skill discovery for main and subagent",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async () => {
		const root = mkdtempSync(join(tmpdir(), "pa-s5-resources-"));
		const home = join(root, "home");
		const cwd = join(root, "workspace");
		const agentDir = join(home, ".pi", "agent");
		const builtin = join(root, "builtin");
		const project = join(cwd, ".agents", "skills", "project-probe");
		const global = join(home, ".agents", "skills", "global-probe");
		const manual = join(builtin, "manual-probe");
		for (const [dir, name, manualOnly] of [
			[project, "project-probe", false],
			[global, "global-probe", false],
			[manual, "manual-probe", true],
		] as const) {
			mkdirSync(dir, { recursive: true });
			writeFileSync(
				join(dir, "SKILL.md"),
				`---\nname: ${name}\ndescription: test skill\n${manualOnly ? "disable-model-invocation: true\n" : ""}---\nTest.\n`,
			);
		}
		mkdirSync(agentDir, { recursive: true });
		try {
			const previousHome = process.env.HOME;
			const previousAgent = process.env.PI_CODING_AGENT_DIR;
			process.env.HOME = home;
			process.env.PI_CODING_AGENT_DIR = agentDir;
			try {
				const menu = await readPiDiscoveredCommands({
					cwd,
					inheritLocalPiResources: false,
					extraSkillPaths: [builtin, join(cwd, ".agents", "skills")],
				});
				const names = new Set(menu.map((cmd) => cmd.name));
				assert.ok(names.has("skill:project-probe"));
				assert.ok(names.has("skill:manual-probe"));
				assert.equal(names.has("skill:global-probe"), false);
			} finally {
				if (previousHome === undefined) delete process.env.HOME;
				else process.env.HOME = previousHome;
				if (previousAgent === undefined) delete process.env.PI_CODING_AGENT_DIR;
				else process.env.PI_CODING_AGENT_DIR = previousAgent;
			}
			for (const role of ["main", "subagent"] as const) {
				for (const [inheritLocal, trusted] of [
					[false, false],
					[false, true],
					[true, false],
					[true, true],
				] as const) {
					const cfg = buildUnifiedPiSpawnConfig({
						role,
						tools: ["read"],
						sessionFile: join(root, `${role}.jsonl`),
						instanceName: role,
						inheritLocalPiResources: inheritLocal,
						approveProjectResources: inheritLocal && trusted,
						skillDirs: [builtin, ...(!inheritLocal && trusted ? [join(cwd, ".agents", "skills")] : [])],
					});
					const args = cfg.args.filter(
						(arg, i, all) =>
							arg !== "--mode" && arg !== "--session" && all[i - 1] !== "--mode" && all[i - 1] !== "--session",
					);
					const worker = new PiRpcWorker({
						cwd,
						noSession: true,
						args,
						env: { ...cfg.env, HOME: home, PI_CODING_AGENT_DIR: agentDir },
					});
					try {
						await worker.start();
						const names = new Set((await worker.getCommands()).map((cmd) => cmd.name));
						assert.equal(names.has("skill:global-probe"), inheritLocal);
						assert.equal(names.has("skill:project-probe"), trusted);
						assert.ok(names.has("skill:manual-probe"));
					} finally {
						await worker.stop();
					}
				}
			}
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	},
);

test(
	"P-1012 S5 trusted project context reaches Pi without global context or manual Skill injection",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async () => {
		const root = mkdtempSync(join(tmpdir(), "pa-s5-context-"));
		const cwd = join(root, "workspace"),
			agentDir = join(root, "agent"),
			skills = join(root, "skills", "manual-probe");
		mkdirSync(cwd, { recursive: true });
		mkdirSync(agentDir, { recursive: true });
		mkdirSync(skills, { recursive: true });
		writeFileSync(join(cwd, "AGENTS.md"), "TRUSTED_PROJECT_MARKER");
		writeFileSync(join(agentDir, "AGENTS.md"), "PRIVATE_GLOBAL_MARKER");
		writeFileSync(
			join(skills, "SKILL.md"),
			"---\nname: manual-probe\ndescription: MANUAL_SKILL_MARKER\ndisable-model-invocation: true\n---\nManual only.\n",
		);
		let requestBody = "";
		const server = createServer(async (req, res) => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(Buffer.from(chunk));
			requestBody = Buffer.concat(chunks).toString("utf8");
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.write(
				`data: ${JSON.stringify({ id: "local", object: "chat.completion.chunk", created: 1, model: "fake-chat", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: null }] })}\n\n`,
			);
			res.end(
				`data: ${JSON.stringify({ id: "local", object: "chat.completion.chunk", created: 1, model: "fake-chat", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
			);
		});
		await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		writeFileSync(
			join(agentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${address.port}/v1`,
						api: "openai-completions",
						apiKey: "local-test-key",
						models: [
							{
								id: "fake-chat",
								name: "Fake",
								reasoning: false,
								input: ["text"],
								contextWindow: 4096,
								maxTokens: 256,
							},
						],
					},
				},
			}),
		);
		const worker = new PiRpcWorker({
			cwd,
			noSession: true,
			provider: "localtest",
			model: "fake-chat",
			env: { PI_CODING_AGENT_DIR: agentDir },
			args: [
				"--no-extensions",
				"--no-skills",
				"--no-context-files",
				"--no-prompt-templates",
				"--no-approve",
				"--skill",
				join(root, "skills"),
				"--append-system-prompt",
				join(cwd, "AGENTS.md"),
				"--tools",
				"read",
			],
		});
		try {
			await worker.start();
			assert.ok((await worker.getCommands()).some((cmd) => cmd.name === "skill:manual-probe"));
			await worker.runPromptAndWait("Hello", { timeoutMs: 15000 });
			assert.match(requestBody, /TRUSTED_PROJECT_MARKER/);
			assert.doesNotMatch(requestBody, /PRIVATE_GLOBAL_MARKER|MANUAL_SKILL_MARKER/);
		} finally {
			await worker.stop();
			await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
			rmSync(root, { recursive: true, force: true });
		}
	},
);

test(
	"P-1012 S6 real Pi exposes visualization and next steps without file preview",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async () => {
		const root = mkdtempSync(join(tmpdir(), "pa-s6-tools-"));
		const agentDir = join(root, "agent");
		mkdirSync(agentDir, { recursive: true });
		let calls = 0;
		let firstRequest = "";
		const server = createServer(async (req, res) => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(Buffer.from(chunk));
			calls++;
			if (calls === 1) firstRequest = Buffer.concat(chunks).toString("utf8");
			res.writeHead(200, { "content-type": "text/event-stream" });
			const emit = (delta: object, finish: string | null) =>
				res.write(
					`data: ${JSON.stringify({ id: "s6", object: "chat.completion.chunk", created: 1, model: "fake-chat", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
				);
			if (calls === 1) {
				emit({ role: "assistant" }, null);
				emit(
					{
						tool_calls: [
							{
								index: 0,
								id: "viz-1",
								type: "function",
								function: {
									name: "visualize",
									arguments: JSON.stringify({ type: "diagram", mermaid: "graph TD; A-->B" }),
								},
							},
							{
								index: 1,
								id: "next-1",
								type: "function",
								function: {
									name: "suggest_next_steps",
									arguments: JSON.stringify({
										suggestions: [{ label: "Continue", prompt: "Continue the work" }],
									}),
								},
							},
						],
					},
					null,
				);
				emit({}, "tool_calls");
			} else {
				emit({ role: "assistant", content: "Done" }, null);
				emit({}, "stop");
			}
			res.end("data: [DONE]\n\n");
		});
		await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		writeFileSync(
			join(agentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${address.port}/v1`,
						api: "openai-completions",
						apiKey: "local-test-key",
						models: [
							{
								id: "fake-chat",
								name: "Fake",
								reasoning: false,
								input: ["text"],
								contextWindow: 4096,
								maxTokens: 256,
							},
						],
					},
				},
			}),
		);
		const worker = new PiRpcWorker({
			cwd: root,
			noSession: true,
			provider: "localtest",
			model: "fake-chat",
			env: { PI_CODING_AGENT_DIR: agentDir },
			args: [
				"--no-extensions",
				"--no-skills",
				"--extension",
				resolve(repoRoot, "pa-extensions/visualize/pi/index.ts"),
				"--extension",
				resolve(repoRoot, "pi-extensions/next-steps/index.ts"),
				"--tools",
				"visualize,suggest_next_steps",
			],
		});
		try {
			await worker.start();
			const result = await worker.runPromptAndWait("Show a diagram and suggest a next step", { timeoutMs: 15000 });
			assert.equal(result.toolExecutions[0]?.isError, false, JSON.stringify(result.toolExecutions[0]?.result));
			assert.deepEqual(
				result.toolExecutions.map((call) => [call.toolName, call.isError]),
				[
					["visualize", false],
					["suggest_next_steps", false],
				],
			);
			const req = JSON.parse(firstRequest) as {
				tools: Array<{ function: { name: string; parameters: { properties: { type?: { enum?: string[] } } } } }>;
			};
			assert.deepEqual(
				req.tools.find((tool) => tool.function.name === "visualize")?.function.parameters.properties.type?.enum,
				["diagram", "comparison"],
			);
			calls = 0;
			const db = openUnifiedDatabase(":memory:");
			try {
				const store = new UnifiedRunStore(db);
				const project = store.createProject({ name: "S6", createdByUserId: "owner" });
				const chat = store.createChat({
					projectId: project.id,
					ownerUserId: "owner",
					chatRole: "main",
					title: "Main",
				});
				const executor = createPiRpcUnifiedExecutor({
					cwd: root,
					workerFactory: (options) =>
						new PiRpcWorker({
							...options,
							provider: "localtest",
							model: "fake-chat",
							env: { ...options.env, PI_CODING_AGENT_DIR: agentDir },
						}),
				});
				const turn = await runUnifiedTurn({
					store,
					projectId: project.id,
					chatId: chat.id,
					initiatorUserId: "owner",
					userPrompt: "Show diagram",
					executor,
				});
				assert.deepEqual(
					turn.mainRuns[0]?.toolCards?.map((card) => card.toolName),
					["visualize", "suggest_next_steps"],
				);
			} finally {
				db.close();
			}
		} finally {
			await worker.stop();
			await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
			rmSync(root, { recursive: true, force: true });
		}
	},
);

test(
	"P-1012 S6 real Pi web search uses the configured local provider",
	{ skip: !hasLocalPiBinary() && "local pi CLI binary not available" },
	async (t) => {
		const { findInstalledPiWebAccess } = await import("../../packages/server/src/extensions/web-access/package.ts");
		const installed = await findInstalledPiWebAccess("pi");
		if (!installed) {
			t.skip("pi-web-access is not installed");
			return;
		}
		const root = mkdtempSync(join(tmpdir(), "pa-s6-search-"));
		const agentDir = join(root, "agent");
		mkdirSync(agentDir, { recursive: true });
		let modelCalls = 0;
		let searchCalls = 0;
		const server = createServer(async (req, res) => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(Buffer.from(chunk));
			if (req.url === "/search") {
				searchCalls++;
				res.writeHead(200, { "content-type": "application/json" });
				res.end(
					JSON.stringify({
						results: [
							{ title: "Local search result", url: "https://example.org/result", highlights: ["test result"] },
						],
					}),
				);
				return;
			}
			modelCalls++;
			res.writeHead(200, { "content-type": "text/event-stream" });
			const emit = (delta: object, finish: string | null) =>
				res.write(
					`data: ${JSON.stringify({ id: "s6-search", object: "chat.completion.chunk", created: 1, model: "fake-chat", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
				);
			if (modelCalls === 1) {
				emit({ role: "assistant" }, null);
				emit(
					{
						tool_calls: [
							{
								index: 0,
								id: "search-1",
								type: "function",
								function: { name: "web_search", arguments: JSON.stringify({ query: "local test" }) },
							},
						],
					},
					null,
				);
				emit({}, "tool_calls");
			} else {
				emit({ role: "assistant", content: "Done" }, null);
				emit({}, "stop");
			}
			res.end("data: [DONE]\n\n");
		});
		await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		writeFileSync(
			join(agentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${address.port}/v1`,
						api: "openai-completions",
						apiKey: "local-test-key",
						models: [
							{
								id: "fake-chat",
								name: "Fake",
								reasoning: false,
								input: ["text"],
								contextWindow: 4096,
								maxTokens: 256,
							},
						],
					},
				},
			}),
		);
		const worker = new PiRpcWorker({
			cwd: root,
			noSession: true,
			provider: "localtest",
			model: "fake-chat",
			env: {
				PI_CODING_AGENT_DIR: agentDir,
				EXA_API_KEY: "local-test-key",
				EXA_BASE_URL: `http://127.0.0.1:${address.port}`,
				PA_WEB_SEARCH_PROVIDER: "exa",
			},
			args: [
				"--no-extensions",
				"--no-skills",
				"--extension",
				installed.entry,
				"--tools",
				"web_search,get_search_content,fetch_content",
			],
		});
		try {
			await worker.start();
			const result = await worker.runPromptAndWait("Search the web", { timeoutMs: 15000 });
			assert.equal(result.toolExecutions[0]?.isError, false, JSON.stringify(result.toolExecutions[0]?.result));
			assert.equal(searchCalls, 1);
			assert.match(JSON.stringify(result.toolExecutions[0]?.result), /Local search result/);
		} finally {
			await worker.stop();
			await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
			rmSync(root, { recursive: true, force: true });
		}
	},
);
