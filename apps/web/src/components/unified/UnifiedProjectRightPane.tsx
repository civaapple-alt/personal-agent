import type { BackgroundCommandDto, ChatDto, ProjectDto } from "@pa/contracts";
import type { SpaceDocumentMetaDto } from "@pa/contracts/space";
import { useCallback, useEffect, useRef, useState } from "react";
import type { UnifiedBoardMemberDto, UnifiedTaskRunDto } from "../../api/unified.ts";
import {
	clampRightPaneWidth,
	RIGHT_PANE_MAX_WIDTH,
	RIGHT_PANE_MIN_WIDTH,
	selectMemberName,
	useSessionStore,
	useWorkbenchStore,
} from "../../stores/index.ts";
import { cn } from "../../utils/cn.ts";
import { MatterDocSidePane } from "../chat/MatterDocSidePane.tsx";
import { UnifiedSpacesPane } from "./UnifiedSpacesPane.tsx";
import { UnifiedSpecsPane } from "./UnifiedSpecsPane.tsx";
import { UnifiedTaskActivityPane } from "./UnifiedTaskActivityPane.tsx";

export type UnifiedRightPaneTab = "activity" | "spaces" | "specs";

interface OpenFileTab {
	docId: string;
	title: string;
}

interface UnifiedProjectRightPaneProps {
	project: ProjectDto | null;
	personalChat: ChatDto | null;
	activeWorkspaceId?: string | null;
	rightPaneTab: UnifiedRightPaneTab;
	onChangeTab: (tab: UnifiedRightPaneTab) => void;
	boardMembers: UnifiedBoardMemberDto[];
	runs: UnifiedTaskRunDto[];
	backgroundCommands?: BackgroundCommandDto[];
	spaceDocs: SpaceDocumentMetaDto[];
	requestedFileDoc?: { doc: SpaceDocumentMetaDto; nonce: number } | null;
	spaceRefreshToken: number;
	specRefreshToken?: number;
	readOnly?: boolean;
	onSelectAgentTab: (instanceName: string) => void;
	onOpenSpace: (spaceId?: string) => void;
	onTriggerSpecSetup?: () => void;
	onStopCommand?: (cmdId: string) => Promise<void> | void;
	onResumeInterruptedRun?: (runId: string) => Promise<void> | void;
}

/** Resizable multi-tab right workbench pane: pinned Task Activity + openable Spaces, Specs, and Space file tabs (P-1010). */
export function UnifiedProjectRightPane({
	project,
	personalChat,
	activeWorkspaceId = null,
	rightPaneTab,
	onChangeTab,
	boardMembers,
	runs,
	backgroundCommands = [],
	spaceDocs,
	requestedFileDoc = null,
	spaceRefreshToken,
	specRefreshToken = 0,
	readOnly = false,
	onSelectAgentTab,
	onOpenSpace,
	onTriggerSpecSetup,
	onStopCommand,
	onResumeInterruptedRun,
}: UnifiedProjectRightPaneProps) {
	const bootstrap = useSessionStore((s) => s.bootstrap);
	const workspaces = bootstrap?.workspaces ?? [];
	const memberName = (id: string) => selectMemberName(bootstrap, id);

	const rightPaneWidth = useWorkbenchStore((s) => s.rightPaneWidth);
	const setRightPaneWidth = useWorkbenchStore((s) => s.setRightPaneWidth);

	const [openBuiltinTabs, setOpenBuiltinTabs] = useState<Array<"spaces" | "specs">>(["spaces", "specs"]);
	const [openFileTabs, setOpenFileTabs] = useState<OpenFileTab[]>([]);
	const [activeFileDocId, setActiveFileDocId] = useState<string | null>(null);
	const [addMenuOpen, setAddMenuOpen] = useState(false);
	const [dragging, setDragging] = useState(false);
	const dragStartXRef = useRef(0);
	const dragStartWidthRef = useRef(rightPaneWidth);

	// Reset open file tabs when switching projects/chats.
	const containerKey = project?.id ?? personalChat?.id ?? "";
	const prevContainerKeyRef = useRef(containerKey);
	useEffect(() => {
		if (prevContainerKeyRef.current !== containerKey) {
			prevContainerKeyRef.current = containerKey;
			setOpenFileTabs([]);
			setActiveFileDocId(null);
			setAddMenuOpen(false);
		}
	}, [containerKey]);

	// If parent explicitly switches to spaces or specs, ensure the tab is open and deactivate file tab.
	useEffect(() => {
		if (rightPaneTab === "spaces" || rightPaneTab === "specs") {
			setOpenBuiltinTabs((prev) => (prev.includes(rightPaneTab) ? prev : [...prev, rightPaneTab]));
		}
		setActiveFileDocId(null);
	}, [rightPaneTab]);

	const handleStartDrag = useCallback(
		(event: React.PointerEvent<HTMLHRElement>) => {
			event.preventDefault();
			dragStartXRef.current = event.clientX;
			dragStartWidthRef.current = rightPaneWidth;
			setDragging(true);
		},
		[rightPaneWidth],
	);

	useEffect(() => {
		if (!dragging) return;
		const handleMove = (event: PointerEvent) => {
			const delta = dragStartXRef.current - event.clientX;
			setRightPaneWidth(clampRightPaneWidth(dragStartWidthRef.current + delta));
		};
		const handleUp = () => {
			setDragging(false);
		};
		window.addEventListener("pointermove", handleMove);
		window.addEventListener("pointerup", handleUp);
		return () => {
			window.removeEventListener("pointermove", handleMove);
			window.removeEventListener("pointerup", handleUp);
		};
	}, [dragging, setRightPaneWidth]);

	const handleOpenBuiltinTab = (tab: "spaces" | "specs") => {
		setOpenBuiltinTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
		setActiveFileDocId(null);
		onChangeTab(tab);
		setAddMenuOpen(false);
	};

	const handleCloseBuiltinTab = (tab: "spaces" | "specs") => {
		setOpenBuiltinTabs((prev) => prev.filter((item) => item !== tab));
		if (!activeFileDocId && rightPaneTab === tab) {
			onChangeTab("activity");
		}
	};

	const handleOpenDocumentTab = useCallback((doc: SpaceDocumentMetaDto) => {
		setOpenFileTabs((prev) => {
			if (prev.some((tab) => tab.docId === doc.id)) return prev;
			return [...prev, { docId: doc.id, title: doc.title }];
		});
		setActiveFileDocId(doc.id);
	}, []);

	useEffect(() => {
		if (!requestedFileDoc) return;
		handleOpenDocumentTab(requestedFileDoc.doc);
	}, [requestedFileDoc, handleOpenDocumentTab]);

	const handleCloseFileTab = (docId: string) => {
		setOpenFileTabs((prev) => prev.filter((tab) => tab.docId !== docId));
		if (activeFileDocId === docId) {
			setActiveFileDocId(null);
		}
	};

	return (
		<div className="hidden lg:flex shrink-0 min-h-0 relative" style={{ width: `${rightPaneWidth}px` }}>
			<hr
				aria-orientation="vertical"
				aria-label="调整右侧栏宽度"
				aria-valuemin={RIGHT_PANE_MIN_WIDTH}
				aria-valuemax={RIGHT_PANE_MAX_WIDTH}
				aria-valuenow={rightPaneWidth}
				tabIndex={0}
				data-testid="right-pane-resizer"
				className={cn(
					"m-0 border-0 h-full w-1.5 -ml-0.5 cursor-col-resize shrink-0 transition-colors hover:bg-accent/40 focus:outline-none focus:bg-accent/50",
					dragging && "bg-accent/60",
				)}
				onPointerDown={handleStartDrag}
				onKeyDown={(e) => {
					if (e.key === "ArrowLeft") {
						e.preventDefault();
						setRightPaneWidth(rightPaneWidth + 24);
					} else if (e.key === "ArrowRight") {
						e.preventDefault();
						setRightPaneWidth(rightPaneWidth - 24);
					}
				}}
			/>
			<aside
				aria-label={project ? "Project 右侧协作与资料面板" : "资料空间面板"}
				className="flex-1 min-w-0 border-l border-line bg-surface flex flex-col min-h-0 overflow-hidden"
			>
				<div className="px-2.5 py-1.5 border-b border-line flex items-center gap-1 shrink-0 overflow-x-auto relative">
					{project && (
						<button
							type="button"
							className={cn(
								"border rounded-md px-2 py-1 text-xs cursor-pointer transition-colors shrink-0",
								!activeFileDocId && rightPaneTab === "activity"
									? "bg-stage border-accent-border text-ink font-semibold"
									: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
							)}
							onClick={() => {
								setActiveFileDocId(null);
								onChangeTab("activity");
							}}
						>
							任务动态
						</button>
					)}

					{project ? (
						openBuiltinTabs.map((tab) => {
							const isActive = !activeFileDocId && rightPaneTab === tab;
							const label = tab === "spaces" ? "资料空间" : "Specs";
							return (
								<div
									key={tab}
									className={cn(
										"inline-flex items-center border rounded-md transition-colors shrink-0",
										isActive
											? "bg-stage border-accent-border text-ink font-semibold"
											: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
									)}
								>
									<button
										type="button"
										className="border-0 bg-transparent px-2 py-1 text-xs cursor-pointer text-inherit"
										onClick={() => {
											setActiveFileDocId(null);
											onChangeTab(tab);
										}}
									>
										{label}
									</button>
									<button
										type="button"
										aria-label="关闭面板标签"
										title={`关闭 ${label}`}
										className="border-0 bg-transparent pr-1.5 pl-0.5 py-1 text-micro text-ink-muted hover:text-ink cursor-pointer"
										onClick={() => handleCloseBuiltinTab(tab)}
									>
										×
									</button>
								</div>
							);
						})
					) : (
						<button
							type="button"
							className={cn(
								"border rounded-md px-2 py-1 text-xs cursor-pointer transition-colors shrink-0",
								!activeFileDocId
									? "bg-stage border-accent-border text-ink font-semibold"
									: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
							)}
							onClick={() => setActiveFileDocId(null)}
						>
							资料空间
						</button>
					)}

					{openFileTabs.map((tab) => {
						const isActive = activeFileDocId === tab.docId;
						return (
							<div
								key={tab.docId}
								className={cn(
									"inline-flex items-center max-w-[150px] border rounded-md transition-colors shrink-0",
									isActive
										? "bg-stage border-accent-border text-ink font-semibold"
										: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
								)}
							>
								<button
									type="button"
									title={tab.title}
									className="border-0 bg-transparent px-2 py-1 text-xs cursor-pointer text-inherit truncate"
									onClick={() => setActiveFileDocId(tab.docId)}
								>
									{tab.title}
								</button>
								<button
									type="button"
									aria-label={`关闭 ${tab.title}`}
									className="border-0 bg-transparent pr-1.5 pl-0.5 py-1 text-micro text-ink-muted hover:text-ink cursor-pointer shrink-0"
									onClick={() => handleCloseFileTab(tab.docId)}
								>
									×
								</button>
							</div>
						);
					})}

					{project && (
						<div className="relative ml-auto shrink-0">
							<button
								type="button"
								aria-label="打开右侧面板"
								aria-expanded={addMenuOpen}
								className="border border-line rounded-md px-1.5 py-0.5 text-xs text-ink-secondary hover:bg-hover hover:text-ink cursor-pointer"
								onClick={() => setAddMenuOpen((v) => !v)}
							>
								+
							</button>
							{addMenuOpen && (
								<div
									role="menu"
									className="absolute right-0 top-full mt-1 z-30 min-w-[132px] rounded-lg border border-line bg-card shadow-lg p-1 flex flex-col gap-0.5"
								>
									<button
										type="button"
										role="menuitem"
										className="border-0 bg-transparent rounded-md px-2.5 py-1.5 text-left text-xs text-ink hover:bg-hover cursor-pointer"
										onClick={() => handleOpenBuiltinTab("spaces")}
									>
										资料空间
									</button>
									<button
										type="button"
										role="menuitem"
										className="border-0 bg-transparent rounded-md px-2.5 py-1.5 text-left text-xs text-ink hover:bg-hover cursor-pointer"
										onClick={() => handleOpenBuiltinTab("specs")}
									>
										Specs 图谱
									</button>
								</div>
							)}
						</div>
					)}
				</div>

				{activeFileDocId ? (
					<div className="flex-1 min-h-0 flex flex-col overflow-hidden">
						<MatterDocSidePane
							activeDocId={activeFileDocId}
							isActive
							openNonce={spaceRefreshToken}
							workspaces={workspaces}
							memberName={memberName}
							readOnly={readOnly}
							onEditingChange={() => {}}
							onOpenFullSpace={(docId) => onOpenSpace(docId)}
						/>
					</div>
				) : !project || rightPaneTab === "spaces" ? (
					<UnifiedSpacesPane
						spaceId={project?.sharedSpaceId ?? null}
						workspaceId={personalChat?.workspaceId ?? null}
						refreshToken={spaceRefreshToken}
						readOnly={readOnly}
						onOpenDocumentTab={handleOpenDocumentTab}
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
					<UnifiedTaskActivityPane
						projectId={project.id}
						runs={runs}
						boardMembers={boardMembers}
						backgroundCommands={backgroundCommands}
						spaceDocs={spaceDocs}
						readOnly={readOnly}
						onSelectAgentTab={onSelectAgentTab}
						onOpenSpaceDocTab={handleOpenDocumentTab}
						onOpenSpacePane={() => handleOpenBuiltinTab("spaces")}
						onStopCommand={onStopCommand}
						onResumeInterruptedRun={onResumeInterruptedRun}
					/>
				)}
			</aside>
		</div>
	);
}
