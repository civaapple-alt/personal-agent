/**
 * Portable Pi extension for P-1010 pure-async subagent delegation (`define_subagent`, `invoke_subagent`, `report_artifacts`).
 * Preserves the startup `--tools` allowlist and prompt-cache stability, and reports runtime evidence once on `session_start`.
 */

import { createTeamBridgeClient } from "../shared/team-bridge-client.ts";

interface ToolDefinition {
	name: string;
	label: string;
	description: string;
	promptSnippet?: string;
	promptGuidelines?: string[];
	parameters: Record<string, unknown>;
	execute: (
		callId: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
	) => Promise<{ content: Array<{ type: "text"; text: string }>; details?: unknown }>;
}

interface ExtensionContext {
	model?: { provider?: string; id?: string; model?: string } | null;
}

export interface UnifiedDelegationExtensionApi {
	registerTool(definition: ToolDefinition): void;
	on(event: string, handler: (event: unknown, ctx?: ExtensionContext) => Promise<void> | void): void;
	getActiveTools?(): string[];
	getThinkingLevel?(): string;
}

function readActualModel(
	pi: UnifiedDelegationExtensionApi,
	ctx?: ExtensionContext,
): { provider: string; model: string; thinkingLevel?: string } | null {
	const model = ctx?.model;
	if (!model || !model.provider) return null;
	const modelId = model.id ?? model.model;
	if (!modelId) return null;
	const thinkingLevel = pi.getThinkingLevel?.();
	return thinkingLevel
		? { provider: model.provider, model: modelId, thinkingLevel }
		: { provider: model.provider, model: modelId };
}

export default function unifiedBoardExtension(
	pi: UnifiedDelegationExtensionApi,
	envOverride?: Record<string, string | undefined>,
): void {
	const env = envOverride ?? process.env;
	const bridgeUrl = env.PA_TEAM_BRIDGE_URL?.trim();
	const bridgeToken = env.PA_TEAM_BRIDGE_TOKEN?.trim();
	const role = (env.PA_UNIFIED_ROLE ?? "subagent").trim().toLowerCase();

	if (!bridgeUrl || !bridgeToken) {
		return;
	}

	const post = createTeamBridgeClient({
		PA_TEAM_BRIDGE_URL: bridgeUrl,
		PA_TEAM_BRIDGE_TOKEN: bridgeToken,
	});

	pi.on("session_start", async (_event, ctx) => {
		try {
			const activeTools = typeof pi.getActiveTools === "function" ? pi.getActiveTools() : [];
			const actualModel = readActualModel(pi, ctx);
			await post("/ready", { activeTools, actualModel });
		} catch {
			// Best-effort runtime telemetry; never fail session startup.
		}
	});

	if (role === "main") {
		pi.registerTool({
			name: "define_subagent",
			label: "定义子代理",
			description:
				"Define or update a custom subagent AgentProfile for this project/session with an explicit Pi --tools whitelist and optional model pin. Builtin profiles (scout, planner, worker, reviewer) are ready without calling this tool.",
			promptSnippet: "Define a custom subagent profile with explicit tools whitelist",
			parameters: {
				type: "object",
				properties: {
					name: {
						type: "string",
						description: "Unique lowercase profile name (cannot override builtin profiles)",
					},
					description: { type: "string", description: "Short role description" },
					tools: {
						type: "array",
						items: { type: "string" },
						minItems: 1,
						description: "Explicit Pi tool whitelist (e.g. ['read','grep','find','ls'])",
					},
					systemPrompt: { type: "string", description: "Optional role instructions" },
					model: {
						type: "object",
						properties: {
							provider: { type: "string" },
							model: { type: "string" },
							thinkingLevel: { type: "string" },
						},
						required: ["provider", "model"],
						additionalProperties: false,
					},
				},
				required: ["name", "tools"],
				additionalProperties: false,
			},
			async execute(_callId, args, signal) {
				const result = await post("/subagents/define", args, signal);
				return {
					content: [{ type: "text", text: JSON.stringify(result) }],
					details: result,
				};
			},
		});

		pi.registerTool({
			name: "invoke_subagent",
			label: "异步派发子代理",
			description:
				"Asynchronously dispatch a task to a named subagent instance (creates or reuses its own Pi session). Returns immediately with { runId, instanceName, status: 'running' | 'queued' } without blocking; settled results are aggregated back to Main automatically.",
			promptSnippet: "Dispatch a pure-async task to a named subagent instance",
			parameters: {
				type: "object",
				properties: {
					profile: {
						type: "string",
						description: "AgentProfile name (builtin: scout, planner, worker, reviewer, or custom defined)",
					},
					instanceName: {
						type: "string",
						description: "Unique instance name in this project (e.g. scout-1, worker-1, reviewer-1)",
					},
					title: { type: "string", description: "Short task title shown in task activity" },
					task: {
						type: "string",
						description: "Concrete task brief, file/spec paths, scope, and acceptance criteria",
					},
					model: {
						type: "object",
						properties: {
							provider: { type: "string" },
							model: { type: "string" },
							thinkingLevel: { type: "string" },
						},
						required: ["provider", "model"],
						additionalProperties: false,
					},
				},
				required: ["profile", "instanceName", "title", "task"],
				additionalProperties: false,
			},
			async execute(_callId, args, signal) {
				const result = await post("/subagents/invoke", args, signal);
				return {
					content: [{ type: "text", text: JSON.stringify(result) }],
					details: result,
				};
			},
		});
	} else {
		pi.registerTool({
			name: "report_artifacts",
			label: "汇报任务成果",
			description:
				"Self-report structured deliverables (Space doc paths/IDs, workspace file paths, URLs, or notes) produced during this TaskRun so Main and the user can inspect them directly.",
			promptSnippet: "Attach self-reported deliverables to the current TaskRun",
			parameters: {
				type: "object",
				properties: {
					artifacts: {
						type: "array",
						minItems: 1,
						items: {
							type: "object",
							properties: {
								kind: {
									type: "string",
									enum: ["space_doc", "workspace_file", "url", "review_evidence", "note"],
								},
								label: { type: "string" },
								path: { type: "string" },
								docId: { type: "string" },
								url: { type: "string" },
							},
							required: ["kind", "label"],
							additionalProperties: false,
						},
					},
				},
				required: ["artifacts"],
				additionalProperties: false,
			},
			async execute(_callId, args, signal) {
				const result = await post("/subagents/artifacts", args, signal);
				return {
					content: [{ type: "text", text: JSON.stringify(result) }],
					details: result,
				};
			},
		});
	}
}
