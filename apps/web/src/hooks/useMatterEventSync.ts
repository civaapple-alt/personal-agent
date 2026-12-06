import { SSE_SYNC_EVENT_NAMES, type SseEventPayloadMap } from "@pa/contracts/sse-events";
import { useEffect } from "react";
import { fetchAuthSession, resolveApiUrl } from "../api.ts";
import { queryKeys, workbenchQueryClient } from "../queries/index.ts";

export interface UnifiedSseSubscriber {
	onReconnected?: () => void;
	onUnifiedChatStarted?: (event: SseEventPayloadMap["unified_chat_started"]) => void;
	onUnifiedChatDelta?: (event: SseEventPayloadMap["unified_chat_delta"]) => void;
	onUnifiedChatToolCard?: (event: SseEventPayloadMap["unified_chat_tool_card"]) => void;
	onUnifiedBoardUpdated?: (event: SseEventPayloadMap["unified_board_updated"]) => void;
	onUnifiedChatSettled?: (event: SseEventPayloadMap["unified_chat_settled"]) => void;
	onDialogRequested?: (event: SseEventPayloadMap["dialog_requested"]) => void;
	onDialogResolved?: (event: SseEventPayloadMap["dialog_resolved"]) => void;
	onSpaceUpdated?: () => void;
}

const unifiedSseSubscribers = new Set<UnifiedSseSubscriber>();

/** Subscribes a caller to unified chat/board/dialog/space SSE events over the single `/api/events` stream. */
export function subscribeUnifiedSseEvents(subscriber: UnifiedSseSubscriber): () => void {
	unifiedSseSubscribers.add(subscriber);
	return () => {
		unifiedSseSubscribers.delete(subscriber);
	};
}

interface UseMatterEventSyncParams {
	authStatus: "checking" | "authenticated" | "unauthenticated";
	setPermissionRequired: React.Dispatch<React.SetStateAction<boolean>>;
	refreshBootstrap: () => Promise<void>;
	applyRevokedSession: (message?: string) => void;
}

/** Subscribes to `/api/events` SSE notifications, dispatches unified chat/board/dialog/space updates, and handles auth revocation. */
export function useMatterEventSync({
	authStatus,
	setPermissionRequired,
	refreshBootstrap,
	applyRevokedSession,
}: UseMatterEventSyncParams) {
	useEffect(() => {
		if (authStatus !== "authenticated") return;

		const es = new EventSource(resolveApiUrl("/api/events"));
		let hasConnected = false;
		es.addEventListener("connected", () => {
			if (hasConnected) {
				void refreshBootstrap();
				void workbenchQueryClient.invalidateQueries();
				for (const sub of unifiedSseSubscribers) sub.onReconnected?.();
			}
			hasConnected = true;
		});

		const invalidateDomainQueries = (evtName: string) => {
			if (evtName === "space_updated" || evtName === "space_page_updated") {
				void workbenchQueryClient.invalidateQueries({ queryKey: queryKeys.spaces.all });
				return;
			}
			if (evtName === "workspace_updated") {
				void workbenchQueryClient.invalidateQueries({ queryKey: queryKeys.workspaces.all });
				return;
			}
			if (evtName === "organization_updated") {
				void workbenchQueryClient.invalidateQueries({ queryKey: queryKeys.organizations.all });
			}
		};
		for (const evtName of SSE_SYNC_EVENT_NAMES) {
			es.addEventListener(evtName, (ev) => {
				void refreshBootstrap();
				invalidateDomainQueries(evtName);
				if (evtName === "space_updated" || evtName === "space_page_updated") {
					for (const sub of unifiedSseSubscribers) sub.onSpaceUpdated?.();
				} else if (evtName === "dialog_requested") {
					try {
						const data = JSON.parse((ev as MessageEvent).data) as SseEventPayloadMap["dialog_requested"];
						for (const sub of unifiedSseSubscribers) sub.onDialogRequested?.(data);
					} catch {
						// Ignore malformed event payloads.
					}
				} else if (evtName === "dialog_resolved") {
					try {
						const data = JSON.parse((ev as MessageEvent).data) as SseEventPayloadMap["dialog_resolved"];
						for (const sub of unifiedSseSubscribers) sub.onDialogResolved?.(data);
					} catch {
						// Ignore malformed event payloads.
					}
				}
			});
		}
		es.addEventListener("unified_chat_started", (ev) => {
			try {
				const data = JSON.parse((ev as MessageEvent).data) as SseEventPayloadMap["unified_chat_started"];
				for (const sub of unifiedSseSubscribers) sub.onUnifiedChatStarted?.(data);
			} catch {
				// Ignore malformed event payloads.
			}
		});
		es.addEventListener("unified_chat_delta", (ev) => {
			try {
				const data = JSON.parse((ev as MessageEvent).data) as SseEventPayloadMap["unified_chat_delta"];
				for (const sub of unifiedSseSubscribers) sub.onUnifiedChatDelta?.(data);
			} catch {
				// Ignore malformed event payloads.
			}
		});
		es.addEventListener("unified_chat_tool_card", (ev) => {
			try {
				const data = JSON.parse((ev as MessageEvent).data) as SseEventPayloadMap["unified_chat_tool_card"];
				for (const sub of unifiedSseSubscribers) sub.onUnifiedChatToolCard?.(data);
			} catch {
				// Ignore malformed event payloads.
			}
		});
		es.addEventListener("unified_board_updated", (ev) => {
			try {
				const data = JSON.parse((ev as MessageEvent).data) as SseEventPayloadMap["unified_board_updated"];
				for (const sub of unifiedSseSubscribers) sub.onUnifiedBoardUpdated?.(data);
			} catch {
				// Ignore malformed event payloads.
			}
		});
		es.addEventListener("unified_chat_settled", (ev) => {
			try {
				const data = JSON.parse((ev as MessageEvent).data) as SseEventPayloadMap["unified_chat_settled"];
				for (const sub of unifiedSseSubscribers) sub.onUnifiedChatSettled?.(data);
			} catch {
				// Ignore malformed event payloads.
			}
		});
		es.addEventListener("auth_revoked", () => {
			es.close();
			applyRevokedSession("当前账号会话已失效，请重新登录或联系管理员");
		});
		es.onerror = () => {
			if (es.readyState === EventSource.CLOSED) {
				void fetchAuthSession()
					.then((session) => {
						setPermissionRequired(session.permissionRequired);
						if (!session.authenticated) {
							applyRevokedSession("当前访问凭证已失效，请使用新的邀请链接或口令重新进入");
						}
					})
					.catch(() => {});
			}
		};
		return () => es.close();
	}, [authStatus, setPermissionRequired, refreshBootstrap, applyRevokedSession]);
}
