import { useCallback, useEffect, useRef, useState } from "react";
import {
	type BoardPostDto,
	type CreateBoardPostInput,
	createBoardPost,
	fetchBoardPost,
	fetchMatterBoard,
	fetchMatterEvents,
	type MatterBoardSnapshotDto,
	type MatterCollaborationMode,
	type MatterEventDto,
	type MatterEventType,
	type UpdateBoardMemberControlInput,
	updateBoardMemberControl,
} from "../api.ts";
import { applyBoardMemberUpdatedEvent, applyBoardPostCreatedEvent } from "./board-event-projection.ts";
import { subscribeBoardSseEvents } from "./useMatterEventSync.ts";

export {
	applyBoardMemberUpdatedEvent,
	applyBoardPostCreatedEvent,
	formatBoardEventPayload,
} from "./board-event-projection.ts";
export {
	type BoardMentionGraph,
	type BoardMentionGraphEdge,
	type BoardMentionGraphNode,
	buildBoardMentionGraph,
} from "./board-mention-graph.ts";
export {
	type BoardMemberGroup,
	type BoardStatusSummary,
	buildActiveMentionCandidates,
	canSwapBoardMemberModel,
	filterBoardPosts,
	filterVisibleBoardMembers,
	groupBoardMembers,
	summarizeBoardStatus,
} from "./board-view-model.ts";

interface UseMatterBoardParams {
	matterId: string | null;
	collaborationMode: MatterCollaborationMode | undefined;
	paneOpen: boolean;
	eventsTabActive: boolean;
	eventFilterAgentId: string;
	eventFilterType: MatterEventType | "all";
}

/** Manages lazy-loaded board snapshot, on-demand post bodies, cursor-paginated events, and SSE incremental sync. */
export function useMatterBoard({
	matterId,
	collaborationMode,
	paneOpen,
	eventsTabActive,
	eventFilterAgentId,
	eventFilterType,
}: UseMatterBoardParams) {
	const [snapshot, setSnapshot] = useState<MatterBoardSnapshotDto | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const [postBodiesByNo, setPostBodiesByNo] = useState<Record<number, BoardPostDto>>({});
	const [loadingPostNos, setLoadingPostNos] = useState<Record<number, boolean>>({});
	const [postBodyErrors, setPostBodyErrors] = useState<Record<number, string>>({});

	const [events, setEvents] = useState<MatterEventDto[]>([]);
	const [eventsCursor, setEventsCursor] = useState<string | null>(null);
	const [eventsHasMore, setEventsHasMore] = useState(false);
	const [eventsLoading, setEventsLoading] = useState(false);
	const [eventsError, setEventsError] = useState<string | null>(null);

	const snapshotRef = useRef(snapshot);
	snapshotRef.current = snapshot;
	const matterIdRef = useRef<string | null>(matterId);
	matterIdRef.current = matterId;
	const eventsTabActiveRef = useRef(eventsTabActive);
	eventsTabActiveRef.current = eventsTabActive;
	const eventFilterRef = useRef({ agentId: eventFilterAgentId, eventType: eventFilterType });
	eventFilterRef.current = { agentId: eventFilterAgentId, eventType: eventFilterType };

	const updateSnapshot = useCallback(
		(update: (current: MatterBoardSnapshotDto | null) => MatterBoardSnapshotDto | null) => {
			const current = snapshotRef.current;
			const next = update(current);
			if (next === current) return next;
			snapshotRef.current = next;
			setSnapshot(next);
			return next;
		},
		[],
	);

	const shouldLoadBoard = Boolean(matterId && (collaborationMode === "board" || paneOpen));

	const refreshBoard = useCallback(async () => {
		const targetId = matterIdRef.current;
		if (!targetId) return;
		setLoading(true);
		setError(null);
		try {
			const data = await fetchMatterBoard(targetId, { order: "asc" });
			if (matterIdRef.current !== targetId) return;
			updateSnapshot(() => data);
		} catch (err: unknown) {
			if (matterIdRef.current !== targetId) return;
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			if (matterIdRef.current === targetId) setLoading(false);
		}
	}, [updateSnapshot]);

	// Reset state whenever the active matter changes.
	useEffect(() => {
		updateSnapshot(() => null);
		setError(null);
		setPostBodiesByNo({});
		setLoadingPostNos({});
		setPostBodyErrors({});
		setEvents([]);
		setEventsCursor(null);
		setEventsHasMore(false);
		setEventsError(null);
	}, [matterId, updateSnapshot]);

	// Fetch board snapshot when matter is in board mode or user opens the board pane.
	useEffect(() => {
		if (!shouldLoadBoard) return;
		void refreshBoard();
	}, [shouldLoadBoard, matterId, refreshBoard]);

	const loadEventsPage = useCallback(async (mode: "reset" | "more", cursorOverride?: string | null) => {
		const targetId = matterIdRef.current;
		if (!targetId) return;
		setEventsLoading(true);
		setEventsError(null);
		try {
			const { agentId, eventType } = eventFilterRef.current;
			const page = await fetchMatterEvents(targetId, {
				limit: 30,
				order: "desc",
				...(mode === "more" && cursorOverride ? { cursor: cursorOverride } : {}),
				...(agentId ? { agentId } : {}),
				...(eventType !== "all" ? { eventType } : {}),
			});
			if (matterIdRef.current !== targetId) return;
			setEvents((prev) => (mode === "reset" ? page.events : [...prev, ...page.events]));
			setEventsCursor(page.nextCursor);
			setEventsHasMore(page.hasMore);
		} catch (err: unknown) {
			if (matterIdRef.current !== targetId) return;
			setEventsError(err instanceof Error ? err.message : String(err));
		} finally {
			if (matterIdRef.current === targetId) setEventsLoading(false);
		}
	}, []);

	// Lazy-load events only when the Events tab is open, or filters change while open.
	useEffect(() => {
		if (!matterId || !paneOpen || !eventsTabActive) return;
		void loadEventsPage("reset");
	}, [matterId, paneOpen, eventsTabActive, eventFilterAgentId, eventFilterType, loadEventsPage]);

	const loadMoreEvents = useCallback(async () => {
		if (!eventsHasMore || !eventsCursor || eventsLoading) return;
		await loadEventsPage("more", eventsCursor);
	}, [eventsCursor, eventsHasMore, eventsLoading, loadEventsPage]);

	// Subscribe to board SSE events via the shared EventSource in useMatterEventSync.
	useEffect(() => {
		if (!shouldLoadBoard || !matterId) return;
		return subscribeBoardSseEvents({
			onCollaborationUpdated: (updatedMatterId) => {
				if (updatedMatterId === matterIdRef.current) void refreshBoard();
			},
			onBoardPostCreated: (data) => {
				if (data.matterId !== matterIdRef.current) return;
				updateSnapshot((prev) => applyBoardPostCreatedEvent(prev, data));
				if (data.kind === "verify_pass" || data.kind === "verify_rework" || data.kind === "handoff") {
					void fetchBoardPost(data.matterId, data.postNo)
						.then(({ post }) => {
							if (data.matterId !== matterIdRef.current) return;
							updateSnapshot((prev) =>
								prev && prev.matterId === data.matterId
									? { ...prev, posts: prev.posts.map((item) => (item.postNo === post.postNo ? post : item)) }
									: prev,
							);
						})
						.catch(() => {});
				}
			},
			onBoardMemberUpdated: (data) => {
				if (data.matterId !== matterIdRef.current) return;
				const result = applyBoardMemberUpdatedEvent(snapshotRef.current, data);
				updateSnapshot(() => result.snapshot);
				if (result.needsRefresh) {
					void refreshBoard();
				}
			},
			onMatterEventAppended: (data) => {
				if (data.matterId !== matterIdRef.current) return;
				if (eventsTabActiveRef.current) {
					void loadEventsPage("reset");
				}
			},
		});
	}, [shouldLoadBoard, matterId, refreshBoard, loadEventsPage, updateSnapshot]);

	const loadPostBody = useCallback(
		async (postNo: number): Promise<BoardPostDto | null> => {
			const targetId = matterIdRef.current;
			if (!targetId) return null;
			if (postBodiesByNo[postNo]) return postBodiesByNo[postNo]!;
			setLoadingPostNos((prev) => ({ ...prev, [postNo]: true }));
			setPostBodyErrors((prev) => {
				if (!prev[postNo]) return prev;
				const next = { ...prev };
				delete next[postNo];
				return next;
			});
			try {
				const { post } = await fetchBoardPost(targetId, postNo);
				if (matterIdRef.current !== targetId) return null;
				setPostBodiesByNo((prev) => ({ ...prev, [postNo]: post }));
				return post;
			} catch (err: unknown) {
				if (matterIdRef.current === targetId) {
					setPostBodyErrors((prev) => ({
						...prev,
						[postNo]: err instanceof Error ? err.message : String(err),
					}));
				}
				return null;
			} finally {
				if (matterIdRef.current === targetId) {
					setLoadingPostNos((prev) => {
						const next = { ...prev };
						delete next[postNo];
						return next;
					});
				}
			}
		},
		[postBodiesByNo],
	);

	const submitPost = useCallback(
		async (input: CreateBoardPostInput & { autoResume?: boolean }) => {
			const targetId = matterIdRef.current;
			if (!targetId) throw new Error("未选择事项");
			const { post } = await createBoardPost(targetId, input);
			if (matterIdRef.current === targetId) {
				setPostBodiesByNo((prev) => ({ ...prev, [post.postNo]: post }));
				updateSnapshot((prev) => {
					if (!prev || prev.matterId !== targetId) return prev;
					if (prev.posts.some((item) => item.postNo === post.postNo)) return prev;
					const { body, ...summary } = post;
					return {
						...prev,
						posts: [...prev.posts, { ...summary, hasBody: Boolean(body.trim()) }].sort(
							(a, b) => a.postNo - b.postNo,
						),
						latestPostNo: Math.max(prev.latestPostNo, post.postNo),
					};
				});
			}
			return post;
		},
		[updateSnapshot],
	);

	const controlMember = useCallback(
		async (agentId: string, input: UpdateBoardMemberControlInput) => {
			const targetId = matterIdRef.current;
			if (!targetId) throw new Error("未选择事项");
			const { member } = await updateBoardMemberControl(targetId, agentId, input);
			if (matterIdRef.current === targetId) {
				updateSnapshot((prev) => {
					if (!prev || prev.matterId !== targetId) return prev;
					const idx = prev.members.findIndex((item) => item.agentId === member.agentId);
					if (idx === -1) return { ...prev, members: [...prev.members, member] };
					const members = prev.members.slice();
					members[idx] = member;
					return { ...prev, members };
				});
			}
			return member;
		},
		[updateSnapshot],
	);

	return {
		snapshot,
		loading,
		error,
		refreshBoard,
		postBodiesByNo,
		loadingPostNos,
		postBodyErrors,
		loadPostBody,
		submitPost,
		controlMember,
		events,
		eventsHasMore,
		eventsLoading,
		eventsError,
		refreshEvents: () => void loadEventsPage("reset"),
		loadMoreEvents,
	};
}
