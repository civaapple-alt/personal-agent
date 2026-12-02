/** Pure-observation unified activity tab replacing legacy BoardMembersTab + BoardParticipantsTab (P-1004-F3). */

import { useState } from "react";
import type { BoardMemberDto, BoardMemberStatus, BoardPostSummaryDto, BoardRole } from "../../api.ts";
import type { BoardMemberGroup } from "../../hooks/useMatterBoard.ts";
import { Badge, type BadgeTone, BotFaceIcon, Button, Card, EmptyState } from "../../primitives/index.ts";
import { projectBoardPostLabel } from "../../utils/boardPostLabels.ts";
import { cn } from "../../utils/cn.ts";
import type { MatterParticipant } from "../../utils/matterParticipants.ts";
import type { ModelRunSummary, NextConfigurationRow } from "../../utils/modelRuns.ts";
import { getBotTheme, type RoleMood } from "../../utils.ts";
import { MemberStageReplies } from "./MemberStageReplies.tsx";
import { ModelRunCard } from "./ModelRunCard.tsx";

function boardRoleLabel(role: BoardRole): string {
	if (role === "coordinator") return "Coordinator";
	if (role === "verifier") return "Verifier";
	return "Builder";
}

function boardRoleTone(role: BoardRole): BadgeTone {
	if (role === "coordinator") return "accent";
	if (role === "verifier") return "observer";
	return "info";
}

function boardStatusLabel(status: BoardMemberStatus): string {
	switch (status) {
		case "working":
			return "执行中";
		case "waiting":
			return "待命";
		case "blocked_human":
			return "待人工确认";
		case "stopped":
			return "已暂停";
		case "retired":
			return "已退场";
	}
}

function boardStatusTone(status: BoardMemberStatus): BadgeTone {
	switch (status) {
		case "working":
			return "success";
		case "blocked_human":
			return "warn";
		case "stopped":
			return "danger";
		case "waiting":
		case "retired":
			return "neutral";
	}
}

function boardStatusMood(status: BoardMemberStatus): RoleMood {
	if (status === "working") return "tool";
	if (status === "blocked_human") return "waiting_user";
	return "idle";
}

export interface BoardActivityTabProps {
	matterId: string;
	isBoardMode: boolean;
	coordinator: BoardMemberDto | null;
	groups: BoardMemberGroup[];
	participants: readonly MatterParticipant[];
	posts: readonly BoardPostSummaryDto[];
	activeMemberCount: number;
	retiredCount: number;
	hideInactive: boolean;
	showRetiredGroup: boolean;
	modelSummaryForMember: (member: BoardMemberDto) => ModelRunSummary | null;
	nextConfigForMember: (member: BoardMemberDto) => NextConfigurationRow | null;
	modelSummaryForParticipant: (participant: MatterParticipant) => ModelRunSummary | null;
	nextConfigForParticipant: (participant: MatterParticipant) => NextConfigurationRow | null;
	modelRunsLoading: boolean;
	modelRunsError: string | null;
	modelRunsTruncated: boolean;
	onToggleHideInactive: () => void;
	onToggleRetiredGroup: () => void;
	onOpenPost: (postNo: number) => void;
	onOpenBoardTab: () => void;
}

/** Single pure-observation activity view for Board members and Lead participants (no manual pause/model-swap/retire controls). */
export function BoardActivityTab({
	matterId,
	isBoardMode,
	coordinator,
	groups,
	participants,
	posts,
	activeMemberCount,
	retiredCount,
	hideInactive,
	showRetiredGroup,
	modelSummaryForMember,
	nextConfigForMember,
	modelSummaryForParticipant,
	nextConfigForParticipant,
	modelRunsLoading,
	modelRunsError,
	modelRunsTruncated,
	onToggleHideInactive,
	onToggleRetiredGroup,
	onOpenPost,
	onOpenBoardTab,
}: BoardActivityTabProps) {
	const [expandedMembers, setExpandedMembers] = useState<Record<string, boolean>>({});
	const recentPosts = posts.slice(-3).reverse();

	if (!isBoardMode) {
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
							<span className="text-micro text-ink-muted truncate">纯观察 · 来自本事项的协作回传记录</span>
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
															<strong className="text-sm font-semibold text-ink">
																{participant.name}
															</strong>
															<Badge tone={participant.kind === "lead" ? "accent" : "neutral"} size="xs">
																{participant.kindLabel}
															</Badge>
														</div>
														<span className="font-mono text-micro text-ink-muted">@{participant.id}</span>
													</div>
												</div>
												<Badge tone={isRunning ? "success" : "neutral"} dot size="xs" className="shrink-0">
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
															summary={modelSummaryForParticipant(participant)}
															loading={modelRunsLoading}
															error={modelRunsError}
															truncated={modelRunsTruncated}
															next={nextConfigForParticipant(participant)}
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
							{recentPosts.map((post) => {
								const kindLabel = projectBoardPostLabel(post, "lead").kindLabel;
								return (
									<button
										key={post.postNo}
										type="button"
										onClick={() => onOpenPost(post.postNo)}
										aria-label={`查看 #${post.postNo} ${kindLabel}`}
										className="flex items-baseline gap-1.5 w-full px-1.5 py-1 border-0 rounded-xs bg-transparent text-ink text-xs text-left cursor-pointer hover:bg-hover transition-colors"
									>
										<span className="font-mono text-xs font-semibold text-ink shrink-0">#{post.postNo}</span>
										<span className="text-micro text-ink-muted shrink-0">{kindLabel}</span>
										<span className="font-mono text-micro text-accent shrink-0">@{post.authorId}</span>
										<span className="min-w-0 truncate text-ink-secondary">{post.summary}</span>
									</button>
								);
							})}
						</div>
					</section>
				)}
			</div>
		);
	}

	const renderMemberCard = (member: BoardMemberDto, index: number) => {
		const theme = getBotTheme(index);
		const metrics = member.metrics;
		const activePostNo = member.activePostNo;
		const activePost = activePostNo === null ? null : posts.find((post) => post.postNo === activePostNo);
		const cardSurfaceClass =
			member.status === "blocked_human"
				? "border-warn-border bg-warn-bg"
				: member.boardRole === "coordinator"
					? "border-accent-border bg-surface-accent"
					: member.status === "working"
						? "border-accent-border"
						: "border-line";

		return (
			<Card
				key={member.agentId}
				id={`collab-member-${member.agentId}`}
				tabIndex={-1}
				padding="sm"
				className={cn(
					"board-member-card flex flex-col gap-2 transition-colors",
					cardSurfaceClass,
					(member.status === "stopped" || member.status === "retired") && "opacity-75",
				)}
			>
				<div className="flex items-start justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<BotFaceIcon bg={theme.bg} size="sm" mood={boardStatusMood(member.status)} />
						<div className="flex flex-col gap-0.5 min-w-0">
							<div className="flex items-center gap-1.5 flex-wrap">
								<strong className="text-sm font-semibold text-ink">{member.displayName}</strong>
								<Badge tone={boardRoleTone(member.boardRole)} size="xs">
									{boardRoleLabel(member.boardRole)}
								</Badge>
							</div>
							<span className="font-mono text-micro text-ink-muted">@{member.agentId}</span>
						</div>
					</div>
					<Badge tone={boardStatusTone(member.status)} dot size="xs" className="shrink-0">
						{boardStatusLabel(member.status)}
					</Badge>
				</div>

				{activePostNo !== null && (
					<div className="rounded-sm bg-surface px-2.5 py-2 text-xs text-ink-secondary">
						<button
							type="button"
							className="text-accent font-semibold cursor-pointer"
							onClick={() => onOpenPost(activePostNo)}
						>
							正在处理 #{activePostNo}
						</button>
						{activePost && <p className="m-0 mt-1 line-clamp-2 break-words">{activePost.summary}</p>}
					</div>
				)}
				{metrics?.lastAction && (
					<p className="m-0 text-xs text-ink-secondary leading-normal">最近活动：{metrics.lastAction}</p>
				)}
				<details
					className="text-xs text-ink-secondary"
					open={Boolean(expandedMembers[member.agentId])}
					onToggle={(event) => {
						const open = event.currentTarget.open;
						setExpandedMembers((current) => ({ ...current, [member.agentId]: open }));
					}}
				>
					<summary className="cursor-pointer text-accent">成员详情</summary>
					<div className="mt-2 flex flex-col gap-2">
						{member.ownedScope.length > 0 && (
							<div className="text-micro text-ink-muted">负责范围：{member.ownedScope.join("、")}</div>
						)}
						<ModelRunCard
							summary={modelSummaryForMember(member)}
							loading={modelRunsLoading}
							error={modelRunsError}
							truncated={modelRunsTruncated}
							next={nextConfigForMember(member)}
							ariaLabel={`实际模型 ${member.displayName}`}
						/>
					</div>
				</details>
			</Card>
		);
	};

	return (
		<div className="flex flex-col gap-3.5">
			<div className="flex items-center justify-between gap-2 flex-wrap px-0.5">
				<span className="text-xs text-ink-secondary">
					活跃成员 {activeMemberCount}
					{retiredCount > 0 ? ` · 已退场 ${retiredCount}` : ""}（纯观察）
				</span>
				<div className="flex items-center gap-1.5">
					<Button variant="secondary" size="xs" onClick={onToggleHideInactive}>
						{hideInactive ? "显示全部成员" : "隐藏非活跃"}
					</Button>
					{retiredCount > 0 && (
						<Button variant="secondary" size="xs" onClick={onToggleRetiredGroup}>
							{showRetiredGroup ? "隐藏已退场" : `查看已退场 (${retiredCount})`}
						</Button>
					)}
				</div>
			</div>

			{coordinator && (
				<section className="flex flex-col gap-2" aria-label="总控 Coordinator">
					{renderMemberCard(coordinator, 0)}
				</section>
			)}

			{groups.map((group) => {
				if (group.status === "retired" && !showRetiredGroup) return null;
				return (
					<section key={group.status} className="flex flex-col gap-2" aria-label={group.label}>
						<header className="flex items-center justify-between px-0.5">
							<span className="text-xs font-semibold text-ink-secondary">
								{group.label} · {group.members.length}
							</span>
						</header>
						<div className="flex flex-col gap-2">
							{group.members.map((member, idx) => renderMemberCard(member, idx + 1))}
						</div>
					</section>
				);
			})}

			{!coordinator && groups.length === 0 && (
				<EmptyState compact title="暂无看板成员" description="在主对话中安排协作任务后，这里会自动展示成员状态。" />
			)}

			{recentPosts.length > 0 && (
				<section
					aria-label="最近公告板动态"
					className="flex flex-col gap-1.5 px-3 py-2.5 rounded-md border border-line bg-surface"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-micro font-semibold tracking-wider text-ink-muted">最近公告板动态</span>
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
								className="flex items-baseline gap-1.5 w-full px-1.5 py-1 border-0 rounded-xs bg-transparent text-ink text-xs text-left cursor-pointer hover:bg-hover transition-colors"
							>
								<span className="font-mono text-xs font-semibold text-ink shrink-0">#{post.postNo}</span>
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
