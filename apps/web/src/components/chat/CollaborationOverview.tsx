import type { BoardMemberDto, BoardPostSummaryDto, MatterMessageDto, MatterProgressDto } from "../../api.ts";
import type { MatterParticipant } from "../../utils/matterParticipants.ts";

/** Show only observable active work and decisions; do not infer task completion from board posts. */
export function CollaborationOverview({
	userMessages,
	activeTurnId,
	activeProgress,
	members,
	participants,
	posts,
	isBoardMode,
	pendingDecisions,
	onOpenPost,
	onOpenDecision,
}: {
	userMessages: readonly MatterMessageDto[];
	activeTurnId: string | null;
	activeProgress: MatterProgressDto | null;
	members: readonly BoardMemberDto[];
	participants: readonly MatterParticipant[];
	posts: readonly BoardPostSummaryDto[];
	isBoardMode: boolean;
	pendingDecisions: readonly { id: string; label: string }[];
	onOpenPost: (postNo: number) => void;
	onOpenDecision: (id: string) => void;
}) {
	const userTurns = userMessages.filter((message) => message.senderType === "user");
	const request = activeTurnId ? userTurns.find((message) => message.id === activeTurnId) : userTurns.at(-1);
	const blockedMembers = isBoardMode ? members.filter((member) => member.status === "blocked_human") : [];
	const active = isBoardMode
		? members
				.filter((member) => member.status === "working")
				.map((member) => ({
					id: member.agentId,
					name: member.displayName,
					action: member.metrics?.lastAction,
					postNo: member.activePostNo,
				}))
		: participants
				.filter((participant) => participant.turn.status === "running")
				.map((participant) => {
					const assignment = activeProgress?.activeDelegations?.find(
						(entry) => entry.memberId === participant.id && entry.kind === "delegation",
					);
					const post = assignment
						? posts.find((entry) => entry.sourceMessageId === assignment.requestMessageId)
						: undefined;
					return {
						id: participant.id,
						name: participant.name,
						action: participant.turn.label,
						postNo: post?.postNo ?? null,
					};
				});
	return (
		<section aria-label="协作概览" className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3">
			<h3 className="m-0 text-sm font-semibold">协作概览</h3>
			{activeTurnId && !request && <p className="m-0 text-xs text-ink-muted">本轮请求尚未加载。</p>}
			{request && (
				<p className="m-0 text-xs text-ink-secondary break-words">
					<strong>{activeTurnId ? "本轮请求" : "最近请求"}：</strong>
					{request.content || "附件消息"}
				</p>
			)}
			<div className="flex flex-col gap-1.5">
				<p className="m-0 text-xs font-semibold">正在执行 · {active.length}</p>
				{active.length === 0 && <p className="m-0 text-xs text-ink-muted">当前没有可确认的执行中成员。</p>}
				{active.map((item) => {
					const post = item.postNo === null ? null : posts.find((entry) => entry.postNo === item.postNo);
					return (
						<div key={item.id} className="rounded-sm bg-stage p-2 text-xs">
							<button
								type="button"
								className="text-accent font-semibold cursor-pointer"
								onClick={() => {
									const target = document.getElementById(`collab-member-${item.id}`);
									target?.focus({ preventScroll: true });
									target?.scrollIntoView({ block: "center" });
								}}
							>
								{item.name}
							</button>
							{item.postNo !== null && (
								<button
									type="button"
									className="ml-2 text-accent cursor-pointer"
									onClick={() => onOpenPost(item.postNo!)}
								>
									查看任务 #{item.postNo}
								</button>
							)}
							{post && <p className="m-0 mt-1 line-clamp-2 break-words">{post.summary}</p>}
							<p className="m-0 mt-1 text-ink-muted break-words">{item.action || "暂无活动详情"}</p>
						</div>
					);
				})}
			</div>
			{(pendingDecisions.length > 0 || blockedMembers.length > 0) && (
				<div className="flex flex-col gap-1">
					<p className="m-0 text-xs font-semibold">
						需要你处理 · {pendingDecisions.length + blockedMembers.length}
					</p>
					{blockedMembers.map((member) => {
						const linkedPostNos = new Set(
							userMessages.flatMap((message) => {
								const metadata = message.metadata;
								const decision = metadata?.humanDecision;
								return message.senderType === "member" &&
									decision &&
									typeof decision === "object" &&
									"status" in decision &&
									decision.status === "pending" &&
									typeof metadata?.boardPostNo === "number"
									? [metadata.boardPostNo]
									: [];
							}),
						);
						const candidates = posts.filter(
							(item) =>
								linkedPostNos.has(item.postNo) &&
								item.kind === "clarification" &&
								item.authorId === member.agentId &&
								item.mentions.includes("user"),
						);
						const post = candidates.length === 1 ? candidates[0] : undefined;
						return post ? (
							<button
								key={member.agentId}
								type="button"
								className="text-left text-xs text-accent cursor-pointer"
								onClick={() => onOpenPost(post.postNo)}
							>
								{member.displayName} · {post.summary}
							</button>
						) : (
							<p key={member.agentId} className="m-0 text-xs text-ink-muted">
								{member.displayName} 等待人工确认，无法确定关联澄清帖。
							</p>
						);
					})}
					{pendingDecisions.map((decision) => (
						<button
							key={decision.id}
							type="button"
							className="text-left text-xs text-accent cursor-pointer"
							onClick={() => onOpenDecision(decision.id)}
						>
							{decision.label}
						</button>
					))}
				</div>
			)}
		</section>
	);
}
