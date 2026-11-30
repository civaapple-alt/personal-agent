/** Lead-mode first pane page: who is collaborating on this matter and what they last produced. */
import type { BoardPostSummaryDto } from "../../api.ts";
import { Badge, BotFaceIcon, Button, Card, EmptyState } from "../../primitives/index.ts";
import { projectBoardPostLabel } from "../../utils/boardPostLabels.ts";
import type { MatterParticipant } from "../../utils/matterParticipants.ts";
import type { ModelRunSummary, NextConfigurationRow } from "../../utils/modelRuns.ts";
import { getBotTheme } from "../../utils.ts";
import { MemberStageReplies } from "./MemberStageReplies.tsx";
import { ModelRunCard } from "./ModelRunCard.tsx";

export interface BoardParticipantsTabProps {
	matterId: string;
	participants: readonly MatterParticipant[];
	/** Actual-model evidence per participant id; humans are skipped by the caller. */
	modelSummaryFor: (participant: MatterParticipant) => ModelRunSummary | null;
	nextConfigFor: (participant: MatterParticipant) => NextConfigurationRow | null;
	modelRunsLoading: boolean;
	modelRunsError: string | null;
	modelRunsTruncated: boolean;
	posts: readonly BoardPostSummaryDto[];
	onOpenPost: (postNo: number) => void;
	onOpenBoardTab: () => void;
}

function turnBadgeTone(running: boolean): "success" | "neutral" {
	return running ? "success" : "neutral";
}

/** Mirrored Lead records use delegation wording; genuine Board posts keep Board wording. */
function leadRecordLabel(post: BoardPostSummaryDto): string {
	return projectBoardPostLabel(post, "lead").kindLabel;
}

/** Renders the Lead-mode participant roster with each member's live turn status and last recorded action. */
export function BoardParticipantsTab({
	matterId,
	participants,
	modelSummaryFor,
	nextConfigFor,
	modelRunsLoading,
	modelRunsError,
	modelRunsTruncated,
	posts,
	onOpenPost,
	onOpenBoardTab,
}: BoardParticipantsTabProps) {
	const recentPosts = posts.slice(-3).reverse();
	const orderedParticipants = [...participants].sort(
		(left, right) => Number(right.turn.status === "running") - Number(left.turn.status === "running"),
	);
	return (
		<div className="flex flex-col gap-3.5">
			{participants.length === 0 ? (
				<EmptyState
					compact
					title="本事项还没有参与者记录。"
					description="发送第一条消息后，这里会列出参与协作的成员。"
				/>
			) : (
				<section className="flex flex-col gap-2" aria-label="参与者">
					<header className="flex items-center justify-between gap-2 px-0.5">
						<span className="text-xs font-semibold text-ink-secondary">参与者 · {participants.length} 人</span>
						<span className="text-micro text-ink-muted truncate">来自本事项的 Lead 委托与回传记录</span>
					</header>
					<ul className="flex flex-col gap-2 m-0 p-0 list-none">
						{orderedParticipants.map((participant) => {
							const isRunning = participant.turn.status === "running";
							return (
								<li key={participant.id}>
									<Card
										id={`collab-member-${participant.id}`}
										tabIndex={-1}
										padding="sm"
										className="flex flex-col gap-2"
										aria-label={`参与者 ${participant.name}（${participant.kindLabel}）`}
									>
										<div className="flex items-start justify-between gap-2">
											<div className="flex items-center gap-2 min-w-0">
												<BotFaceIcon
													bg={getBotTheme(participants.indexOf(participant)).bg}
													size="sm"
													mood={isRunning ? "tool" : "idle"}
												/>
												<div className="flex flex-col gap-0.5 min-w-0">
													<div className="flex items-center gap-1.5 flex-wrap">
														<strong className="text-sm font-semibold text-ink">{participant.name}</strong>
														<Badge tone={participant.kind === "lead" ? "accent" : "neutral"} size="xs">
															{participant.kindLabel}
														</Badge>
													</div>
													<span className="font-mono text-micro text-ink-muted">@{participant.id}</span>
												</div>
											</div>
											<Badge tone={turnBadgeTone(isRunning)} dot size="xs" className="shrink-0">
												{isRunning ? "执行中" : "未显示活动"}
											</Badge>
										</div>

										<p className="m-0 text-xs text-ink-secondary leading-normal break-words">
											{isRunning ? "本轮状态：" : "当前状态："}
											{participant.turn.label}
										</p>

										{participant.lastPostNo !== null ? (
											<div className="flex flex-col gap-1">
												<p className="m-0 text-xs text-ink-secondary leading-normal break-words line-clamp-2">
													最近动作：{participant.lastPostSummary}
												</p>
												<Button
													variant="inline"
													size="xs"
													className="self-start"
													aria-label={`查看 ${participant.name} 的 #${participant.lastPostNo} 记录`}
													onClick={() => onOpenPost(participant.lastPostNo!)}
												>
													查看 #{participant.lastPostNo}
													{participant.postCount > 1 ? `（共 ${participant.postCount} 条）` : ""}
												</Button>
											</div>
										) : null}

										{participant.kind !== "human" && (
											<details className="text-xs text-ink-secondary">
												<summary className="cursor-pointer text-accent">成员详情</summary>
												{participant.kind !== "lead" && (
													<MemberStageReplies
														key={`${matterId}:${participant.id}`}
														matterId={matterId}
														memberId={participant.id}
														posts={posts}
													/>
												)}
												<details className="text-xs text-ink-secondary">
													<summary className="cursor-pointer text-ink-muted">模型与配置</summary>
													<ModelRunCard
														summary={modelSummaryFor(participant)}
														loading={modelRunsLoading}
														error={modelRunsError}
														truncated={modelRunsTruncated}
														next={nextConfigFor(participant)}
														ariaLabel={`实际模型 ${participant.name}`}
													/>
												</details>
											</details>
										)}
									</Card>
								</li>
							);
						})}
					</ul>
				</section>
			)}

			{recentPosts.length > 0 && (
				<section
					aria-label="最近协作动态"
					className="flex flex-col gap-1.5 px-3 py-2.5 rounded-md border border-line bg-surface"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-micro font-semibold tracking-wider text-ink-muted">最近协作动态</span>
						<Button variant="inline" size="xs" onClick={onOpenBoardTab}>
							查看全部 ({posts.length})
						</Button>
					</div>
					<div className="flex flex-col gap-1">
						{recentPosts.map((post) => (
							<button
								key={post.postNo}
								type="button"
								onClick={() => onOpenPost(post.postNo)}
								aria-label={`查看 #${post.postNo} ${leadRecordLabel(post)}`}
								className="flex items-baseline gap-1.5 w-full px-1.5 py-1 border-0 rounded-xs bg-transparent text-ink text-xs text-left cursor-pointer hover:bg-hover transition-colors"
							>
								<span className="font-mono text-xs font-semibold text-ink shrink-0">#{post.postNo}</span>
								<span className="text-micro text-ink-muted shrink-0">{leadRecordLabel(post)}</span>
								<span className="font-mono text-micro text-accent shrink-0">@{post.authorId}</span>
								<span className="min-w-0 truncate text-ink-secondary">{post.summary}</span>
							</button>
						))}
					</div>
				</section>
			)}
		</div>
	);
}
