import { type Dispatch, type SetStateAction, useEffect } from "react";
import { listSpaceDocuments, resolveChatSpaceId, type SpaceDocumentMetaDto } from "../api/space.ts";
import type { UnifiedTaskRunDto } from "../api/unified.ts";
import type { PendingDialogDto } from "../api.ts";
import { appendRunToolCard, liveRunPlaceholder, markRunStarted } from "../components/unified/unified-task-run-card.ts";
import { subscribeUnifiedSseEvents } from "./useMatterEventSync.ts";

/** Keeps the chat/project Space document index fresh for inline Space chips & TaskRun artifact links. */
export function useChatSpaceDocIndex(input: {
	sharedSpaceId: string | null;
	chatWorkspaceId: string | null;
	refreshToken: number;
	setSpaceDocs: Dispatch<SetStateAction<SpaceDocumentMetaDto[]>>;
}) {
	const { sharedSpaceId, chatWorkspaceId, refreshToken, setSpaceDocs } = input;
	useEffect(() => {
		if (!sharedSpaceId && !chatWorkspaceId) {
			setSpaceDocs([]);
			return;
		}
		let cancelled = false;
		void resolveChatSpaceId(sharedSpaceId, chatWorkspaceId)
			.then(async (spaceId) => (spaceId ? (await listSpaceDocuments(spaceId)).documents : []))
			.then((documents) => {
				if (!cancelled) setSpaceDocs(documents);
			})
			.catch(() => {
				// Best-effort index refresh; Spaces pane reports load errors directly.
			});
		return () => {
			cancelled = true;
		};
	}, [sharedSpaceId, chatWorkspaceId, refreshToken, setSpaceDocs]);
}

/** Subscribes to the `/api/events` unified SSE stream (no polling; refreshes the snapshot on reconnect). */
export function useUnifiedSseSync(input: {
	projectId: string | null;
	mainChatId: string | null;
	reload: () => Promise<void>;
	onError?: (message: string) => void;
	setIsRunning: Dispatch<SetStateAction<boolean>>;
	setRuns: Dispatch<SetStateAction<UnifiedTaskRunDto[]>>;
	setPendingDialogs: Dispatch<SetStateAction<PendingDialogDto[]>>;
	bumpSpaceRefresh: () => void;
	bumpSpecRefresh: () => void;
}) {
	const {
		projectId,
		mainChatId,
		reload,
		onError,
		setIsRunning,
		setRuns,
		setPendingDialogs,
		bumpSpaceRefresh,
		bumpSpecRefresh,
	} = input;
	useEffect(() => {
		const matchesContainer = (evtProjectId: string | null | undefined, evtChatId: string | null | undefined) => {
			if (projectId && evtProjectId === projectId) return true;
			if (mainChatId && evtChatId === mainChatId) return true;
			return false;
		};
		return subscribeUnifiedSseEvents({
			onReconnected: () => {
				void reload();
				bumpSpaceRefresh();
				bumpSpecRefresh();
			},
			onUnifiedChatStarted: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setIsRunning(true);
				setRuns((prev) => markRunStarted(prev, ev));
			},
			onUnifiedChatDelta: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setIsRunning(true);
				setRuns((prev) => {
					const idx = prev.findIndex((r) => r.id === ev.runId);
					if (idx < 0) return [...prev, liveRunPlaceholder({ ...ev, outputText: ev.delta })];
					const next = [...prev];
					const target = next[idx]!;
					next[idx] = { ...target, status: "running", outputText: `${target.outputText}${ev.delta}` };
					return next;
				});
			},
			onUnifiedChatToolCard: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setRuns((prev) => appendRunToolCard(prev, ev.runId, ev.card));
			},
			onUnifiedBoardUpdated: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				void reload();
			},
			onUnifiedChatSettled: (ev) => {
				if (!matchesContainer(ev.projectId, ev.chatId)) return;
				setIsRunning(false);
				if (ev.errorMessage) {
					onError?.(ev.errorMessage);
				}
				bumpSpecRefresh();
				void reload();
			},
			onDialogRequested: (ev) => {
				const dlg = ev.dialog as PendingDialogDto | undefined;
				if (!mainChatId || !dlg || dlg.matterId !== mainChatId) return;
				setPendingDialogs((prev) => (prev.some((d) => d.id === dlg.id) ? prev : [...prev, dlg]));
			},
			onDialogResolved: (ev) => {
				if (!mainChatId || ev.matterId !== mainChatId) return;
				setPendingDialogs((prev) => prev.filter((d) => d.id !== ev.dialogId));
			},
			onSpaceUpdated: () => {
				bumpSpaceRefresh();
			},
		});
	}, [
		projectId,
		mainChatId,
		reload,
		onError,
		setIsRunning,
		setRuns,
		setPendingDialogs,
		bumpSpaceRefresh,
		bumpSpecRefresh,
	]);
}
