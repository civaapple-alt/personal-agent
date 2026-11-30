import type { Clarification, DecisionSource } from "@pa/contracts/human-decision";
import type {
	AgentMessage,
	ImageContent,
	PromptDisposition,
	RpcCommand,
	RpcExtensionUIDialogRequest,
	RpcExtensionUINoticeRequest,
	RpcExtensionUIRequest,
	RpcExtensionUIResponsePayload,
	RpcSessionEvent,
} from "./types.ts";

export type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
export type RpcCommandBody = DistributiveOmit<RpcCommand, "id">;

export type ExtensionUiDialogHandler = (
	request: RpcExtensionUIDialogRequest,
) => Promise<RpcExtensionUIResponsePayload> | RpcExtensionUIResponsePayload;

export type ExtensionUiNoticeListener = (notice: RpcExtensionUINoticeRequest) => void;
export type SessionEventListener = (event: RpcSessionEvent) => void;

export interface PiRpcWorkerOptions {
	/** CLI binary name or path (defaults to `"pi"`). */
	executable?: string;
	/** Arguments prepended before `--mode rpc` (useful for script runners or tests). */
	leadingArgs?: string[];
	/** Working directory for the worker (defaults to `process.cwd()`). */
	cwd?: string;
	/** Extra environment variables merged over `process.env`. */
	env?: Record<string, string | undefined>;
	/** Provider passed via `--provider` (e.g. `"kimi-coding"`). */
	provider?: string;
	/** Model ID passed via `--model` (e.g. `"kimi-for-coding"`). */
	model?: string;
	/** Disable persisted session files (`--no-session`). */
	noSession?: boolean;
	/** Explicit session storage directory (`--session-dir`). */
	sessionDir?: string;
	/** Exact Pi session file to reopen. Never use --continue across matters. */
	sessionFile?: string;
	/** Additional CLI flags appended after standard RPC options. */
	args?: string[];
	/** Timeout for individual RPC command responses in milliseconds (default: 30000). */
	commandTimeoutMs?: number;
	/** Default graceful shutdown wait before SIGTERM/SIGKILL in milliseconds (default: 2000). */
	shutdownGraceMs?: number;
	/** Optional interactive handler for blocking Extension UI dialogs. */
	onDialog?: ExtensionUiDialogHandler;
}

export interface ToolExecutionRecord {
	toolCallId: string;
	toolName: string;
	args: unknown;
	result?: unknown;
	isError: boolean;
	durationMs?: number;
}

export interface DialogInteractionRecord {
	request: RpcExtensionUIDialogRequest;
	response: RpcExtensionUIResponsePayload;
}

export interface PromptRunResult {
	clarification?: Clarification & { source?: DecisionSource };
	disposition: PromptDisposition;
	aborted: boolean;
	assistantText: string;
	assistantMessages: AgentMessage[];
	toolExecutions: ToolExecutionRecord[];
	notices: RpcExtensionUINoticeRequest[];
	dialogs: DialogInteractionRecord[];
	events: RpcSessionEvent[];
}

export interface RunPromptOptions {
	signal?: AbortSignal;
	images?: ImageContent[];
	streamingBehavior?: "steer" | "followUp";
	/**
	 * Hard overall timeout for `agent_settled` in milliseconds.
	 * Use `0` to disable the wall-clock cutoff (default: `PA_PROMPT_TIMEOUT_MS` or `0`).
	 */
	timeoutMs?: number;
	/**
	 * Inactivity timeout with no RPC events or notices in milliseconds.
	 * Use `0` to disable (default: `PA_IDLE_TIMEOUT_MS` or `900000` = 15 min, capped by positive `timeoutMs`).
	 */
	idleTimeoutMs?: number;
	/**
	 * Grace window in milliseconds after `signal` aborts, giving the caller-driven
	 * `abort()` a chance to make Pi flush the in-flight assistant message and emit
	 * `agent_settled`. The wait then resolves with the partial result instead of
	 * rejecting (default: `2000`).
	 */
	abortGraceMs?: number;
	/** Optional per-run streaming delta callback. */
	onTextDelta?: (delta: string) => void;
	/** Called when Pi starts a distinct assistant message within the same prompt run. */
	onTextSegmentStart?: () => void;
}

const DIALOG_METHODS = new Set<RpcExtensionUIDialogRequest["method"]>(["select", "confirm", "input", "editor"]);

export function isDialogRequest(request: RpcExtensionUIRequest): request is RpcExtensionUIDialogRequest {
	return DIALOG_METHODS.has(request.method as RpcExtensionUIDialogRequest["method"]);
}

export function extractMessageText(message: AgentMessage): string {
	if (typeof message.content === "string") {
		return message.content;
	}
	if (!Array.isArray(message.content)) {
		return "";
	}
	return message.content
		.filter((block) => block.type === "text" && typeof block.text === "string")
		.map((block) => block.text ?? "")
		.join("");
}

/** Returns every non-empty assistant text in Pi message order, without merging adjacent messages. */
export function extractAssistantTextSegments(messages: readonly AgentMessage[]): string[] {
	return messages.map((message) => extractMessageText(message)).filter((text) => text.trim().length > 0);
}

export function parseNonNegativeMs(raw: string | undefined, fallback: number): number {
	if (raw === undefined || raw.trim() === "") return fallback;
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}
