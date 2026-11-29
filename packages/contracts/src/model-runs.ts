import type { BoardRole } from "./board.ts";

/** Where a `runtime_ready` record came from: a Board-spawned agent or a named matter member. */
export type ModelRunOwnerKind = "board" | "member";

/**
 * One actual model application recorded by a worker startup (`runtime_ready` -> `matter_events`).
 * It is evidence of what Pi reported after applying the configuration, never a projection of the
 * current settings: switching models later must not rewrite history.
 */
export interface MatterModelRunDto {
	/** `boardAgentId` for Board agents, otherwise the member id that ran the worker. */
	ownerId: string;
	ownerKind: ModelRunOwnerKind;
	boardRole: BoardRole | null;
	provider: string;
	model: string;
	/** `null` when Pi did not report a thinking level; never invented. */
	thinkingLevel: string | null;
	/** Conversation turn this run belongs to, when the record carries one. */
	sourceUserMessageId: string | null;
	runId: string | null;
	sessionMode: string | null;
	resumed: boolean;
	createdAt: string;
}

/** Where the next execution's model selection comes from, mirroring the worker precedence order. */
export type ModelConfigSource = "board" | "matter" | "org" | "platform" | "pi";

/**
 * The configuration an owner would use on its next execution. It is resolved by the server from the same
 * precedence the worker applies, so the UI never re-derives org/platform rules.
 */
export interface MatterModelNextConfigDto {
	ownerId: string;
	ownerKind: ModelRunOwnerKind;
	source: ModelConfigSource;
	/** `null` when the selection is delegated to Pi and no default model is known yet. */
	provider: string | null;
	model: string | null;
	thinkingLevel: string | null;
	/** True when the level was not configured explicitly but comes from Pi's default for that exact model. */
	thinkingLevelInherited: boolean;
}

export interface MatterModelRunsPayload {
	matterId: string;
	/** Newest first, grouped per owner by the client projection helper. */
	runs: MatterModelRunDto[];
	/** True when the scan hit its cap, so older runs are not part of this payload. */
	truncated: boolean;
	/** How many `capability_ready` events were inspected to build this payload. */
	scanned: number;
	/** Next-execution configuration per owner, with its source; empty when nothing could be resolved. */
	next: MatterModelNextConfigDto[];
}
