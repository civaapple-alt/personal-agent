import { useCallback, useEffect, useRef, useState } from "react";
import type { MatterEventType, MatterMessageDto } from "../api.ts";
import type { BoardPaneFocus, BoardPaneTab } from "../components/chat/MatterBoardPane.tsx";
import { locateDelegationBoardPost } from "../components/chat/matterDelegationMessages.ts";
import type { DelegationOpenTarget, MatterDelegations } from "../utils/matterDelegations.ts";
import { transitionView } from "../viewTransitions.ts";

export function useChatStageOverlays(options: {
	selectedMatterId: string | null;
	delegations: MatterDelegations;
	delegationMessages: MatterMessageDto[];
	notify: (message: string) => void;
	boardPaneOpen: boolean;
	openBoardPane: () => void;
	closeBoardPane: () => void;
}) {
	const [boardFocus, setBoardFocus] = useState<BoardPaneFocus | null>(null);
	const boardFocusNonce = useRef(0);
	const [rosterOpen, setRosterOpen] = useState(false);
	const [rosterMode, setRosterMode] = useState<"view" | "add" | "remove">("view");
	const [rosterSearch, setRosterSearch] = useState("");
	const [boardPaneTab, setBoardPaneTab] = useState<BoardPaneTab>("members");
	const [boardEventAgentId, setBoardEventAgentId] = useState("");
	const [boardEventType, setBoardEventType] = useState<MatterEventType | "all">("all");
	const rosterPanelRef = useRef<HTMLDivElement | null>(null);
	const headerHumansBtnRef = useRef<HTMLButtonElement | null>(null);

	const resetRoster = useCallback((open: boolean) => {
		setRosterOpen(open);
		setRosterMode("view");
		setRosterSearch("");
	}, []);
	const closeRoster = () => transitionView("panel", () => resetRoster(false));
	const toggleBoardPane = useCallback(
		(targetTab?: BoardPaneTab) => {
			if (targetTab) setBoardPaneTab(targetTab);
			if (!targetTab && options.boardPaneOpen) options.closeBoardPane();
			else options.openBoardPane();
		},
		[options.boardPaneOpen, options.closeBoardPane, options.openBoardPane],
	);

	useEffect(() => {
		setBoardPaneTab("members");
		setBoardEventAgentId("");
		setBoardEventType("all");
	}, [options.selectedMatterId]);

	const openDelegationTarget = (target: DelegationOpenTarget) => {
		if (target.kind === "graph") {
			boardFocusNonce.current += 1;
			setBoardFocus({ kind: "round", turnId: target.turnId, postNo: null, nonce: boardFocusNonce.current });
			toggleBoardPane("graph");
			return;
		}
		boardFocusNonce.current += 1;
		const nonce = boardFocusNonce.current;
		if (target.kind === "unconfirmed") {
			setBoardFocus({ kind: "unconfirmed", nonce });
			toggleBoardPane("board");
			return;
		}
		const postNo = locateDelegationBoardPost({
			turnId: target.turnId,
			delegations: options.delegations,
			messages: options.delegationMessages,
		});
		setBoardFocus({ kind: "round", turnId: target.turnId, postNo, nonce });
		toggleBoardPane("board");
		if (postNo === null) {
			options.notify("该记录尚未生成板帖，无法定位到具体板帖；已为你选中该轮次。");
		}
	};

	useEffect(() => {
		if (!rosterOpen) return;
		const onMouseDown = (event: MouseEvent) => {
			const target = event.target as Node | null;
			if (!target) return;
			if (!rosterPanelRef.current?.contains(target) && !headerHumansBtnRef.current?.contains(target)) {
				transitionView("panel", () => resetRoster(false));
			}
		};
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape") transitionView("panel", () => resetRoster(false));
		};
		document.addEventListener("mousedown", onMouseDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("mousedown", onMouseDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [rosterOpen, resetRoster]);

	return {
		boardFocus,
		toggleBoardPane,
		boardPaneTab,
		setBoardPaneTab,
		boardEventAgentId,
		setBoardEventAgentId,
		boardEventType,
		setBoardEventType,
		rosterOpen,
		rosterMode,
		setRosterMode,
		rosterSearch,
		setRosterSearch,
		rosterPanelRef,
		headerHumansBtnRef,
		resetRoster,
		closeRoster,
		openDelegationTarget,
	};
}
