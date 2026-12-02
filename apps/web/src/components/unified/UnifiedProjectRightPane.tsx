import type { ChatDto, ProjectDto } from "@pa/contracts";
import type { UnifiedBoardMemberDto, UnifiedBoardPostDto } from "../../api/unified.ts";
import { Badge } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { UnifiedSpacesPane } from "./UnifiedSpacesPane.tsx";
import { UnifiedSpecsPane } from "./UnifiedSpecsPane.tsx";

export type UnifiedRightPaneTab = "activity" | "spaces" | "specs";

interface UnifiedProjectRightPaneProps {
	project: ProjectDto | null;
	personalChat: ChatDto | null;
	activeWorkspaceId?: string | null;
	rightPaneTab: UnifiedRightPaneTab;
	onChangeTab: (tab: UnifiedRightPaneTab) => void;
	boardMembers: UnifiedBoardMemberDto[];
	boardPosts: UnifiedBoardPostDto[];
	spaceRefreshToken: number;
	specRefreshToken?: number;
	onSelectAgentTab: (instanceName: string) => void;
	onOpenSpace: (spaceId?: string) => void;
	onTriggerSpecSetup?: () => void;
}

/** Right-hand pure-observation Board Activity, Git Spaces, and Specs Graph pane for UnifiedProjectView. */
export function UnifiedProjectRightPane({
	project,
	personalChat,
	activeWorkspaceId = null,
	rightPaneTab,
	onChangeTab,
	boardMembers,
	boardPosts,
	spaceRefreshToken,
	specRefreshToken = 0,
	onSelectAgentTab,
	onOpenSpace,
	onTriggerSpecSetup,
}: UnifiedProjectRightPaneProps) {
	return (
		<aside
			aria-label={project ? "Project 右侧协作与资料面板" : "资料空间面板"}
			className="hidden lg:flex w-[360px] shrink-0 border-l border-line bg-surface flex-col min-h-0 overflow-hidden"
		>
			{project && (
				<div className="px-3 py-2 border-b border-line flex items-center gap-1.5 shrink-0">
					<button
						type="button"
						className={cn(
							"border rounded-md px-2.5 py-1 text-xs cursor-pointer transition-colors",
							rightPaneTab === "activity"
								? "bg-stage border-accent-border text-ink font-semibold"
								: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
						)}
						onClick={() => onChangeTab("activity")}
					>
						协作动态
					</button>
					<button
						type="button"
						className={cn(
							"border rounded-md px-2.5 py-1 text-xs cursor-pointer transition-colors",
							rightPaneTab === "spaces"
								? "bg-stage border-accent-border text-ink font-semibold"
								: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
						)}
						onClick={() => onChangeTab("spaces")}
					>
						资料空间
					</button>
					<button
						type="button"
						className={cn(
							"border rounded-md px-2.5 py-1 text-xs cursor-pointer transition-colors",
							rightPaneTab === "specs"
								? "bg-stage border-accent-border text-ink font-semibold"
								: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
						)}
						onClick={() => onChangeTab("specs")}
					>
						Specs
					</button>
				</div>
			)}

			{!project || rightPaneTab === "spaces" ? (
				<UnifiedSpacesPane
					spaceId={project?.sharedSpaceId ?? null}
					workspaceId={personalChat?.workspaceId ?? null}
					refreshToken={spaceRefreshToken}
					onOpenFullSpace={(targetId) => onOpenSpace(targetId)}
				/>
			) : rightPaneTab === "specs" ? (
				<UnifiedSpecsPane
					projectId={project.id}
					workspaceId={activeWorkspaceId}
					refreshToken={specRefreshToken}
					onTriggerSetup={onTriggerSpecSetup}
				/>
			) : (
				<div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-4">
					<section className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between">
							<h2 className="m-0 text-xs font-semibold text-ink">活跃成员（纯观察）</h2>
							<Badge size="xs" tone="neutral">
								{boardMembers.length}
							</Badge>
						</div>
						{boardMembers.length === 0 ? (
							<p className="m-0 text-micro text-ink-muted">暂无子 Agent 实例</p>
						) : (
							boardMembers.map((member) => (
								<button
									key={member.instanceName}
									type="button"
									className="w-full text-left rounded-md border border-line bg-stage px-2.5 py-2 flex flex-col gap-1 hover:border-accent-border cursor-pointer"
									onClick={() => onSelectAgentTab(member.instanceName)}
								>
									<div className="flex items-center justify-between gap-1">
										<strong className="text-xs text-ink">@{member.instanceName}</strong>
										<Badge size="xs" tone="neutral">
											{member.profileName}
										</Badge>
									</div>
									<span className="text-micro text-ink-muted truncate">tools: {member.tools.join(", ")}</span>
								</button>
							))
						)}
					</section>

					<section className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between">
							<h2 className="m-0 text-xs font-semibold text-ink">公告板动态</h2>
							<Badge size="xs" tone="neutral">
								{boardPosts.length}
							</Badge>
						</div>
						{boardPosts.length === 0 ? (
							<p className="m-0 text-micro text-ink-muted">尚无公告板帖子</p>
						) : (
							boardPosts.map((post) => (
								<div
									key={post.id}
									className="rounded-md border border-line bg-stage px-2.5 py-2 flex flex-col gap-1"
								>
									<div className="flex items-center justify-between gap-1 text-micro">
										<button
											type="button"
											className="border-0 bg-transparent p-0 font-semibold text-accent cursor-pointer"
											onClick={() => onSelectAgentTab(post.authorName)}
										>
											#{post.postNo} @{post.authorName}
										</button>
										<span className="text-ink-muted">→ {post.mentions.map((m) => `@${m}`).join(", ")}</span>
									</div>
									<p className="m-0 text-xs text-ink whitespace-pre-wrap break-words">{post.message}</p>
								</div>
							))
						)}
					</section>
				</div>
			)}
		</aside>
	);
}
