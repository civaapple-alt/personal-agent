import type { MatterEventRecord } from "../../storage/repos/board-types.ts";
import type { MatterMessage } from "../../storage/types.ts";

/** Project bounded event records into the legacy notice shape consumed by context selectors. */
export function projectMatterEventsAsNotices(events: MatterEventRecord[]): MatterMessage[] {
	return events.map((event) => {
		const payload = { ...event.payload };
		const metadata =
			payload.metadata && typeof payload.metadata === "object" && !Array.isArray(payload.metadata)
				? (payload.metadata as Record<string, unknown>)
				: {};
		delete payload.metadata;
		if (event.eventType === "tool_start") payload.type = "tool_execution_start";
		if (event.eventType === "tool_end") payload.type = "tool_execution_end";
		if (event.eventType === "capability_ready") payload.method ??= "runtime_ready";
		return {
			id: event.id,
			matterId: event.matterId,
			channel: "notice",
			senderType: "system",
			senderId: event.agentId ?? "orchestrator",
			content: JSON.stringify(payload),
			metadata: { ...metadata, sourceUserMessageId: event.runId, boardPostNo: event.boardPostNo },
			createdAt: event.createdAt,
		};
	});
}

export function listMatterEventNotices(
	store: {
		listEvents(
			matterId: string,
			options?: { order?: "asc"; limit?: number; cursor?: string | null },
		): { events: MatterEventRecord[]; nextCursor: string | null };
	},
	matterId: string,
): MatterMessage[] {
	const events: MatterEventRecord[] = [];
	let cursor: string | null = null;
	do {
		const page = store.listEvents(matterId, { order: "asc", limit: 200, cursor });
		events.push(...page.events);
		cursor = page.nextCursor;
	} while (cursor);
	return projectMatterEventsAsNotices(events);
}
