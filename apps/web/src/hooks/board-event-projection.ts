import type { SseEventPayloadMap } from "@pa/contracts/sse-events";
import type { BoardMemberDto, BoardPostSummaryDto, MatterBoardSnapshotDto, MatterEventDto } from "../api.ts";

/** Incrementally patches a board snapshot with a `board_post_created` SSE event. */
export function applyBoardPostCreatedEvent(
	snapshot: MatterBoardSnapshotDto | null,
	event: SseEventPayloadMap["board_post_created"],
): MatterBoardSnapshotDto | null {
	if (!snapshot || snapshot.matterId !== event.matterId) return snapshot;
	if (snapshot.posts.some((post) => post.postNo === event.postNo)) {
		return snapshot.latestPostNo >= event.postNo ? snapshot : { ...snapshot, latestPostNo: event.postNo };
	}
	// Lead delegation mirrors are never broadcast over SSE (they are written by the storage mirror), so a
	// synthesized DTO always stands for a direct Board post and carries no `sourceMessageId`. If mirrors
	// ever start broadcasting, the event payload and this DTO must carry `sourceMessageId` too.
	const nextSummary: BoardPostSummaryDto = {
		id: `sse-post-${event.matterId}-${event.postNo}`,
		matterId: event.matterId,
		postNo: event.postNo,
		authorType: event.authorType ?? (event.authorId === "monitor" ? "monitor" : "agent"),
		authorId: event.authorId,
		kind: event.kind,
		mentions: event.mentions,
		refPostNos: [],
		summary: event.summary,
		hasBody: event.hasBody ?? false,
		artifacts: null,
		verification: null,
		orgId: null,
		workspaceId: null,
		createdAt: event.createdAt,
	};
	const posts = [...snapshot.posts, nextSummary].sort((a, b) => a.postNo - b.postNo);
	return {
		...snapshot,
		posts,
		latestPostNo: Math.max(snapshot.latestPostNo, event.postNo),
	};
}

/** Incrementally patches a board snapshot with a `board_member_updated` SSE event; signals refresh if member is new. */
export function applyBoardMemberUpdatedEvent(
	snapshot: MatterBoardSnapshotDto | null,
	event: SseEventPayloadMap["board_member_updated"],
): { snapshot: MatterBoardSnapshotDto | null; needsRefresh: boolean } {
	if (!snapshot || snapshot.matterId !== event.matterId) {
		return { snapshot, needsRefresh: false };
	}
	const idx = snapshot.members.findIndex((member) => member.agentId === event.agentId);
	if (idx === -1) {
		return { snapshot, needsRefresh: true };
	}
	const existing = snapshot.members[idx]!;
	const updated: BoardMemberDto = {
		...existing,
		status: event.status,
		activePostNo: event.activePostNo,
		metrics: event.metrics ?? existing.metrics,
		updatedAt: event.updatedAt,
	};
	const members = snapshot.members.slice();
	members[idx] = updated;
	return {
		snapshot: { ...snapshot, members },
		needsRefresh: false,
	};
}

/** Formats a `matter_events` payload into a concise one-line description for the Events tab. */
function formatModelUsageTokens(value: unknown): string {
	if (!value || typeof value !== "object" || Array.isArray(value)) return "";
	const record = value as Record<string, unknown>;
	const cacheRead = record.cacheRead;
	const input = record.input;
	const cacheWrite = record.cacheWrite;
	if (typeof cacheRead !== "number" || typeof input !== "number" || typeof cacheWrite !== "number") return "";
	return `${cacheRead}/${input + cacheRead + cacheWrite}`;
}

/**
 * Human-readable line for notice methods whose payload carries no `summary`/`message`, so they would
 * otherwise render as raw JSON. Keys on `method`, the same wire field the notice event type derives from.
 */
function formatMethodPayloadLine(method: string, payload: Record<string, unknown>): string {
	switch (method) {
		case "web_fetch_evidence": {
			const kind = typeof payload.kind === "string" ? payload.kind : "";
			const action =
				kind === "temporary_clone"
					? "GitHub 临时副本（跨轮次可能失效）"
					: kind === "github_api"
						? "GitHub API 视图（未确认本地克隆）"
						: "GitHub 内容（获取方式未确认）";
			const source = typeof payload.source === "string" && payload.source.trim() ? `：${payload.source.trim()}` : "";
			const truncated = payload.truncated === true ? "；返回内容有截断" : "";
			return `已获取 ${action}${source}${truncated}`;
		}
		case "rsi_candidate_proposed": {
			const scope = typeof payload.scope === "string" && payload.scope ? payload.scope : "role_general";
			const content = typeof payload.content === "string" ? payload.content.slice(0, 48) : "";
			return `提出待核验经验（${scope}）：${content}`;
		}
		case "rsi_distilled": {
			const created = typeof payload.createdCount === "number" ? payload.createdCount : 0;
			return `AI 经验提炼完成（新增 ${created} 条待核验候选）`;
		}
		case "error": {
			const message = typeof payload.message === "string" ? payload.message.trim() : "";
			return message ? `执行异常：${message}` : "";
		}
		default:
			return "";
	}
}

export function formatBoardEventPayload(event: MatterEventDto): string {
	const payload = event.payload ?? {};
	const str = (key: string): string => {
		const value = payload[key];
		return typeof value === "string" ? value.trim() : "";
	};
	const num = (key: string): number | null => {
		const value = payload[key];
		return typeof value === "number" && Number.isFinite(value) ? value : null;
	};
	if (event.eventType === "monitor_alert") {
		if (str("reason") === "worker_execution_failed") {
			const target = str("agentId") || event.agentId || "未知成员";
			let roleLabel = "Board 成员";
			switch (str("boardRole")) {
				case "coordinator":
					roleLabel = "总控";
					break;
				case "builder":
					roleLabel = "构建成员";
					break;
				case "verifier":
					roleLabel = "验收成员";
					break;
			}
			return `@${target}（${roleLabel}）执行失败，可能已产生未完整记录的外部操作；请先核实后再恢复：${str("error") || "本轮未完成。"}`;
		}
		if (str("reason") === "coordinator_retry") {
			return `总控首次尝试失败，正在自动重试：${str("error") || "原因未提供。"}`;
		}
		if (str("reason") === "host_restart_interrupted") {
			return str("message") || "宿主中断了 Board 运行，请检查后手动恢复。";
		}
		if (str("reason") === "host_shutdown_interrupted" || str("reason") === "user_cancelled") {
			return str("message") || "Board 运行已中断。";
		}
		if (str("reason") === "matter_turn_timeout") {
			return `Board 执行超时：${str("message") || "本轮未完成。"}`;
		}
		if (str("reason") === "board_step_limit") {
			return `Board 达到运行步数上限：${str("message") || "本轮未完成。"}`;
		}
		const target = str("targetAgentId") || str("agentId");
		const reason = str("reason") || str("message") || str("summary") || "检测到协作停滞";
		const nudgeCount = num("nudgeCount");
		const prefix = target ? `@${target} · ` : "";
		const suffix = nudgeCount !== null ? `（第 ${nudgeCount} 次提醒）` : "";
		return `${prefix}${reason}${suffix}`;
	}
	if (event.eventType === "tool_start" || event.eventType === "tool_end") {
		const toolName = str("toolName") || str("tool") || str("name");
		const detail = str("detail") || str("summary") || str("command") || str("path") || str("error");
		const status = str("status");
		return [toolName, detail, status ? `[${status}]` : ""].filter(Boolean).join(" · ") || event.eventType;
	}
	if (event.eventType === "member_output") {
		const stage = num("stageIndex");
		return stage === null ? "成员阶段回复已保存" : `成员阶段回复 ${stage + 1} 已保存`;
	}
	if (event.eventType === "turn_summary") {
		// Usage notices are also turn summaries: keep their token line instead of the generic label.
		const firstRequest = formatModelUsageTokens(payload.firstRequest);
		const totals = formatModelUsageTokens(payload.totals);
		if (str("method") === "runtime_model_usage" && firstRequest && totals) {
			return `缓存读入 tokens（首个有效请求 ${firstRequest}，本轮 ${totals}）`;
		}
		return str("summary") || str("message") || str("stage") || "执行轮次完成";
	}
	if (event.eventType === "capability_ready") {
		const tools = Array.isArray(payload.tools)
			? payload.tools.filter((tool): tool is string => typeof tool === "string" && tool.length > 0)
			: [];
		return `工作进程就绪（${tools.join(", ") || "标准工具"}）`;
	}
	const methodLine = formatMethodPayloadLine(str("method"), payload);
	if (methodLine) return methodLine;
	return str("summary") || str("message") || JSON.stringify(payload).slice(0, 160);
}
