import type { Dispatch, SetStateAction } from "react";
import type {
	MatterCollaborationMode,
	MatterDetailPayload,
	MatterEventType,
	MatterProgressDto,
	WorkspaceDto,
} from "../../api.ts";
import type { useMatterBoard } from "../../hooks/useMatterBoard.ts";
import type { useMatterSideDocs } from "../../hooks/useMatterSideDocs.ts";
import { buildMatterParticipants } from "../../utils/matterParticipants.ts";
import { collectPendingDecisions } from "../../utils/matterPendingDecisions.ts";
import { type BoardPaneFocus, type BoardPaneTab, MatterBoardPane } from "./MatterBoardPane.tsx";
import { MatterDocSidePane } from "./MatterDocSidePane.tsx";
import { MatterRightPane } from "./MatterRightPane.tsx";

interface Props {
	side: ReturnType<typeof useMatterSideDocs>;
	board: ReturnType<typeof useMatterBoard>;
	matter: MatterDetailPayload;
	activeProgress: MatterProgressDto | null;
	mode: MatterCollaborationMode;
	boardTab: BoardPaneTab;
	setBoardTab: Dispatch<SetStateAction<BoardPaneTab>>;
	eventAgentId: string;
	setEventAgentId: Dispatch<SetStateAction<string>>;
	eventType: MatterEventType | "all";
	setEventType: Dispatch<SetStateAction<MatterEventType | "all">>;
	canControl: boolean;
	allowBoard: boolean;
	/** Set when the chat stream asks the board tab to locate a record. */
	boardFocus: BoardPaneFocus | null;
	overlay: boolean;
	workspaces: WorkspaceDto[];
	memberName: (id: string) => string;
	onOpenSpace: (id?: string) => void;
	onNotice: (message: string) => void;
}

/** Composes the shared tab shell with the existing Board and Space views. */
export function ChatStageSideContent({
	side,
	board,
	matter,
	activeProgress,
	mode,
	boardTab,
	setBoardTab,
	eventAgentId,
	setEventAgentId,
	eventType,
	setEventType,
	canControl,
	allowBoard,
	boardFocus,
	overlay,
	workspaces,
	memberName,
	onOpenSpace,
	onNotice,
}: Props) {
	// Lead mode has no board members, so its participant page is projected from the matter roster,
	// the live run snapshot, and the same mirrored posts the 「最新动态」 feed already lists.
	const participants = buildMatterParticipants({
		matter: matter.matter,
		messages: matter.userMessages,
		posts: board.snapshot?.posts ?? [],
		activeRun: activeProgress,
		memberName,
	});
	return (
		<MatterRightPane
			tabs={side.tabs}
			active={side.active}
			visible={side.visible}
			spaceId={matter.defaultSpace?.id ?? null}
			docTitlesById={side.docTitlesById}
			memberName={memberName}
			allowBoard={allowBoard}
			overlay={overlay}
			onSelect={side.selectTab}
			onCloseTab={side.closeTab}
			onClosePane={side.closePane}
			onOpenLauncher={side.openLauncher}
			onOpenBoard={side.openBoard}
			onOpenSpaceTab={side.openSpace}
			onOpenDoc={side.openDoc}
			onOpenSpace={onOpenSpace}
			renderBoard={() => (
				<MatterBoardPane
					matterId={matter.matter.id}
					matterTitle={matter.matter.title}
					collaborationMode={mode}
					canControlMembers={canControl}
					canPostToBoard={matter.matter.status !== "archived"}
					snapshot={board.snapshot}
					participants={participants}
					pendingDecisions={collectPendingDecisions(matter)}
					onOpenDecision={(id) => {
						if (overlay) side.closePane();
						requestAnimationFrame(() => {
							const target = document.getElementById(`matter-message-${id}`);
							target?.focus({ preventScroll: true });
							target?.scrollIntoView({ block: "start" });
						});
					}}
					activeProgress={activeProgress}
					userMessages={matter.userMessages}
					focus={boardFocus}
					activeTurnId={activeProgress?.sourceUserMessageId ?? null}
					matterModelKey={
						matter.matter.modelSelection
							? `${matter.matter.modelSelection.provider}/${matter.matter.modelSelection.model}/${matter.matter.modelSelection.thinkingLevel ?? ""}`
							: null
					}
					loading={board.loading}
					error={board.error}
					activeTab={boardTab}
					onSelectTab={setBoardTab}
					onClose={() => side.closeTab("board")}
					onRefreshBoard={() => void board.refreshBoard()}
					postBodiesByNo={board.postBodiesByNo}
					loadingPostNos={board.loadingPostNos}
					postBodyErrors={board.postBodyErrors}
					onLoadPostBody={board.loadPostBody}
					onSubmitPost={board.submitPost}
					onControlMember={board.controlMember}
					events={board.events}
					eventsHasMore={board.eventsHasMore}
					eventsLoading={board.eventsLoading}
					eventsError={board.eventsError}
					eventFilterAgentId={eventAgentId}
					eventFilterType={eventType}
					onChangeEventFilterAgentId={setEventAgentId}
					onChangeEventFilterType={setEventType}
					onRefreshEvents={board.refreshEvents}
					onLoadMoreEvents={() => void board.loadMoreEvents()}
					onNotice={onNotice}
				/>
			)}
			renderDocument={(id, active, onEditingChange, onOpenFullSpace) => (
				<MatterDocSidePane
					activeDocId={id}
					isActive={active}
					onEditingChange={onEditingChange}
					autoExpandDiff={active && side.autoDiff}
					openNonce={active ? side.openNonce : 0}
					workspaces={workspaces}
					memberName={memberName}
					onOpenFullSpace={onOpenFullSpace}
				/>
			)}
		/>
	);
}
