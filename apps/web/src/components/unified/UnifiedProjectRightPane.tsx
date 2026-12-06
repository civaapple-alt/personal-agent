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

interface StarterTab {
	id: string;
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
	onAddSpaceDocToChat?: (doc: SpaceDocumentMetaDto) => void;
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
	onAddSpaceDocToChat,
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
	const [starterTabs, setStarterTabs] = useState<StarterTab[]>([]);
	const [activeFileDocId, setActiveFileDocId] = useState<string | null>(null);
	const [activeStarterId, setActiveStarterId] = useState<string | null>(null);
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
			setStarterTabs([]);
			setActiveFileDocId(null);
			setActiveStarterId(null);
		}
	}, [containerKey]);

	// If parent explicitly switches to spaces or specs, ensure the tab is open and deactivate file/starter tabs.
	useEffect(() => {
		if (rightPaneTab === "spaces" || rightPaneTab === "specs") {
			setOpenBuiltinTabs((prev) => (prev.includes(rightPaneTab) ? prev : [...prev, rightPaneTab]));
		}
		setActiveFileDocId(null);
		setActiveStarterId(null);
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
		setActiveStarterId(null);
		onChangeTab(tab);
	};

	const handleCloseBuiltinTab = (tab: "spaces" | "specs") => {
		setOpenBuiltinTabs((prev) => prev.filter((item) => item !== tab));
		if (!activeFileDocId && !activeStarterId && rightPaneTab === tab) {
			onChangeTab("activity");
		}
	};

	const handleOpenStarterTab = () => {
		const id = `starter-${Date.now()}`;
		setStarterTabs((prev) => [...prev, { id }]);
		setActiveStarterId(id);
		setActiveFileDocId(null);
	};

	const handleCloseStarterTab = (id: string) => {
		setStarterTabs((prev) => prev.filter((tab) => tab.id !== id));
		if (activeStarterId === id) {
			setActiveStarterId(null);
		}
	};

	const handleOpenDocumentTab = useCallback((doc: SpaceDocumentMetaDto) => {
		setOpenFileTabs((prev) => {
			if (prev.some((tab) => tab.docId === doc.id)) return prev;
			return [...prev, { docId: doc.id, title: doc.title }];
		});
		setActiveFileDocId(doc.id);
		setActiveStarterId(null);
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
				<div className="px-2.5 py-1.5 border-b border-line flex items-center gap-1 shrink-0 overflow-x-auto">
					{project && (
						<button
							type="button"
							className={cn(
								"border rounded-md px-2 py-1 text-xs cursor-pointer transition-colors shrink-0",
								!activeFileDocId && !activeStarterId && rightPaneTab === "activity"
									? "bg-stage border-accent-border text-ink font-semibold"
									: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
							)}
							onClick={() => {
								setActiveFileDocId(null);
								setActiveStarterId(null);
								onChangeTab("activity");
							}}
						>
							任务动态
						</button>
					)}

					{project
						? openBuiltinTabs.map((tab) => {
								const isActive = !activeFileDocId && !activeStarterId && rightPaneTab === tab;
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
												setActiveStarterId(null);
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
						: openBuiltinTabs.map((tab) => {
								const isActive = !activeFileDocId && !activeStarterId && rightPaneTab === tab;
								const label = tab === "spaces" ? "资料空间" : "Specs";
								return (
									<button
										key={tab}
										type="button"
										className={cn(
											"border rounded-md px-2 py-1 text-xs cursor-pointer transition-colors shrink-0",
											isActive
												? "bg-stage border-accent-border text-ink font-semibold"
												: "border-transparent bg-transparent text-ink-secondary hover:bg-hover",
										)}
										onClick={() => {
											setActiveFileDocId(null);
											setActiveStarterId(null);
											onChangeTab(tab);
										}}
									>
										{label}
									</button>
								);
							})}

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
									onClick={() => {
										setActiveFileDocId(tab.docId);
										setActiveStarterId(null);
									}}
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

					{starterTabs.map((tab, index) => {
						const isActive = activeStarterId === tab.id;
						const label = starterTabs.length > 1 ? `新标签 ${index + 1}` : "新标签";
						return (
							<div
								key={tab.id}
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
										setActiveStarterId(tab.id);
										setActiveFileDocId(null);
									}}
								>
									{label}
								</button>
								<button
									type="button"
									aria-label={`关闭 ${label}`}
									className="border-0 bg-transparent pr-1.5 pl-0.5 py-1 text-micro text-ink-muted hover:text-ink cursor-pointer shrink-0"
									onClick={() => handleCloseStarterTab(tab.id)}
								>
									×
								</button>
							</div>
						);
					})}

					{project && (
						<button
							type="button"
							aria-label="新建空白标签页"
							title="新建空白标签页"
							className="ml-auto shrink-0 border border-line rounded-md px-1.5 py-0.5 text-xs text-ink-secondary hover:bg-hover hover:text-ink cursor-pointer"
							onClick={handleOpenStarterTab}
						>
							+
						</button>
					)}
				</div>

				{activeStarterId ? (
					<div className="flex-1 min-h-0 overflow-y-auto px-4 py-5 flex flex-col gap-3">
						<div>
							<p className="m-0 text-sm font-semibold text-ink">打开面板</p>
							<p className="m-0 mt-1 text-xs text-ink-muted">选择一个快捷入口，在右侧继续工作。</p>
						</div>
						<div className="flex flex-col gap-2">
							<button
								type="button"
								className="border border-line rounded-lg bg-stage px-3 py-2.5 text-left hover:border-accent-border hover:bg-hover cursor-pointer"
								onClick={() => {
									const starterId = activeStarterId;
									handleOpenBuiltinTab("spaces");
									if (starterId) handleCloseStarterTab(starterId);
								}}
							>
								<span className="block text-sm font-medium text-ink">资料空间</span>
								<span className="block text-micro text-ink-muted mt-0.5">浏览 docs / artifacts 与交付文档</span>
							</button>
							<button
								type="button"
								className="border border-line rounded-lg bg-stage px-3 py-2.5 text-left hover:border-accent-border hover:bg-hover cursor-pointer"
								onClick={() => {
									const starterId = activeStarterId;
									handleOpenBuiltinTab("specs");
									if (starterId) handleCloseStarterTab(starterId);
								}}
							>
								<span className="block text-sm font-medium text-ink">Specs 图谱</span>
								<span className="block text-micro text-ink-muted mt-0.5">只读查看项目 Spec 树与正文</span>
							</button>
							<button
								type="button"
								className="border border-line rounded-lg bg-stage px-3 py-2.5 text-left hover:border-accent-border hover:bg-hover cursor-pointer"
								onClick={() => {
									const starterId = activeStarterId;
									setActiveFileDocId(null);
									onChangeTab("activity");
									if (starterId) handleCloseStarterTab(starterId);
								}}
							>
								<span className="block text-sm font-medium text-ink">任务动态</span>
								<span className="block text-micro text-ink-muted mt-0.5">按状态查看 TaskRun 与后台命令</span>
							</button>
						</div>
					</div>
				) : activeFileDocId ? (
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
				) : rightPaneTab === "spaces" || (!project && rightPaneTab !== "specs") ? (
					<UnifiedSpacesPane
						spaceId={project?.sharedSpaceId ?? null}
						workspaceId={personalChat?.workspaceId ?? activeWorkspaceId}
						refreshToken={spaceRefreshToken}
						readOnly={readOnly}
						onOpenDocumentTab={handleOpenDocumentTab}
						onAddToChat={onAddSpaceDocToChat}
						onOpenFullSpace={(targetId) => onOpenSpace(targetId)}
						runs={runs}
						pinnedLabel={project ? "本项目成果" : "本对话成果"}
					/>
				) : rightPaneTab === "specs" ? (
					<UnifiedSpecsPane
						projectId={project?.id ?? null}
						workspaceId={activeWorkspaceId ?? personalChat?.workspaceId ?? null}
						refreshToken={specRefreshToken}
						onTriggerSetup={project ? onTriggerSpecSetup : undefined}
					/>
				) : project ? (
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
				) : null}
			</aside>
		</div>
	);
}
