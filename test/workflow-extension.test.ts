import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import workflowPiExtension, {
	WORKFLOW_RULE,
	WORKFLOW_SECTION,
	type WorkflowPiExtensionApi,
} from "../pa-extensions/workflow/pi/index.ts";
import {
	buildUnifiedPiSpawnConfig,
	createPiRpcUnifiedExecutor,
	type UnifiedRpcWorkerLike,
} from "../packages/server/src/orchestrator/unified/index.ts";

const WORKFLOW_SKILLS_DIR = resolve("pa-extensions/workflow/skills");

const EXPECTED_SKILLS = [
	"pa-asking-clarifications",
	"pa-brainstorming",
	"pa-capturing-skills",
	"pa-choosing-a-workflow",
	"pa-external-repo-evidence",
	"pa-importing-a-codebase",
	"pa-setting-up-a-project",
	"pa-space-deliverables",
	"pa-starting-a-new-project",
	"pa-team-collaboration",
	"pa-writing-specs",
] as const;

describe("pa-extensions/workflow named section hook (P-1008 S2)", () => {
	it("mutates systemPromptOptions.sections['pa-workflow'] in place, returns undefined, and keeps 3-line byte-stable rule", () => {
		const prevRole = process.env.PA_UNIFIED_ROLE;
		delete process.env.PA_UNIFIED_ROLE;
		try {
			let handler: ((event: { systemPromptOptions?: { sections?: Record<string, string> } }) => unknown) | null =
				null;
			const mockPi: WorkflowPiExtensionApi = {
				on(event, fn) {
					if (event === "before_agent_start") handler = fn;
				},
			};

			workflowPiExtension(mockPi);
			assert.ok(handler, "expected before_agent_start handler to be registered for main");

			const sections: Record<string, string> = {};
			const result = (handler as (e: unknown) => unknown)({ systemPromptOptions: { sections } });
			assert.equal(result, undefined, "handler must never return systemPrompt (Prompt Cache invariant)");
			assert.equal(sections[WORKFLOW_SECTION], WORKFLOW_RULE);

			const lines = WORKFLOW_RULE.split("\n");
			assert.equal(lines.length, 3, "WORKFLOW_RULE must stay a concise 3-line routing rule");
			assert.ok(lines[0]!.includes("pa-choosing-a-workflow"));
			assert.ok(lines[2]!.includes("SKILL.md"));
		} finally {
			if (prevRole === undefined) delete process.env.PA_UNIFIED_ROLE;
			else process.env.PA_UNIFIED_ROLE = prevRole;
		}
	});

	it("skips hook registration when PA_UNIFIED_ROLE is subagent", () => {
		const prevRole = process.env.PA_UNIFIED_ROLE;
		process.env.PA_UNIFIED_ROLE = "subagent";
		try {
			let registered = false;
			const mockPi: WorkflowPiExtensionApi = {
				on() {
					registered = true;
				},
			};
			workflowPiExtension(mockPi);
			assert.equal(registered, false, "subagent must never register workflow routing hook");
		} finally {
			if (prevRole === undefined) delete process.env.PA_UNIFIED_ROLE;
			else process.env.PA_UNIFIED_ROLE = prevRole;
		}
	});

	it("host spawn config and executor mount workflow extension strictly for main, never for subagent", async () => {
		const wfPath = resolve("pa-extensions/workflow/pi/index.ts");

		const mainCfg = buildUnifiedPiSpawnConfig({
			role: "main",
			tools: ["read"],
			sessionFile: "/tmp/main.jsonl",
			workflowExtensionPath: wfPath,
			instanceName: "main",
		});
		assert.ok(mainCfg.extraExtensions.includes(wfPath));
		assert.ok(mainCfg.args.includes(wfPath));

		const subCfg = buildUnifiedPiSpawnConfig({
			role: "subagent",
			tools: ["read"],
			sessionFile: "/tmp/sub.jsonl",
			workflowExtensionPath: wfPath,
			instanceName: "worker-1",
		});
		assert.equal(subCfg.extraExtensions.includes(wfPath), false);
		assert.equal(subCfg.args.includes(wfPath), false);

		const tmpDir = mkdtempSync(join(tmpdir(), "pa-workflow-exec-test-"));
		try {
			const capturedByRole = new Map<string, string[]>();
			const executor = createPiRpcUnifiedExecutor({
				cwd: tmpDir,
				workerFactory: (opts): UnifiedRpcWorkerLike => {
					capturedByRole.set(opts.env?.PA_UNIFIED_ROLE ?? "unknown", opts.args ?? []);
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
				},
			});

			for (const role of ["main", "subagent"] as const) {
				await executor({
					run: {
						id: `r-${role}`,
						chatId: "c1",
						projectId: "p1",
						parentRunId: null,
						instanceName: role === "main" ? "main" : "scout-1",
						profileId: null,
						tools: ["read"],
						initiatorUserId: "u1",
						triggerPostNo: null,
						status: "running",
						requestedModel: null,
						actualModel: null,
						piSessionFile: join(tmpDir, `${role}.jsonl`),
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
						invokeSubagent: () => ({ runId: "r1", instanceName: "scout-1", status: "running" }),
						reportArtifacts: () => ({ artifacts: [] }),
					},
					markWaitingHuman() {},
				});
			}

			assert.equal(
				(capturedByRole.get("main") ?? []).some((a) => a.includes("pa-extensions/workflow/pi/index.ts")),
				true,
			);
			assert.equal(
				(capturedByRole.get("subagent") ?? []).some((a) => a.includes("pa-extensions/workflow/pi/index.ts")),
				false,
			);
		} finally {
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});

describe("PA workflow three-role Skill family quality gates (P-1008 S2)", () => {
	it("contains all 11 expected skills + 2 brainstorming sibling docs, each under 150 lines with trigger-only descriptions", () => {
		const actualDirs = readdirSync(WORKFLOW_SKILLS_DIR, { withFileTypes: true })
			.filter((d) => d.isDirectory())
			.map((d) => d.name)
			.sort();
		assert.deepEqual(actualDirs, [...EXPECTED_SKILLS]);

		for (const name of EXPECTED_SKILLS) {
			const skillDir = join(WORKFLOW_SKILLS_DIR, name);
			const mdFiles = readdirSync(skillDir).filter((f) => f.endsWith(".md"));
			assert.ok(mdFiles.includes("SKILL.md"), `missing SKILL.md in ${name}`);

			for (const md of mdFiles) {
				const text = readFileSync(join(skillDir, md), "utf8");
				const lineCount = text.replace(/\n$/, "").split("\n").length;
				assert.ok(lineCount < 150, `${name}/${md} exceeds 150-line budget (${lineCount} lines)`);
				assert.equal(
					text.includes("delegate_to_member"),
					false,
					`${name}/${md} must not reference legacy 0.9.x tool`,
				);
			}

			const skillText = readFileSync(join(skillDir, "SKILL.md"), "utf8");
			const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillText);
			assert.ok(fmMatch, `${name}/SKILL.md missing frontmatter`);
			assert.ok(
				new RegExp(`^name:\\s*${name}$`, "m").test(fmMatch[1]!),
				`${name}/SKILL.md name must match directory`,
			);
			assert.ok(
				/^description:\s*"?Use\s/m.test(fmMatch[1]!),
				`${name}/SKILL.md description must start with trigger condition ("Use ...")`,
			);
		}

		// Verify brainstorming sibling docs exist.
		const bsFiles = readdirSync(join(WORKFLOW_SKILLS_DIR, "pa-brainstorming"));
		assert.ok(bsFiles.includes("fixing-a-bug.md"));
		assert.ok(bsFiles.includes("amending-specs.md"));
	});
});
