/** Cursor-paginated 事件轨迹 tab for the right-hand charge pane, with the drawer's key-event toggle. */
import { useMemo, useState } from "react";
import type { BoardMemberDto, MatterEventDto, MatterEventType } from "../../api.ts";
import { formatBoardEventPayload } from "../../hooks/useMatterBoard.ts";
import { Badge, type BadgeTone, Banner, Button, EmptyState, Select } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { filterBoardEvents } from "../../utils/matterEventFilter.ts";

const EVENT_TYPE_FILTERS: ReadonlyArray<{ value: MatterEventType | "all"; label: string }> = [
	{ value: "all", label: "全部事件" },
	{ value: "tool_start", label: "工具开始" },
	{ value: "tool_end", label: "工具完成" },
	{ value: "monitor_alert", label: "停滞告警" },
	{ value: "turn_summary", label: "轮次摘要" },
];

function eventTypeLabel(eventType: MatterEventType): string {
	switch (eventType) {
		case "tool_start":
			return "工具开始";
		case "tool_end":
			return "工具完成";
		case "capability_ready":
			return "能力就绪";
		case "monitor_alert":
			return "停滞告警";
		case "turn_summary":
			return "轮次摘要";
		case "member_output":
			return "成员阶段回复";
	}
}

function eventTypeTone(eventType: MatterEventType): BadgeTone {
	switch (eventType) {
		case "monitor_alert":
			return "danger";
		case "tool_start":
		case "tool_end":
			return "info";
		case "capability_ready":
		case "turn_summary":
		case "member_output":
			return "success";
	}
}

export interface BoardEventsTabProps {
	events: MatterEventDto[];
	eventsHasMore: boolean;
	eventsLoading: boolean;
	eventsError: string | null;
	members: readonly BoardMemberDto[];
	eventFilterAgentId: string;
	eventFilterType: MatterEventType | "all";
	onChangeEventFilterAgentId: (agentId: string) => void;
	onChangeEventFilterType: (eventType: MatterEventType | "all") => void;
	onRefreshEvents: () => void;
	onLoadMoreEvents: () => void;
	formatTime: (iso: string) => string;
}

export function BoardEventsTab({
	events,
	eventsHasMore,
	eventsLoading,
	eventsError,
	members,
	eventFilterAgentId,
	eventFilterType,
	onChangeEventFilterAgentId,
	onChangeEventFilterType,
	onRefreshEvents,
	onLoadMoreEvents,
	formatTime,
}: BoardEventsTabProps) {
	const [keyOnly, setKeyOnly] = useState(false);
	const visibleEvents = useMemo(() => filterBoardEvents(events, { keyOnly }), [events, keyOnly]);

	return (
		<div className="flex flex-col gap-2.5">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<Select
					size="sm"
					aria-label="按成员筛选事件"
					value={eventFilterAgentId}
					onChange={(event) => onChangeEventFilterAgentId(event.target.value)}
					className="flex-1 min-w-0"
				>
					<option value="">全部成员</option>
					{members.map((member) => (
						<option key={member.agentId} value={member.agentId}>
							{member.displayName} (@{member.agentId})
						</option>
					))}
				</Select>
				<Button variant="secondary" size="xs" disabled={eventsLoading} onClick={onRefreshEvents}>
					{eventsLoading ? "加载中…" : "刷新事件"}
				</Button>
			</div>

			<fieldset className="flex flex-wrap gap-1 m-0 p-0 border-0" aria-label="按事件类型筛选">
				{EVENT_TYPE_FILTERS.map((item) => {
					const active = eventFilterType === item.value;
					return (
						<button
							key={item.value}
							type="button"
							aria-pressed={active}
							onClick={() => onChangeEventFilterType(item.value)}
							className={cn(
								"px-2.5 py-0.5 rounded-pill text-micro border transition-colors cursor-pointer",
								active
									? "border-accent bg-accent-soft text-accent font-semibold"
									: "border-line bg-stage text-ink-secondary font-medium hover:border-line-strong hover:text-ink",
							)}
						>
							{item.label}
						</button>
					);
				})}
			</fieldset>

			<div className="flex items-center justify-between gap-2 flex-wrap">
				<button
					type="button"
					aria-pressed={keyOnly}
					onClick={() => setKeyOnly((prev) => !prev)}
					className={cn(
						"px-2.5 py-0.5 rounded-pill text-micro border transition-colors cursor-pointer",
						keyOnly
							? "border-accent bg-accent-soft text-accent font-semibold"
							: "border-line bg-stage text-ink-secondary font-medium hover:border-line-strong hover:text-ink",
					)}
				>
					只看关键事件
				</button>
				<span className="text-micro text-ink-muted tabular-nums">
					{visibleEvents.length}/{events.length} 条 · 按最新时间倒序
				</span>
			</div>

			{eventsError && (
				<Banner
					tone="danger"
					actions={
						<Button variant="inline" size="xs" onClick={onRefreshEvents}>
							重试
						</Button>
					}
				>
					加载事件失败：{eventsError}
				</Banner>
			)}

			<div className="flex flex-col gap-1.5">
				{visibleEvents.length === 0 && !eventsLoading ? (
					<EmptyState
						compact
						title={keyOnly && events.length > 0 ? "当前没有关键或异常事件。" : "暂无匹配的事件轨迹。"}
					/>
				) : (
					visibleEvents.map((event) => {
						const isAlert = event.eventType === "monitor_alert";
						return (
							<div
								key={event.id}
								className={cn(
									"board-event-row flex flex-col gap-1 px-2.5 py-2 border rounded-sm",
									isAlert ? "is-alert border-warn-border bg-warn-bg" : "border-line bg-card",
								)}
							>
								<div className="flex items-center gap-1.5 flex-wrap">
									<Badge tone={eventTypeTone(event.eventType)} size="xs" className="rounded-xs">
										{eventTypeLabel(event.eventType)}
									</Badge>
									{event.agentId && (
										<span className="font-mono text-micro text-accent font-semibold">@{event.agentId}</span>
									)}
									{event.boardPostNo !== null && (
										<span className="font-mono text-xs font-semibold text-ink">#{event.boardPostNo}</span>
									)}
									<span className="text-micro text-ink-muted ml-auto tabular-nums">
										{formatTime(event.createdAt)}
									</span>
								</div>
								<p className="m-0 text-xs text-ink leading-normal break-words">
									{formatBoardEventPayload(event)}
								</p>
							</div>
						);
					})
				)}
			</div>

			{eventsHasMore && (
				<div className="flex justify-center py-1">
					<Button variant="secondary" size="xs" disabled={eventsLoading} onClick={onLoadMoreEvents}>
						{eventsLoading ? "加载中…" : "加载更多"}
					</Button>
				</div>
			)}
		</div>
	);
}
