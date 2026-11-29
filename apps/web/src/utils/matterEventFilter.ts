/** Key-event filtering for the pane's 事件轨迹 tab, matching the retired collaboration drawer's toggle. */
import type { MatterEventDto } from "../api.ts";
import { isKeyNoticeEvent } from "./matterStream.ts";

/**
 * The event payload is the parsed notice body, so the shared notice classifier decides what counts as key:
 * tool starts and model-usage notices are noise, tool failures and every other event are key.
 */
export function isKeyBoardEvent(event: Pick<MatterEventDto, "payload">): boolean {
	return isKeyNoticeEvent(JSON.stringify(event.payload ?? {}));
}

/** Filters already-loaded events; cursor paging stays with the caller. */
export function filterBoardEvents(
	events: readonly MatterEventDto[],
	options: { keyOnly: boolean },
): readonly MatterEventDto[] {
	return options.keyOnly ? events.filter((event) => isKeyBoardEvent(event)) : events;
}
