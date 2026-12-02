import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	buildUnifiedPiSpawnConfig,
	createPiRpcUnifiedExecutor,
	type UnifiedRpcWorkerLike,
} from "../packages/server/src/orchestrator/unified/index.ts";
import {
	compareEntryNamesNfc,
	ensurePaContextGitExcluded,
	evictSpecIndex,
	getSpecIndex,
	grepSpecs,
	parseSpecDocument,
	projectHasSpecs,
	resolveSpecPath,
	SpecIndex,
	searchSpecs,
	serializeSpecFrontmatter,
	sliceGraph,
	updateFrontmatterText,
	validateSpecs,
} from "../pi-extensions/spec-graph/core/index.ts";
import specGraphExtension, {
	resolveSpecPromptRule,
	SPEC_ALL_TOOLS,
	SPEC_READ_TOOLS,
	SPEC_RULE_FULL,
	SPEC_RULE_READONLY,
	SPEC_SECTION,
	SPEC_WRITE_TOOLS,
} from "../pi-extensions/spec-graph/index.ts";
import type { SpecExtensionApi, SpecToolResult } from "../pi-extensions/spec-graph/tools/index.ts";

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), "pa-spec-graph-test-"));
	return Promise.resolve()
		.then(() => fn(dir))
		.finally(() => {
			evictSpecIndex(dir);
			rmSync(dir, { recursive: true, force: true });
		});
}

describe("pi-extensions/spec-graph core", () => {
	it("parses frontmatter, serializes canonically, and losslessly updates frontmatter without touching body", () => {
		const original = [
			"---",
			"# keep this comment",
			"title: Auth Flow",
			"id: module-auth",
			"type: module-design",
			"status: draft",
			"tags: [auth, security]",
			"custom-meta:",
			"  owner: team-a",
			"---",
			"",
			"# Auth Flow",
			"",
			"Exact body bytes: 日本語 / 中文 / `code`.",
			"",
		].join("\r\n");

		const parsed = parseSpecDocument(original);
		assert.ok(parsed);
		assert.equal(parsed.frontmatter.id, "module-auth");
		assert.equal(parsed.frontmatter.type, "module-design");
		assert.equal(parsed.frontmatter.status, "draft");
		assert.deepEqual(parsed.frontmatter.tags, ["auth", "security"]);
		assert.equal(parsed.eol, "\r\n");

		const updated = updateFrontmatterText(original, {
			status: "active",
			parent: "architecture",
		});
		// Original field order, comment, nested block, CRLF, and exact body must be preserved.
		assert.ok(updated.includes("# keep this comment\r\n"));
		assert.ok(updated.indexOf("title: Auth Flow") < updated.indexOf("id: module-auth"));
		assert.ok(updated.includes("status: active\r\n"));
		assert.ok(updated.includes("custom-meta:\r\n  owner: team-a\r\n"));
		assert.ok(updated.includes("parent: architecture\r\n"));
		assert.equal(updated.slice(updated.indexOf("# Auth Flow")), original.slice(original.indexOf("# Auth Flow")));

		assert.throws(() => updateFrontmatterText(original, { id: null }), /Cannot remove/);
		assert.throws(() => updateFrontmatterText(original, { type: "" }), /Cannot remove/);

		const canonical = serializeSpecFrontmatter({
			id: "goal",
			type: "goal-and-requirements",
			status: "active",
			title: "Product: Overview",
			tags: ["core"],
		});
		assert.ok(
			canonical.startsWith('---\nid: goal\ntype: goal-and-requirements\nstatus: active\ntitle: "Product: Overview"'),
		);
	});

	it("scans workspace + .pa/context/, ignores external AI scratch dirs, and orders deterministically by NFC", async () => {
		await withTempDir((dir) => {
			mkdirSync(join(dir, "packages/api"), { recursive: true });
			mkdirSync(join(dir, ".pa/context"), { recursive: true });
			mkdirSync(join(dir, ".claude"), { recursive: true });
			mkdirSync(join(dir, "node_modules/pkg"), { recursive: true });

			writeFileSync(
				join(dir, "goal-and-requirements.md"),
				"---\nid: goal\ntype: goal-and-requirements\nstatus: active\ntitle: Product Goal\n---\n\nCore product goal.\n",
			);
			writeFileSync(
				join(dir, "packages/api/SPEC.md"),
				"---\nid: module-api\ntype: module-design\nstatus: active\ntitle: API Module\nparent: goal\ntags: [http]\n---\n\n## Routing\n\nHandles authentication tokens and rate limiting.\n",
			);
			writeFileSync(
				join(dir, ".pa/context/TASK-done.md"),
				"---\nid: task-done\ntype: task-spec\nstatus: done\ntitle: Old Task\nparent: module-api\n---\n\nHandles authentication tokens legacy.\n",
			);
			writeFileSync(
				join(dir, ".pa/context/TASK-live.md"),
				"---\nid: task-live\ntype: task-spec\nstatus: draft\ntitle: Active Task\nparent: module-api\n---\n\nNew token rotation plan.\n",
			);
			// Ignored directories must not pollute the graph.
			writeFileSync(
				join(dir, ".claude/plan.md"),
				"---\nid: claude-noise\ntype: task-spec\n---\nShould be ignored.\n",
			);
			writeFileSync(
				join(dir, "node_modules/pkg/SPEC.md"),
				"---\nid: nm-noise\ntype: module-design\n---\nShould be ignored.\n",
			);

			const index = new SpecIndex(dir);
			const graph = index.getGraph();
			assert.equal(graph.byId.has("goal"), true);
			assert.equal(graph.byId.has("module-api"), true);
			assert.equal(graph.byId.has("task-live"), true);
			assert.equal(graph.byId.has("task-done"), true);
			assert.equal(graph.byId.has("claude-noise"), false);
			assert.equal(graph.byId.has("nm-noise"), false);

			// Ranked search finds governing section and hides finished task-specs by default.
			const hits = searchSpecs(graph, { query: ["authentication tokens", "rate limiting"] });
			assert.ok(hits.length >= 1);
			assert.equal(hits[0]!.specId, "module-api");
			assert.equal(
				hits.some((h) => h.specId === "task-done"),
				false,
			);

			// Explicit type: "task-spec" surfaces finished task-specs.
			const taskHits = searchSpecs(graph, { query: "authentication tokens", type: "task-spec" });
			assert.equal(
				taskHits.some((h) => h.specId === "task-done"),
				true,
			);

			// Grep pagination & finished task-spec exclusion.
			const grepRes = grepSpecs(graph, { pattern: "authentication", limit: 1 });
			assert.equal(grepRes.matches.length, 1);
			assert.equal(grepRes.matches[0]!.specId, "module-api");
			assert.equal(grepRes.hasMore, false);

			// Slice graph excludes done task-specs unless includeDoneTasks is true.
			const sliceDefault = sliceGraph(graph, { id: "module-api", mode: "subtree", depth: 2 });
			assert.equal(
				sliceDefault.nodes.some((n) => n.id === "task-done"),
				false,
			);
			assert.equal(
				sliceDefault.nodes.some((n) => n.id === "task-live"),
				true,
			);

			const sliceAll = sliceGraph(graph, { id: "module-api", mode: "subtree", depth: 2, includeDoneTasks: true });
			assert.equal(
				sliceAll.nodes.some((n) => n.id === "task-done"),
				true,
			);

			// NFC total order comparator: precomposed and decomposed sort deterministically.
			const nfc = "caf\u00e9.md";
			const nfd = "cafe\u0301.md";
			assert.notEqual(compareEntryNamesNfc(nfc, nfd), 0);
			assert.equal(compareEntryNamesNfc(nfc, nfd), -compareEntryNamesNfc(nfd, nfc));
		});
	});

	it("projectHasSpecs ignores ephemeral task-specs and detects durable specs", async () => {
		await withTempDir((dir) => {
			mkdirSync(join(dir, ".pa/context"), { recursive: true });
			writeFileSync(
				join(dir, ".pa/context/TASK-only.md"),
				"---\nid: task-only\ntype: task-spec\nstatus: draft\n---\nScratch.\n",
			);
			assert.equal(projectHasSpecs(dir), false);

			writeFileSync(
				join(dir, "goal-and-requirements.md"),
				"---\nid: goal\ntype: goal-and-requirements\nstatus: active\n---\nDurable.\n",
			);
			assert.equal(projectHasSpecs(dir), true);
		});
	});

	it("detects duplicate IDs, dangling links, and parent cycles", async () => {
		await withTempDir((dir) => {
			writeFileSync(
				join(dir, "a.md"),
				"---\nid: dup\ntype: module-design\nparent: b\ndepends-on: [missing-dep]\n---\nA\n",
			);
			writeFileSync(join(dir, "b.md"), "---\nid: b\ntype: module-design\nparent: dup\n---\nB\n");
			writeFileSync(join(dir, "c.md"), "---\nid: dup\ntype: module-design\n---\nDuplicate C\n");

			const validation = validateSpecs(getSpecIndex(dir).getGraph());
			assert.equal(validation.ok, false);
			assert.ok(validation.issues.some((i) => i.kind === "duplicate-id" && i.specId === "dup"));
			assert.ok(validation.issues.some((i) => i.kind === "dangling-link" && i.targetId === "missing-dep"));
			assert.ok(validation.issues.some((i) => i.kind === "parent-cycle"));
		});
	});

	it("resolveSpecPath rejects ignored directories and traversal; ensurePaContextGitExcluded updates .git/info/exclude only", async () => {
		await withTempDir((dir) => {
			assert.throws(() => resolveSpecPath(dir, "../outside.md"), /escapes/);
			assert.throws(() => resolveSpecPath(dir, "node_modules/a.md"), /ignored/);
			assert.throws(() => resolveSpecPath(dir, ".claude/plan.md"), /ignored/);
			assert.throws(() => resolveSpecPath(dir, ".pa/direct.md"), /\.pa\/context\//);
			assert.equal(resolveSpecPath(dir, ".pa/context/TASK-1.md").relPath, ".pa/context/TASK-1.md");

			// Non-git dir is a safe no-op.
			assert.equal(ensurePaContextGitExcluded(dir), false);

			// Git dir gets `.pa/context/` added idempotently without creating `.gitignore`.
			mkdirSync(join(dir, ".git/info"), { recursive: true });
			assert.equal(ensurePaContextGitExcluded(dir), true);
			assert.equal(ensurePaContextGitExcluded(dir), false);
			const excludeContent = readFileSync(join(dir, ".git/info/exclude"), "utf8");
			assert.ok(excludeContent.includes(".pa/context/"));
		});
	});
});

describe("pi-extensions/spec-graph tools and extension hook", () => {
	it("registers all 8 spec_* tools, mutates sections in place without returning systemPrompt, and adapts rule to active tools", async () => {
		await withTempDir(async (dir) => {
			mkdirSync(join(dir, ".git/info"), { recursive: true });
			const registered = new Map<
				string,
				(
					callId: string,
					args: Record<string, unknown>,
					signal?: AbortSignal,
					onUpdate?: unknown,
					ctx?: { cwd?: string },
				) => Promise<SpecToolResult>
			>();
			let activeTools: string[] = [...SPEC_ALL_TOOLS];
			let beforeStartHandler:
				| ((event: { systemPromptOptions?: { sections?: Record<string, string> } }) => unknown)
				| null = null;

			const mockPi: SpecExtensionApi = {
				getActiveTools: () => activeTools,
				on(event, handler) {
					if (event === "before_agent_start") beforeStartHandler = handler;
				},
				registerTool(tool) {
					registered.set(tool.name, tool.execute);
				},
			};

			specGraphExtension(mockPi);
			assert.deepEqual([...registered.keys()].sort(), [...SPEC_ALL_TOOLS].sort());
			assert.ok(beforeStartHandler);

			// 1. Full write access -> SPEC_RULE_FULL, return value strictly undefined.
			const sectionsFull: Record<string, string> = {};
			const retFull = (beforeStartHandler as (e: unknown) => unknown)({
				systemPromptOptions: { sections: sectionsFull },
			});
			assert.equal(retFull, undefined);
			assert.equal(sectionsFull[SPEC_SECTION], SPEC_RULE_FULL);

			// 2. Read-only tools -> SPEC_RULE_READONLY.
			activeTools = [...SPEC_READ_TOOLS];
			const sectionsRo: Record<string, string> = {};
			(beforeStartHandler as (e: unknown) => unknown)({
				systemPromptOptions: { sections: sectionsRo },
			});
			assert.equal(sectionsRo[SPEC_SECTION], SPEC_RULE_READONLY);

			// 3. No spec tools active -> nothing injected.
			activeTools = ["read", "grep"];
			assert.equal(resolveSpecPromptRule(activeTools), null);

			// 4. Exercise spec_create -> spec_get -> spec_update -> spec_validate -> spec_delete.
			const createRes = await registered.get("spec_create")!(
				"c1",
				{
					path: ".pa/context/TASK-alpha.md",
					id: "task-alpha",
					type: "task-spec",
					title: "Alpha Task",
					body: "## Plan\n\nShip S1 cleanly.",
				},
				undefined,
				undefined,
				{ cwd: dir },
			);
			assert.equal((createRes.details as { gitExcluded: boolean }).gitExcluded, true);
			assert.ok(readFileSync(join(dir, ".git/info/exclude"), "utf8").includes(".pa/context/"));

			const getRes = await registered.get("spec_get")!("c2", { id: "task-alpha" }, undefined, undefined, {
				cwd: dir,
			});
			assert.equal((getRes.details as { status: string }).status, "draft");

			await registered.get("spec_update")!(
				"c3",
				{ id: "task-alpha", status: "done", tags: ["s1"] },
				undefined,
				undefined,
				{ cwd: dir },
			);
			const updatedRaw = readFileSync(join(dir, ".pa/context/TASK-alpha.md"), "utf8");
			assert.ok(updatedRaw.includes("status: done"));
			assert.ok(updatedRaw.includes("## Plan\n\nShip S1 cleanly."));

			const valRes = await registered.get("spec_validate")!("c4", {}, undefined, undefined, { cwd: dir });
			assert.equal((valRes.details as { ok: boolean }).ok, true);

			await registered.get("spec_delete")!("c5", { id: "task-alpha" }, undefined, undefined, { cwd: dir });
			const graphAfterDelete = await registered.get("spec_graph")!("c6", {}, undefined, undefined, { cwd: dir });
			assert.equal((graphAfterDelete.details as { nodes: unknown[] }).nodes.length, 0);
		});
	});
});

describe("PA host layered spec-graph assembly (P-1008 S1)", () => {
	it("assembles 8 spec tools for writable main, 5 read-only spec tools for read-only main and subagent, and 0 when unbound", () => {
		const extPath = "/repo/pi-extensions/spec-graph/index.ts";
		const skillDir = "/repo/pi-extensions/spec-graph/skills";

		// 1. Writable main with code workspace -> all 8 spec_* tools + extension + skill
		const mainWritable = buildUnifiedPiSpawnConfig({
			role: "main",
			tools: ["read", "edit"],
			sessionFile: "/tmp/s1.jsonl",
			specGraphExtensionPath: extPath,
			specGraphSkillDir: skillDir,
			canWriteSpecs: true,
			instanceName: "main",
		});
		const mainToolsIdx = mainWritable.args.indexOf("--tools");
		const mainTools = mainWritable.args[mainToolsIdx + 1]!.split(",");
		for (const tool of SPEC_ALL_TOOLS) {
			assert.ok(mainTools.includes(tool), `expected writable main to include ${tool}`);
		}
		assert.ok(mainWritable.extraExtensions.includes(extPath));
		assert.ok(mainWritable.args.includes(skillDir));

		// 2. Read-only main (`canWriteSpecs: false`) -> only 5 read-only spec_* tools
		const mainReadOnly = buildUnifiedPiSpawnConfig({
			role: "main",
			tools: ["read"],
			sessionFile: "/tmp/s2.jsonl",
			specGraphExtensionPath: extPath,
			specGraphSkillDir: skillDir,
			canWriteSpecs: false,
			instanceName: "main",
		});
		const roTools = mainReadOnly.args[mainReadOnly.args.indexOf("--tools") + 1]!.split(",");
		for (const tool of SPEC_READ_TOOLS) assert.ok(roTools.includes(tool));
		for (const tool of SPEC_WRITE_TOOLS) assert.equal(roTools.includes(tool), false);

		// 3. Subagent (`role: "subagent"`) -> only 5 read-only spec_* tools even if canWriteSpecs omitted
		const subagent = buildUnifiedPiSpawnConfig({
			role: "subagent",
			tools: ["read", "grep", "edit"],
			sessionFile: "/tmp/s3.jsonl",
			specGraphExtensionPath: extPath,
			specGraphSkillDir: skillDir,
			instanceName: "worker-1",
		});
		const subTools = subagent.args[subagent.args.indexOf("--tools") + 1]!.split(",");
		for (const tool of SPEC_READ_TOOLS) assert.ok(subTools.includes(tool));
		for (const tool of SPEC_WRITE_TOOLS) assert.equal(subTools.includes(tool), false);

		// 4. Unbound workspace (no specGraphExtensionPath) -> 0 spec_* tools, no extension
		const unbound = buildUnifiedPiSpawnConfig({
			role: "main",
			tools: ["read"],
			sessionFile: "/tmp/s4.jsonl",
			instanceName: "main",
		});
		const unboundTools = unbound.args[unbound.args.indexOf("--tools") + 1]!.split(",");
		for (const tool of SPEC_ALL_TOOLS) assert.equal(unboundTools.includes(tool), false);
		assert.equal(unbound.extraExtensions.length, 0);
	});

	it("createPiRpcUnifiedExecutor skips spec-graph when hasCodeWorkspace is false and mounts it when true", async () => {
		await withTempDir(async (dir) => {
			const capturedArgs: string[][] = [];
			const mockWorkerFactory = (opts: { args?: string[] }): UnifiedRpcWorkerLike => {
				capturedArgs.push(opts.args ?? []);
				return {
					async start() {},
					async stop() {},
					async abort() {},
					async getState() {
						return {};
					},
					onEvent() {
						return () => {};
					},
					async runPromptAndWait() {
						return {
							disposition: "started" as const,
							assistantText: "ok",
							assistantMessages: [],
							toolExecutions: [],
							notices: [],
							dialogs: [],
							aborted: false,
							events: [],
						};
					},
				};
			};

			const makeRequest = (role: "main" | "subagent") => ({
				run: {
					id: "r1",
					chatId: "c1",
					projectId: "p1",
					parentRunId: null,
					instanceName: role === "main" ? "main" : "scout-1",
					profileId: null,
					tools: ["read"],
					initiatorUserId: "u1",
					triggerPostNo: null,
					status: "running" as const,
					requestedModel: null,
					actualModel: null,
					piSessionFile: join(dir, `${role}.jsonl`),
					errorMessage: null,
					startedAt: new Date().toISOString(),
					endedAt: null,
					createdAt: new Date().toISOString(),
					outputText: "",
				},
				role,
				instanceName: role === "main" ? "main" : "scout-1",
				tools: ["read"],
				systemPrompt: "",
				prompt: "hi",
				signal: new AbortController().signal,
				emitTextDelta() {},
				subagentTools: {
					defineSubagent: () => ({ profile: { id: "p1", name: "custom", tools: ["read"] } }),
					invokeSubagent: () => ({ runId: "r1", instanceName: "scout-1", status: "running" as const }),
					reportArtifacts: () => ({ artifacts: [] }),
				},
				markWaitingHuman() {},
			});

			const noWsExec = createPiRpcUnifiedExecutor({
				cwd: dir,
				hasCodeWorkspace: false,
				workerFactory: mockWorkerFactory,
			});
			await noWsExec(makeRequest("main"));
			assert.equal(
				capturedArgs[0]!.some((a) => a.includes("spec-graph")),
				false,
			);

			const withWsExec = createPiRpcUnifiedExecutor({
				cwd: dir,
				hasCodeWorkspace: true,
				workerFactory: mockWorkerFactory,
			});
			await withWsExec(makeRequest("main"));
			assert.equal(
				capturedArgs[1]!.some((a) => a.includes("spec-graph")),
				true,
			);
			const toolsArg = capturedArgs[1]![capturedArgs[1]!.indexOf("--tools") + 1]!;
			assert.ok(toolsArg.includes("spec_create"));
		});
	});
});
