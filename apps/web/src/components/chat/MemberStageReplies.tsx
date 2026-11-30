import { useCallback, useEffect, useRef, useState } from "react";
import { type BoardPostSummaryDto, fetchMatterEvents, type MatterEventDto } from "../../api.ts";
import { subscribeBoardSseEvents } from "../../hooks/useMatterEventSync.ts";
import { MarkdownView } from "../../MarkdownView.tsx";

/** Shows only saved visible text segments for this Lead member, attributed to their actual request. */
export function MemberStageReplies({
	matterId,
	memberId,
	posts,
}: {
	matterId: string;
	memberId: string;
	posts: readonly BoardPostSummaryDto[];
}) {
	const [open, setOpen] = useState(false);
	const [events, setEvents] = useState<MatterEventDto[]>([]);
	const [hasMore, setHasMore] = useState(false);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);
	const requestId = useRef(0);
	const load = useCallback(async () => {
		const current = ++requestId.current;
		setLoading(true);
		try {
			const result = await fetchMatterEvents(matterId, { agentId: memberId, eventType: "member_output", limit: 50 });
			if (requestId.current !== current) return;
			setEvents(result.events);
			setHasMore(result.hasMore);
			setError("");
		} catch (err) {
			if (requestId.current === current) setError(err instanceof Error ? err.message : String(err));
		} finally {
			if (requestId.current === current) setLoading(false);
		}
	}, [matterId, memberId]);
	useEffect(() => {
		if (!open) return;
		void load();
		const unsubscribe = subscribeBoardSseEvents({
			onMatterEventAppended: (event) => {
				if (event.matterId === matterId && event.agentId === memberId && event.eventType === "member_output")
					void load();
			},
		});
		return () => {
			requestId.current += 1;
			unsubscribe();
		};
	}, [open, load, matterId, memberId]);
	return (
		<details className="text-xs text-ink-secondary" onToggle={(event) => setOpen(event.currentTarget.open)}>
			<summary className="cursor-pointer text-ink-muted">成员阶段回复</summary>
			{open && (
				<div className="flex flex-col gap-2 mt-2">
					{error && <p role="alert">读取失败：{error}</p>}
					{loading && events.length === 0 && <p>正在读取阶段回复…</p>}
					{!loading && !error && events.length === 0 && <p>暂无已保存的阶段回复；旧记录可能没有保存。</p>}
					{events.map((event) => (
						<section key={event.id} className="rounded-sm border border-line p-2">
							<p className="m-0 text-micro text-ink-muted">
								委托 #
								{posts.find((post) => post.sourceMessageId === event.payload.requestMessageId)?.postNo ??
									"未知"}{" "}
								· 阶段 {typeof event.payload.stageIndex === "number" ? event.payload.stageIndex + 1 : "未知"} ·{" "}
								{event.createdAt}
							</p>
							{typeof event.payload.text === "string" && <MarkdownView content={event.payload.text} />}
							{event.payload.truncated === true && <p>此阶段内容已截断。</p>}
							{event.payload.incomplete === true && <p>委托中断，此阶段未完成。</p>}
						</section>
					))}
					{hasMore && <p>仅显示最近 50 条阶段回复。</p>}
				</div>
			)}
		</details>
	);
}
