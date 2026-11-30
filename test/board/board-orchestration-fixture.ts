import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	type loadRoleTemplatesFromDir,
	type PersonalAgentStore,
	type PiRpcWorkerOptions,
	type RpcWorkerLike,
	TeamOrchestrator,
} from "../../packages/server/src/index.ts";

interface RecordedWorkerLaunch {
	agentId: string;
	boardRole: string;
	memberId: string;
	prompt: string;
	turnContext: string;
	requiredTools: string[];
	provider?: string;
	model?: string;
	sessionFile?: string;
	args: string[];
}

async function postBridge(
	env: Record<string, string | undefined>,
	path: "/ready" | "/tool",
	payload: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
	const url = env.PA_TEAM_BRIDGE_URL;
	const token = env.PA_TEAM_BRIDGE_TOKEN;
	assert.ok(url && token, "Missing bridge env in worker");
	const res = await fetch(`${url}${path}`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Authorization: `Bearer ${token}`,
		},
		body: JSON.stringify(payload),
	});
	const json = (await res.json()) as Record<string, unknown>;
	return { status: res.status, json };
}

export function createBoardTestOrchestrator(input: {
	store: PersonalAgentStore;
	templates: Awaited<ReturnType<typeof loadRoleTemplatesFromDir>>;
	sessionDir?: string;
	noSession?: boolean;
	onWorkerTurn: (ctx: {
		opts: PiRpcWorkerOptions;
		agentId: string;
		boardRole: string;
		turnIndex: number;
		prompt: string;
		callTool: (
			tool: string,
			args: Record<string, unknown>,
		) => Promise<{ status: number; json: Record<string, unknown> }>;
		emitEvent: (ev: { type: string; [key: string]: unknown }) => void;
	}) => Promise<{ assistantText?: string } | undefined>;
}) {
	const launches: RecordedWorkerLaunch[] = [];
	const turnCounts = new Map<string, number>();

	const orchestrator = new TeamOrchestrator({
		store: input.store,
		templates: input.templates,
		sessionDir: input.sessionDir,
		noSession: input.noSession ?? true,
		readPiModels: async () => ({
			models: [
				{
					provider: "anthropic",
					model: "claude-sonnet-4",
					name: "Claude Sonnet 4",
					reasoning: true,
					thinkingLevels: ["low", "medium", "high"],
				},
				{
					provider: "openai",
					model: "gpt-5.2",
					name: "GPT-5.2",
					reasoning: true,
					thinkingLevels: ["low", "medium", "high"],
				},
			],
			defaultModel: { provider: "anthropic", model: "claude-sonnet-4", thinkingLevel: "medium" },
			sources: [],
		}),
		workerFactory: (opts): RpcWorkerLike => {
			const agentId = opts.env?.PA_BOARD_AGENT_ID || "unknown";
			const boardRole = opts.env?.PA_BOARD_ROLE || "";
			const memberId = opts.env?.PA_MEMBER_ID || "";
			const requiredTools = opts.env?.PA_REQUIRED_TOOLS ? (JSON.parse(opts.env.PA_REQUIRED_TOOLS) as string[]) : [];
			const eventListeners = new Set<(event: { type: string; [key: string]: unknown }) => void>();
			const noticeListeners = new Set<(notice: { method: string; [key: string]: unknown }) => void>();
			const sessionId = `sess_${agentId}`;
			const sessionFile =
				opts.sessionFile ??
				(input.sessionDir ? join(input.sessionDir, `${agentId.replace(/[^a-z0-9_-]/gi, "_")}.jsonl`) : undefined);

			return {
				async start() {
					if (sessionFile) {
						writeFileSync(
							sessionFile,
							`${JSON.stringify({ type: "session", id: sessionId, cwd: opts.cwd })}\n`,
							"utf8",
						);
					}
					await postBridge(opts.env ?? {}, "/ready", requiredTools);
				},
				async stop() {},
				async abort() {},
				async getState() {
					return {
						sessionId,
						...(sessionFile ? { sessionFile } : {}),
						...(opts.provider && opts.model
							? { model: { provider: opts.provider, id: opts.model, name: opts.model } }
							: {}),
					};
				},
				onEvent(listener) {
					eventListeners.add(listener);
					return () => eventListeners.delete(listener);
				},
				onNotice(listener) {
					noticeListeners.add(listener);
					return () => noticeListeners.delete(listener);
				},
				setDialogHandler() {},
				async runPromptAndWait(prompt) {
					const turnIndex = (turnCounts.get(agentId) ?? 0) + 1;
					turnCounts.set(agentId, turnIndex);
					launches.push({
						agentId,
						boardRole,
						memberId,
						prompt,
						turnContext: opts.env?.PA_TURN_CONTEXT ?? "",
						requiredTools,
						provider: opts.provider,
						model: opts.model,
						sessionFile: opts.sessionFile,
						args: opts.args ?? [],
					});
					const emitEvent = (ev: { type: string; [key: string]: unknown }) => {
						for (const listener of eventListeners) listener(ev);
					};
					let callCounter = 0;
					const callTool = async (tool: string, args: Record<string, unknown>) => {
						callCounter += 1;
						const callId = `${agentId}_t${turnIndex}_c${callCounter}`;
						emitEvent({ type: "tool_execution_start", toolCallId: callId, toolName: tool, args });
						const res = await postBridge(opts.env ?? {}, "/tool", { tool, callId, args });
						emitEvent({
							type: "tool_execution_end",
							toolCallId: callId,
							toolName: tool,
							isError: res.status >= 400,
						});
						return res;
					};
					const outcome = await input.onWorkerTurn({
						opts,
						agentId,
						boardRole,
						turnIndex,
						prompt,
						callTool,
						emitEvent,
					});
					return {
						disposition: "started",
						aborted: false,
						assistantText: outcome?.assistantText ?? `${agentId} turn ${turnIndex} done`,
						assistantMessages: [],
						toolExecutions: [],
						notices: [],
						dialogs: [],
						events: [],
					};
				},
			};
		},
	});

	return { orchestrator, launches, turnCounts };
}
