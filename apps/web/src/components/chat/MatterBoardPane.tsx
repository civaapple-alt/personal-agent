import { useEffect, useMemo, useRef, useState } from "react";
import type {
	BoardMemberDto,
	BoardPostDto,
	BoardPostKind,
	CreateBoardPostInput,
	MatterBoardSnapshotDto,
	MatterCollaborationMode,
	MatterEventDto,
	MatterEventType,
	MatterMessageDto,
	MatterProgressDto,
	UpdateBoardMemberControlInput,
} from "../../api.ts";
import {
	buildActiveMentionCandidates,
	filterBoardPosts,
	filterVisibleBoardMembers,
	groupBoardMembers,
	summarizeBoardStatus,
} from "../../hooks/useMatterBoard.ts";
import { useMatterModelRuns } from "../../hooks/useMatterModelRuns.ts";
import { Badge, type BadgeTone, Banner, Button, type TabItem, Tabs } from "../../primitives/index.ts";
import { buildBoardKindFilters } from "../../utils/boardPostLabels.ts";
import {
	type BoardRoundFilterId,
	buildBoardRoundOptions,
	describeTurn,
	matchesBoardRound,
} from "../../utils/boardRounds.ts";
import type { MatterParticipant } from "../../utils/matterParticipants.ts";
import {
	buildNextConfigurationRow,
	buildTurnLabelResolver,
	indexNextConfigurations,
	type ModelRunSummary,
	type NextConfigurationRow,
	summarizeOwnerModelRuns,
} from "../../utils/modelRuns.ts";
import { useModelCatalog } from "../ModelPicker.tsx";
import { BoardActivityTab } from "./BoardActivityTab.tsx";
import { BoardEventsTab } from "./BoardEventsTab.tsx";
import { BoardMentionGraph } from "./BoardMentionGraph.tsx";
import { BoardPostsTab } from "./BoardPostsTab.tsx";
import { CollaborationOverview } from "./CollaborationOverview.tsx";

function formatTime(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export type BoardPaneTab = "members" | "board" | "graph" | "events";

/**
 * A chat-stream entry asking the board tab to show one conversation round: the round becomes the active
 * filter (so every post of that round stays visible) and the target post is highlighted inside it.
 */
export type BoardPaneFocus =
	| { kind: "round"; turnId: string; postNo: number | null; nonce: number }
	| { kind: "unconfirmed"; nonce: number };

interface MatterBoardPaneProps {
	matterId: string;
	matterTitle: string;
	collaborationMode: MatterCollaborationMode;
	canControlMembers: boolean;
	canPostToBoard: boolean;
	snapshot: MatterBoardSnapshotDto | null;
	/** Lead-mode participant projection; Board mode renders the live board members instead. */
	participants: readonly MatterParticipant[];
	pendingDecisions: readonly { id: string; label: string }[];
	onOpenDecision: (id: string) => void;
	activeProgress: MatterProgressDto | null;
	/** User turns feed the board tab's conversation-round filter. */
	userMessages: readonly MatterMessageDto[];
	/**
	 * Last chat-stream jump: it selects a conversation round and highlights one post in it. Switching tabs
	 * leaves it untouched, so the board tab keeps the round the user arrived from until the next jump.
	 */
	focus: BoardPaneFocus | null;
	/** Conversation turn currently running, so a matching model record can say 「本轮实际」. */
	activeTurnId: string | null;
	/** `matter.modelSelection` identity; a change re-resolves next execution + source. */
	matterModelKey: string | null;
	loading: boolean;
	error: string | null;
	activeTab: BoardPaneTab;
	onSelectTab: (tab: BoardPaneTab) => void;
	onClose: () => void;
	onRefreshBoard: () => void;
	postBodiesByNo: Record<number, BoardPostDto>;
	loadingPostNos: Record<number, boolean>;
	postBodyErrors: Record<number, string>;
	onLoadPostBody: (postNo: number) => Promise<BoardPostDto | null>;
	onSubmitPost: (input: CreateBoardPostInput) => Promise<BoardPostDto>;
	onControlMember: (agentId: string, input: UpdateBoardMemberControlInput) => Promise<BoardMemberDto>;
	events: MatterEventDto[];
	eventsHasMore: boolean;
	eventsLoading: boolean;
	eventsError: string | null;
	eventFilterAgentId: string;
	eventFilterType: MatterEventType | "all";
	onChangeEventFilterAgentId: (agentId: string) => void;
	onChangeEventFilterType: (eventType: MatterEventType | "all") => void;
	onRefreshEvents: () => void;
	onLoadMoreEvents: () => void;
	onNotice?: (message: string) => void;
}

function summaryBadgeTone(tone: "working" | "blocked" | "idle"): BadgeTone {
	if (tone === "working") return "success";
	if (tone === "blocked") return "warn";
	return "neutral";
}

/** Right-side split pane for matter collaboration: participants, board posts, graph, and events. */
export function MatterBoardPane({
	matterId,
	matterTitle,
	collaborationMode,
	canPostToBoard,
	snapshot,
	participants,
	pendingDecisions,
	onOpenDecision,
	activeProgress,
	userMessages,
	focus,
	activeTurnId,
	matterModelKey,
	loading,
	error,
	activeTab,
	onSelectTab,
	onClose,
	onRefreshBoard,
	postBodiesByNo,
	loadingPostNos,
	postBodyErrors,
	onLoadPostBody,
	onSubmitPost,
	events,
	eventsHasMore,
	eventsLoading,
	eventsError,
	eventFilterAgentId,
	eventFilterType,
	onChangeEventFilterAgentId,
	onChangeEventFilterType,
	onRefreshEvents,
	onLoadMoreEvents,
	onNotice,
}: MatterBoardPaneProps) {
	const { catalog } = useModelCatalog();
	const [postQuery, setPostQuery] = useState("");
	const [postKindFilterId, setPostKindFilterId] = useState<string>("all");
	const [boardRoundFilter, setBoardRoundFilter] = useState<BoardRoundFilterId>("all");
	const [focusedPostNo, setFocusedPostNo] = useState<number | null>(null);
	const [expandedPostNos, setExpandedPostNos] = useState<Record<number, boolean>>({});
	const [hideInactive, setHideInactive] = useState(false);
	const [showRetiredGroup, setShowRetiredGroup] = useState(false);

	// Board direct-post composer state
	const [composeKind, setComposeKind] = useState<BoardPostKind>("clarification");
	const [composeMentions, setComposeMentions] = useState<string[]>([]);
	const [composeSummary, setComposeSummary] = useState("");
	const [composeBody, setComposeBody] = useState("");
	const [composeShowBody, setComposeShowBody] = useState(false);
	const [composeSubmitting, setComposeSubmitting] = useState(false);
	const [composeError, setComposeError] = useState<string | null>(null);

	const members = snapshot?.members ?? [];
	const posts = snapshot?.posts ?? [];
	const isBoardMode = collaborationMode === "board";
	const retiredCount = useMemo(() => members.filter((member) => member.status === "retired").length, [members]);
	const activeMemberCount = members.length - retiredCount;
	const visibleMembers = useMemo(() => filterVisibleBoardMembers(members, { hideInactive }), [members, hideInactive]);
	const statusSummary = useMemo(() => summarizeBoardStatus(members, posts.length), [members, posts.length]);
	const { coordinator, groups } = useMemo(() => groupBoardMembers(visibleMembers), [visibleMembers]);
	// Chips are derived from the cards on screen; a stale selection (e.g. a chip whose records were
	// filtered out) falls back to 「全部」 instead of keeping an invisible filter.
	const kindFilters = useMemo(() => buildBoardKindFilters(posts, collaborationMode), [posts, collaborationMode]);
	const activeKindFilter = kindFilters.find((filter) => filter.id === postKindFilterId) ?? kindFilters[0]!;
	const roundOptions = useMemo(
		() => buildBoardRoundOptions(userMessages, posts, boardRoundFilter),
		[userMessages, posts, boardRoundFilter],
	);
	const roundPosts = useMemo(
		() => posts.filter((post) => matchesBoardRound(post, boardRoundFilter)),
		[posts, boardRoundFilter],
	);
	const filteredPosts = useMemo(
		() =>
			filterBoardPosts(posts, {
				query: postQuery,
				kind: activeKindFilter.kind,
				source: activeKindFilter.source,
				round: boardRoundFilter,
			}),
		[posts, postQuery, activeKindFilter, boardRoundFilter],
	);

	// A chat-stream jump selects the conversation round it came from and clears filters that would hide
	// its records (kind chip, text search), then highlights the target post inside that round.
	useEffect(() => {
		if (!focus) return;
		setPostKindFilterId("all");
		setPostQuery("");
		if (focus.kind === "unconfirmed") {
			setBoardRoundFilter("unconfirmed");
			setFocusedPostNo(null);
			return;
		}
		setBoardRoundFilter(`turn:${focus.turnId}`);
		setFocusedPostNo(focus.postNo);
	}, [focus]);

	const mentionCandidates = useMemo(() => buildActiveMentionCandidates(members), [members]);
	// The graph root is the matter's real lead in Lead mode; Board mode keeps its own coordinator rows.
	const leadParticipant = participants.find((participant) => participant.kind === "lead") ?? null;
	const graphParticipants = useMemo(
		() =>
			isBoardMode
				? []
				: participants
						.filter((participant) => participant.kind !== "human")
						.map((participant) => ({
							agentId: participant.id,
							displayName: participant.name,
							active: participant.turn.status === "running",
						})),
		[isBoardMode, participants],
	);
	const graphLead = leadParticipant
		? {
				agentId: leadParticipant.id,
				displayName: leadParticipant.name,
				status: leadParticipant.turn.status === "running" ? ("active" as const) : ("waiting" as const),
			}
		: null;
	const modelRuns = useMatterModelRuns(matterId, { enabled: true });
	// A finished turn leaves a new `runtime_ready` record behind; refresh when the running turn changes and
	// skip the mount so the hook's own initial load is not duplicated.
	const modelRunsRefresh = modelRuns.refresh;
	const lastTurnRef = useRef<string | null>(activeTurnId);
	useEffect(() => {
		if (lastTurnRef.current === activeTurnId) return;
		lastTurnRef.current = activeTurnId;
		modelRunsRefresh();
	}, [activeTurnId, modelRunsRefresh]);
	const nextByOwner = useMemo(() => indexNextConfigurations(modelRuns.next), [modelRuns.next]);
	// Next configuration follows matter/org/platform/catalog edits; recorded history is never rewritten.
	const lastMatterModelKey = useRef<string | null>(matterModelKey);
	useEffect(() => {
		if (lastMatterModelKey.current === matterModelKey) return;
		lastMatterModelKey.current = matterModelKey;
		modelRunsRefresh();
	}, [matterModelKey, modelRunsRefresh]);
	const catalogIdentity = catalog ?? null;
	const lastCatalog = useRef(catalogIdentity);
	useEffect(() => {
		if (lastCatalog.current === catalogIdentity) return;
		lastCatalog.current = catalogIdentity;
		modelRunsRefresh();
	}, [catalogIdentity, modelRunsRefresh]);
	const turnLabel = useMemo(
		() => buildTurnLabelResolver(userMessages, (message) => describeTurn(message)),
		[userMessages],
	);
	const modelSummary = (
		ownerKind: "board" | "member",
		ownerId: string,
		kind: MatterParticipant["kind"] | null,
	): ModelRunSummary | null =>
		kind === "human"
			? null
			: summarizeOwnerModelRuns({ ownerKind, ownerId, runs: modelRuns.runs, activeTurnId, turnLabel });
	const nextRow = (
		ownerKind: "board" | "member",
		ownerId: string,
		kind: MatterParticipant["kind"] | null,
	): NextConfigurationRow | null => {
		if (kind === "human") return null;
		const summary = modelSummary(ownerKind, ownerId, kind);
		const latest = summary ? summary.latest : null;
		return buildNextConfigurationRow(nextByOwner.get(`${ownerKind}:${ownerId}`), latest);
	};

	const tabItems = useMemo<TabItem[]>(
		() => [
			{
				id: "members",
				label: isBoardMode ? (
					retiredCount > 0 ? (
						<span className="inline-flex items-center gap-1.5">
							<span>成员</span>
							<span className="px-1.5 py-0.5 text-micro rounded-pill bg-subtle text-ink-muted leading-none tabular-nums">
								{activeMemberCount}/{members.length}
							</span>
						</span>
					) : (
						"成员"
					)
				) : (
					"参与者"
				),
				count: isBoardMode ? (retiredCount > 0 ? undefined : members.length) : participants.length,
			},
			{ id: "board", label: "公告板", count: posts.length },
			{ id: "graph", label: "关系图" },
			{ id: "events", label: "事件轨迹" },
		],
		[activeMemberCount, isBoardMode, members.length, participants.length, posts.length, retiredCount],
	);

	const handleTogglePostBody = async (postNo: number) => {
		const isOpen = Boolean(expandedPostNos[postNo]);
		if (isOpen) {
			setExpandedPostNos((prev) => ({ ...prev, [postNo]: false }));
			return;
		}
		setExpandedPostNos((prev) => ({ ...prev, [postNo]: true }));
		if (!postBodiesByNo[postNo]) {
			await onLoadPostBody(postNo);
		}
	};

	const handleToggleMention = (agentId: string) => {
		setComposeMentions((prev) =>
			prev.includes(agentId) ? prev.filter((item) => item !== agentId) : [...prev, agentId],
		);
	};

	const handleSubmitBoardPost = async () => {
		const summary = composeSummary.trim();
		const body = composeBody.trim();
		if ((!summary && !body) || composeSubmitting) return;
		setComposeSubmitting(true);
		setComposeError(null);
		try {
			await onSubmitPost({
				kind: composeKind,
				mentions: composeMentions,
				summary: summary || body.slice(0, 140),
				body: body || undefined,
			});
			setComposeSummary("");
			setComposeBody("");
			setComposeShowBody(false);
			onNotice?.("已发布公告板帖子");
		} catch (err: unknown) {
			setComposeError(err instanceof Error ? err.message : String(err));
		} finally {
			setComposeSubmitting(false);
		}
	};

	return (
		<aside aria-label="团队公告板面板" className="flex flex-col min-w-0 min-h-0 h-full bg-stage overflow-hidden">
			<header className="flex items-start justify-between gap-2.5 px-3.5 pt-3 pb-2.5 border-b border-line bg-stage shrink-0">
				<div className="flex flex-col gap-0.5 min-w-0">
					<div className="flex items-center gap-2 flex-wrap">
						<h2 className="m-0 text-md font-semibold text-ink leading-snug">团队公告板</h2>
						<Badge
							tone={collaborationMode === "board" ? summaryBadgeTone(statusSummary.tone) : "neutral"}
							dot
							size="xs"
						>
							{collaborationMode === "board" ? statusSummary.label : "Lead · 协作记录"}
						</Badge>
					</div>
					<span className="text-xs text-ink-muted truncate" title={matterTitle}>
						{collaborationMode === "board" ? "Board 异步协作" : "Lead 模式 · 协作记录"} · {matterTitle}
					</span>
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					<Button variant="secondary" size="xs" disabled={loading} onClick={onRefreshBoard}>
						{loading ? "刷新中…" : "刷新"}
					</Button>
					<Button variant="inline" size="xs" onClick={onClose}>
						关闭
					</Button>
				</div>
			</header>

			<Tabs
				items={tabItems}
				value={activeTab}
				onChange={(tabId) => onSelectTab(tabId as BoardPaneTab)}
				variant="underline"
				size="sm"
				ariaLabel="看板视图"
				className="px-3 bg-surface shrink-0"
			/>

			{error && (
				<div className="px-3.5 pt-2.5 shrink-0">
					<Banner
						tone="danger"
						actions={
							<Button variant="inline" size="xs" onClick={onRefreshBoard}>
								重试
							</Button>
						}
					>
						加载看板失败：{error}
					</Banner>
				</div>
			)}

			<div className="flex-1 min-h-0 overflow-y-auto px-3.5 pt-3 pb-4 flex flex-col gap-3">
				{activeTab === "members" && (
					<CollaborationOverview
						userMessages={userMessages}
						activeTurnId={activeTurnId}
						activeProgress={activeProgress}
						members={members}
						participants={participants}
						posts={posts}
						isBoardMode={isBoardMode}
						pendingDecisions={pendingDecisions}
						onOpenDecision={onOpenDecision}
						onOpenPost={(postNo) => {
							setPostKindFilterId("all");
							setBoardRoundFilter("all");
							setPostQuery(`#${postNo}`);
							onSelectTab("board");
						}}
					/>
				)}
				{activeTab === "members" && (
					<BoardActivityTab
						matterId={matterId}
						isBoardMode={isBoardMode}
						coordinator={coordinator}
						groups={groups}
						participants={participants}
						posts={posts}
						activeMemberCount={activeMemberCount}
						retiredCount={retiredCount}
						hideInactive={hideInactive}
						showRetiredGroup={showRetiredGroup}
						modelSummaryForMember={(member) => modelSummary("board", member.agentId, null)}
						nextConfigForMember={(member) => nextRow("board", member.agentId, null)}
						modelSummaryForParticipant={(participant) => modelSummary("member", participant.id, participant.kind)}
						nextConfigForParticipant={(participant) => nextRow("member", participant.id, participant.kind)}
						modelRunsLoading={modelRuns.loading}
						modelRunsError={modelRuns.error}
						modelRunsTruncated={modelRuns.truncated}
						onToggleHideInactive={() => setHideInactive((prev) => !prev)}
						onToggleRetiredGroup={() => setShowRetiredGroup((prev) => !prev)}
						onOpenBoardTab={() => onSelectTab("board")}
						onOpenPost={(postNo) => {
							setPostKindFilterId("all");
							setPostQuery(`#${postNo}`);
							onSelectTab("board");
						}}
					/>
				)}

				{activeTab === "board" && (
					<BoardPostsTab
						collaborationMode={collaborationMode}
						totalPostCount={posts.length}
						filteredPosts={filteredPosts}
						postQuery={postQuery}
						onPostQueryChange={setPostQuery}
						postKindFilter={activeKindFilter.id}
						onPostKindFilterChange={setPostKindFilterId}
						kindFilters={kindFilters}
						boardRoundFilter={boardRoundFilter}
						onBoardRoundFilterChange={(round) => {
							setBoardRoundFilter(round);
							setFocusedPostNo(null);
						}}
						roundOptions={roundOptions}
						focusedPostNo={focusedPostNo}
						expandedPostNos={expandedPostNos}
						postBodiesByNo={postBodiesByNo}
						loadingPostNos={loadingPostNos}
						postBodyErrors={postBodyErrors}
						onTogglePostBody={(postNo) => void handleTogglePostBody(postNo)}
						canPostToBoard={canPostToBoard}
						composeKind={composeKind}
						onComposeKindChange={setComposeKind}
						mentionCandidates={mentionCandidates}
						composeMentions={composeMentions}
						onToggleMention={handleToggleMention}
						composeSummary={composeSummary}
						onComposeSummaryChange={setComposeSummary}
						composeBody={composeBody}
						onComposeBodyChange={setComposeBody}
						composeShowBody={composeShowBody}
						onToggleComposeShowBody={() => setComposeShowBody((prev) => !prev)}
						composeSubmitting={composeSubmitting}
						composeError={composeError}
						onSubmitBoardPost={() => void handleSubmitBoardPost()}
						formatTime={formatTime}
					/>
				)}

				{activeTab === "graph" && (
					<BoardMentionGraph
						members={members}
						posts={roundPosts}
						roundFilter={boardRoundFilter}
						roundOptions={roundOptions}
						onRoundFilterChange={setBoardRoundFilter}
						hideInactive={hideInactive}
						omitVirtualCoordinator={!isBoardMode}
						lead={graphLead}
						participants={graphParticipants}
						onToggleHideInactive={() => setHideInactive((prev) => !prev)}
						onSelectAgent={(agentId) => {
							setPostKindFilterId("all");
							setPostQuery(`@${agentId}`);
							onSelectTab("board");
						}}
					/>
				)}

				{activeTab === "events" && (
					<BoardEventsTab
						events={events}
						eventsHasMore={eventsHasMore}
						eventsLoading={eventsLoading}
						eventsError={eventsError}
						members={members}
						eventFilterAgentId={eventFilterAgentId}
						eventFilterType={eventFilterType}
						onChangeEventFilterAgentId={onChangeEventFilterAgentId}
						onChangeEventFilterType={onChangeEventFilterType}
						onRefreshEvents={onRefreshEvents}
						onLoadMoreEvents={onLoadMoreEvents}
						formatTime={formatTime}
					/>
				)}
			</div>
		</aside>
	);
}
