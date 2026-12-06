/**
 * SQLite lightweight pub-sub event bus (`project_events` + `project_event_offsets`) for P-1010 S2.
 * Strict star topology: only Main <-> Subagent and background_command -> owner; subagent-to-subagent is rejected.
 * Internal scheduling pipe only — never exposed as a frontend board post feed.
 */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ProjectEventDto, ProjectEventType } from "@pa/contracts";
import { runInImmediateTransaction } from "../../storage/repos/helpers.ts";

/** SQL predicate on `project_events`: the event is past its consumer's offset (not yet consumed). */
const UNCONSUMED_EVENT_SQL = `seq > COALESCE((
	SELECT o.last_consumed_seq FROM project_event_offsets o
	WHERE o.project_id = project_events.project_id AND o.consumer = project_events.consumer
), 0)`;

/** Marks only unconsumed events as `wakeup_suppressed = 1`; consumed history keeps its original flag. */
export const SUPPRESS_UNCONSUMED_WAKEUPS_SQL = `UPDATE project_events SET wakeup_suppressed = 1
	WHERE wakeup_suppressed = 0 AND ${UNCONSUMED_EVENT_SQL}`;

export class ProjectEventRouteError extends Error {
	readonly statusCode: number;

	constructor(statusCode: number, message: string) {
		super(message);
		this.name = "ProjectEventRouteError";
		this.statusCode = statusCode;
	}
}

export interface PublishProjectEventInput {
	projectId: string;
	eventType: ProjectEventType;
	producer: string;
	consumer: string;
	runId?: string | null;
	payload: Record<string, unknown>;
	wakeupSuppressed?: boolean;
}

const AGENT_CONSUMER_RE = /^agent:[A-Za-z0-9._-]+$/;

/** Formats the canonical pub-sub endpoint name for a named subagent instance. */
export function agentBusAddress(instanceName: string): string {
	return `agent:${instanceName.trim()}`;
}

/**
 * Enforces P-1010 strict star topology routing:
 * - `task.dispatched`: `main` -> `agent:<instanceName>`
 * - `task.steered`: `user` -> `agent:<instanceName>`
 * - `task.settled`: `agent:<instanceName>` -> `main`
 * - `command.settled`: `background_command` -> `main` | `agent:<instanceName>`
 * Subagent-to-subagent messaging is unconditionally forbidden.
 */
export function assertValidStarRoute(eventType: ProjectEventType, producer: string, consumer: string): void {
	const isAgentProducer = AGENT_CONSUMER_RE.test(producer);
	const isAgentConsumer = AGENT_CONSUMER_RE.test(consumer);

	if (isAgentProducer && isAgentConsumer) {
		throw new ProjectEventRouteError(403, `星型路由禁止子代理互发事件：${producer} -> ${consumer}（${eventType}）`);
	}

	switch (eventType) {
		case "task.dispatched":
			if (producer !== "main" || !isAgentConsumer) {
				throw new ProjectEventRouteError(
					403,
					`task.dispatched 仅允许 main -> agent:<name>，收到 ${producer} -> ${consumer}`,
				);
			}
			return;
		case "task.steered":
			if (producer !== "user" || !isAgentConsumer) {
				throw new ProjectEventRouteError(
					403,
					`task.steered 仅允许 user -> agent:<name>，收到 ${producer} -> ${consumer}`,
				);
			}
			return;
		case "task.settled":
			if (!isAgentProducer || consumer !== "main") {
				throw new ProjectEventRouteError(
					403,
					`task.settled 仅允许 agent:<name> -> main，收到 ${producer} -> ${consumer}`,
				);
			}
			return;
		case "command.settled":
			if (producer !== "background_command" || (consumer !== "main" && !isAgentConsumer)) {
				throw new ProjectEventRouteError(
					403,
					`command.settled 仅允许 background_command -> main|agent:<name>，收到 ${producer} -> ${consumer}`,
				);
			}
			return;
	}
}

export class ProjectEventBus {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	/** Publishes an immutable event inside an already-open SQLite transaction. */
	publishInTx(input: PublishProjectEventInput): ProjectEventDto {
		assertValidStarRoute(input.eventType, input.producer, input.consumer);
		const id = `evt_${randomUUID()}`;
		const now = new Date().toISOString();
		const wakeupSuppressed = input.wakeupSuppressed ? 1 : 0;
		const res = this.db
			.prepare(
				`INSERT INTO project_events (
					id, project_id, event_type, producer, consumer, run_id, payload_json, wakeup_suppressed, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				id,
				input.projectId,
				input.eventType,
				input.producer,
				input.consumer,
				input.runId ?? null,
				JSON.stringify(input.payload),
				wakeupSuppressed,
				now,
			);
		const seq = Number(res.lastInsertRowid);
		return {
			seq,
			id,
			projectId: input.projectId,
			eventType: input.eventType,
			producer: input.producer,
			consumer: input.consumer,
			runId: input.runId ?? null,
			payload: input.payload,
			wakeupSuppressed: wakeupSuppressed === 1,
			createdAt: now,
		};
	}

	/** Atomically publishes a single immutable event in its own immediate transaction. */
	publish(input: PublishProjectEventInput): ProjectEventDto {
		return runInImmediateTransaction(this.db, () => this.publishInTx(input));
	}

	/** Reads the current monotonic consumer offset (0 when no offset has been acked yet). */
	getConsumerOffset(projectId: string, consumer: string): number {
		const row = this.db
			.prepare("SELECT last_consumed_seq FROM project_event_offsets WHERE project_id = ? AND consumer = ?")
			.get(projectId, consumer) as { last_consumed_seq?: number } | undefined;
		return row?.last_consumed_seq ? Number(row.last_consumed_seq) : 0;
	}

	/** Lists all events for `consumer` strictly after its current offset. */
	listUnconsumedEvents(projectId: string, consumer: string, options?: { onlyWakeable?: boolean }): ProjectEventDto[] {
		const offset = this.getConsumerOffset(projectId, consumer);
		const whereWake = options?.onlyWakeable ? " AND wakeup_suppressed = 0" : "";
		const rows = this.db
			.prepare(
				`SELECT * FROM project_events
				 WHERE project_id = ? AND consumer = ? AND seq > ?${whereWake}
				 ORDER BY seq ASC`,
			)
			.all(projectId, consumer, offset) as Record<string, unknown>[];
		return rows.map((row) => this.mapRow(row));
	}

	/** Lists all events for a project (for inspection / diagnostics). */
	listProjectEvents(projectId: string, afterSeq = 0): ProjectEventDto[] {
		const rows = this.db
			.prepare("SELECT * FROM project_events WHERE project_id = ? AND seq > ? ORDER BY seq ASC")
			.all(projectId, afterSeq) as Record<string, unknown>[];
		return rows.map((row) => this.mapRow(row));
	}

	/** Monotonically advances the consumer offset inside an already-open transaction. */
	ackConsumerOffsetInTx(projectId: string, consumer: string, upToSeq: number): void {
		const now = new Date().toISOString();
		this.db
			.prepare(
				`INSERT INTO project_event_offsets (project_id, consumer, last_consumed_seq, updated_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT(project_id, consumer) DO UPDATE SET
					last_consumed_seq = MAX(project_event_offsets.last_consumed_seq, excluded.last_consumed_seq),
					updated_at = excluded.updated_at`,
			)
			.run(projectId, consumer, upToSeq, now);
	}

	/** Monotonically advances the consumer offset in its own transaction (idempotent). */
	ackConsumerOffset(projectId: string, consumer: string, upToSeq: number): void {
		runInImmediateTransaction(this.db, () => {
			this.ackConsumerOffsetInTx(projectId, consumer, upToSeq);
		});
	}

	/**
	 * Marks all currently unconsumed events for `consumer` (or all consumers when omitted) as `wakeup_suppressed = 1`.
	 * Used on explicit user Stop and on host restart so pending events stay inspectable without auto-waking Main.
	 */
	suppressPendingWakeups(projectId?: string, consumer?: string): number {
		return runInImmediateTransaction(this.db, () => {
			if (projectId && consumer) {
				const offset = this.getConsumerOffset(projectId, consumer);
				const res = this.db
					.prepare(
						`UPDATE project_events
						 SET wakeup_suppressed = 1
						 WHERE project_id = ? AND consumer = ? AND seq > ? AND wakeup_suppressed = 0`,
					)
					.run(projectId, consumer, offset);
				return Number(res.changes);
			}
			if (projectId) {
				const res = this.db.prepare(`${SUPPRESS_UNCONSUMED_WAKEUPS_SQL} AND project_id = ?`).run(projectId);
				return Number(res.changes);
			}
			const res = this.db.prepare(SUPPRESS_UNCONSUMED_WAKEUPS_SQL).run();
			return Number(res.changes);
		});
	}

	private mapRow(row: Record<string, unknown>): ProjectEventDto {
		return {
			seq: Number(row.seq),
			id: String(row.id),
			projectId: String(row.project_id),
			eventType: row.event_type as ProjectEventType,
			producer: String(row.producer),
			consumer: String(row.consumer),
			runId: row.run_id == null ? null : String(row.run_id),
			payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
			wakeupSuppressed: Number(row.wakeup_suppressed) === 1,
			createdAt: String(row.created_at),
		};
	}
}
