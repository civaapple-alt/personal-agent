/** Projects stored `capability_ready` events (worker `runtime_ready` notices) into actual model runs. */
import type { BoardRole } from "@pa/contracts/board";
import type { MatterModelRunDto, ModelRunOwnerKind } from "@pa/contracts/model-runs";
import type { MatterEventRecord } from "../../storage/repos/board-types.ts";

const BOARD_ROLES = new Set<BoardRole>(["coordinator", "builder", "verifier"]);

function readString(payload: Record<string, unknown>, key: string): string | null {
	const value = payload[key];
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Production notices keep the turn id in `payload.metadata`; the payload top level is checked first. */
function readTurnId(payload: Record<string, unknown>): string | null {
	const direct = readString(payload, "sourceUserMessageId");
	if (direct) return direct;
	const metadata = payload.metadata;
	return metadata && typeof metadata === "object" && !Array.isArray(metadata)
		? readString(metadata as Record<string, unknown>, "sourceUserMessageId")
		: null;
}

function readBoardRole(payload: Record<string, unknown>): BoardRole | null {
	const value = payload.boardRole;
	return typeof value === "string" && BOARD_ROLES.has(value as BoardRole) ? (value as BoardRole) : null;
}

/**
 * `matter_events.payload` is stored JSON, so every field is checked here: this is the trust boundary for
 * worker startup records. Records without a usable `model.provider` / `model.model` are dropped instead of
 * being guessed from current settings.
 */
export function projectModelRun(event: MatterEventRecord): MatterModelRunDto | null {
	if (event.eventType !== "capability_ready") return null;
	const payload = event.payload ?? {};
	if (readString(payload, "method") !== "runtime_ready") return null;
	const model = payload.model;
	if (!model || typeof model !== "object" || Array.isArray(model)) return null;
	const modelRecord = model as Record<string, unknown>;
	const provider = readString(modelRecord, "provider");
	const modelId = readString(modelRecord, "model");
	if (!provider || !modelId) return null;

	// A Board worker is identified by the agent it was spawned for; the notice sender is only the source
	// member, so keying Board runs by sender would merge several agents of one role.
	const boardAgentId = readString(payload, "boardAgentId");
	const boardRole = readBoardRole(payload);
	const ownerKind: ModelRunOwnerKind = boardAgentId ? "board" : "member";
	const ownerId = boardAgentId ?? (event.agentId ?? "").trim();
	if (!ownerId) return null;

	return {
		ownerId,
		ownerKind,
		boardRole,
		provider,
		model: modelId,
		thinkingLevel: readString(modelRecord, "thinkingLevel"),
		sourceUserMessageId: readTurnId(payload),
		runId: event.runId || null,
		sessionMode: readString(payload, "sessionMode"),
		resumed: payload.resumed === true,
		createdAt: event.createdAt,
	};
}

/**
 * Keeps at most `perOwnerLimit` runs for each owner, newest first. `events` are expected newest-first
 * (the events API pages descending), so the first occurrence of an owner is its latest run.
 */
export function projectModelRuns(
	events: readonly MatterEventRecord[],
	options: { perOwnerLimit?: number } = {},
): { runs: MatterModelRunDto[]; scanned: number } {
	const perOwnerLimit = Math.max(1, Math.trunc(options.perOwnerLimit ?? 10));
	const perOwner = new Map<string, MatterModelRunDto[]>();
	const runs: MatterModelRunDto[] = [];
	for (const event of events) {
		const run = projectModelRun(event);
		if (!run) continue;
		const key = `${run.ownerKind}:${run.ownerId}`;
		const existing = perOwner.get(key);
		if (existing) {
			if (existing.length >= perOwnerLimit) continue;
			existing.push(run);
		} else {
			perOwner.set(key, [run]);
		}
		runs.push(run);
	}
	return { runs, scanned: events.length };
}
