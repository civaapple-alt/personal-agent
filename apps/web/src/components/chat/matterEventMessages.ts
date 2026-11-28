import { fetchMatterEvents, type MatterEventDto } from "../../api/board.ts";
import type { MatterMessageDto } from "../../api.ts";

export async function fetchTurnEventMessages(matterId: string, runId: string): Promise<MatterMessageDto[]> {
	const events: MatterEventDto[] = [];
	let cursor: string | null = null;
	let hasMore = false;
	do {
		const page = await fetchMatterEvents(matterId, { runId, limit: 200, cursor: cursor ?? undefined });
		events.push(...page.events);
		cursor = page.nextCursor;
		hasMore = page.hasMore;
	} while (hasMore && cursor);
	return events.map((event) => ({
		id: event.id,
		matterId: event.matterId,
		channel: "notice",
		senderType: "system",
		senderId: event.agentId ?? "system",
		content: JSON.stringify(event.payload),
		metadata: { sourceUserMessageId: runId },
		createdAt: event.createdAt,
	}));
}
