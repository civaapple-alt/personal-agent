/** Portable Pi extension for P-1004 Stage 2 unified board collaboration (2-tool surface: board_add + board_post). */

import { createTeamBridgeClient } from "../shared/team-bridge-client.ts";

interface ToolResult {
	content: { type: "text"; text: string }[];
	details: unknown;
}

export interface UnifiedBoardExtensionApi {
	on?(event: string, handler: (event?: unknown, ctx?: unknown) => Promise<void> | void): void;
	getActiveTools?(): string[];
	getThinkingLevel?(): string;
	registerTool(tool: {
		name: string;
		label: string;
		description: string;
		parameters: object;
		execute(callId: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult>;
	}): void;
}

function extractActualModel(
	pi: UnifiedBoardExtensionApi,
	ctx: unknown,
): {
	provider: string;
	model: string;
	thinkingLevel?: string;
} | null {
	if (!ctx || typeof ctx !== "object" || !("model" in ctx)) return null;
	const modelObj = (ctx as { model?: unknown }).model;
	if (!modelObj || typeof modelObj !== "object") return null;
	const rec = modelObj as Record<string, unknown>;
	const provider = typeof rec.provider === "string" ? rec.provider.trim() : "";
	const model = typeof rec.id === "string" ? rec.id.trim() : typeof rec.model === "string" ? rec.model.trim() : "";
	if (!provider || !model) return null;
	const thinkingLevel = typeof pi.getThinkingLevel === "function" ? pi.getThinkingLevel() : undefined;
	return thinkingLevel ? { provider, model, thinkingLevel } : { provider, model };
}

function formatTextResult(value: unknown): ToolResult {
	return {
		content: [{ type: "text", text: JSON.stringify(value) }],
		details: value,
	};
}

export default function unifiedBoardExtension(pi: UnifiedBoardExtensionApi): void {
	const bridgeUrl = process.env.PA_TEAM_BRIDGE_URL?.trim();
	const bridgeToken = process.env.PA_TEAM_BRIDGE_TOKEN?.trim();
	const role = (process.env.PA_UNIFIED_ROLE?.trim() || "main").toLowerCase();

	if (!bridgeUrl || !bridgeToken) return;

	const post = createTeamBridgeClient({
		PA_TEAM_BRIDGE_URL: bridgeUrl,
		PA_TEAM_BRIDGE_TOKEN: bridgeToken,
	});

	// Read-only observation of Pi's final active tool list and runtime_ready model; never calls setActiveTools or getAllTools.
	if (typeof pi.on === "function") {
		pi.on("session_start", async (_event, ctx) => {
			try {
				const activeTools = typeof pi.getActiveTools === "function" ? pi.getActiveTools() : [];
				const actualModel = extractActualModel(pi, ctx);
				await post("/ready", { activeTools, actualModel });
			} catch {
				// Best-effort readiness telemetry; never block session startup.
			}
		});
	}

	// Only Main Agent mounts board_add (prevents recursive subagent spawning).
	if (role === "main") {
		pi.registerTool({
			name: "board_add",
			label: "拉起协作者",
			description:
				"Spawn a named subagent from an AgentProfile onto the project board and automatically post the initial @<name> brief to wake it.",
			parameters: {
				type: "object",
				properties: {
					profile: { type: "string", description: "Static AgentProfile name, e.g. scout or planner" },
					name: { type: "string", description: "Unique board instance name for @mention, e.g. scout-api" },
					brief: { type: "string", description: "Clear task objective, relevant paths, and completion criteria" },
					model: {
						type: "object",
						properties: {
							provider: { type: "string" },
							model: { type: "string" },
							thinkingLevel: { type: "string" },
						},
						required: ["provider", "model"],
					},
				},
				required: ["profile", "name", "brief"],
			},
			async execute(_callId, args, signal) {
				const result = await post("/board/add", args, signal);
				return formatTextResult(result);
			},
		});
	}

	pi.registerTool({
		name: "board_post",
		label: "发送公告板消息",
		description:
			"Post a collaboration message to the project board and wake explicit target mentions (e.g. ['main'] or ['planner-1']). Never use @all.",
		parameters: {
			type: "object",
			properties: {
				mentions: {
					type: "array",
					minItems: 1,
					items: { type: "string" },
					description: "Explicit target member names (never @all)",
				},
				message: {
					type: "string",
					description: "Concise status, findings, handoff, or escalation message",
				},
			},
			required: ["mentions", "message"],
		},
		async execute(_callId, args, signal) {
			const result = await post("/board/post", args, signal);
			return formatTextResult(result);
		},
	});
}
