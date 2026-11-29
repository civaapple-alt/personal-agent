import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { listSpaceDocuments, listSpaces, type SpaceDocumentMetaDto, type SpaceDto } from "../../api/space.ts";
import { type MatterSideTab, sideTabKey } from "../../hooks/useMatterSideDocs.ts";
import { Button, Input, Select } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { formatClockTime } from "../../utils/formatters.ts";

interface Props {
	tabs: MatterSideTab[];
	active: string | null;
	visible: boolean;
	spaceId: string | null;
	docTitlesById: Map<string, string>;
	memberName: (id: string) => string;
	allowBoard: boolean;
	overlay: boolean;
	onSelect: (key: string) => void;
	onCloseTab: (key: string) => void;
	onClosePane: () => void;
	onOpenLauncher: () => void;
	onOpenBoard: () => void;
	onOpenSpaceTab: () => void;
	onOpenDoc: (id: string, options?: { title?: string }) => void;
	onOpenSpace: (id?: string) => void;
	renderBoard: () => ReactNode;
	renderDocument: (
		id: string,
		active: boolean,
		onEditingChange: (id: string, editing: boolean) => void,
		onOpenFullSpace: (id: string) => void,
	) => ReactNode;
}

export function MatterRightPane({
	tabs,
	active,
	visible,
	spaceId,
	docTitlesById,
	memberName,
	allowBoard,
	overlay,
	onSelect,
	onCloseTab,
	onClosePane,
	onOpenLauncher,
	onOpenBoard,
	onOpenSpaceTab,
	onOpenDoc,
	onOpenSpace,
	renderBoard,
	renderDocument,
}: Props) {
	const [editingDocs, setEditingDocs] = useState<Set<string>>(() => new Set());
	const [query, setQuery] = useState("");
	const [documents, setDocuments] = useState<SpaceDocumentMetaDto[]>([]);
	const [spaces, setSpaces] = useState<SpaceDto[]>([]);
	const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(spaceId);
	const [error, setError] = useState("");
	const [spaceError, setSpaceError] = useState("");
	const [loading, setLoading] = useState(false);
	const launcherActive = visible && (active === "launcher" || active === "space");
	const activeSpaceId = active === "space" ? selectedSpaceId : spaceId;
	useEffect(() => {
		if (!launcherActive) return;
		if (!activeSpaceId) {
			setLoading(false);
			setDocuments([]);
			return;
		}
		let cancelled = false;
		setLoading(true);
		setError("");
		void listSpaceDocuments(activeSpaceId)
			.then((response) => {
				if (!cancelled) setDocuments(response.documents);
			})
			.catch((err: unknown) => {
				if (!cancelled) setError(err instanceof Error ? err.message : String(err));
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [launcherActive, activeSpaceId]);
	useEffect(() => {
		setDocuments([]);
		setSelectedSpaceId(spaceId);
		setQuery("");
		setError("");
		setSpaceError("");
	}, [spaceId]);
	useEffect(() => {
		if (!visible || active !== "space") return;
		let cancelled = false;
		setSpaceError("");
		void listSpaces()
			.then((result) => {
				if (!cancelled) setSpaces(result.spaces);
			})
			.catch((err: unknown) => {
				if (!cancelled) setSpaceError(err instanceof Error ? err.message : String(err));
			});
		return () => {
			cancelled = true;
		};
	}, [active, visible]);
	const onEditingChange = useCallback(
		(id: string, editing: boolean) =>
			setEditingDocs((prev) => {
				if (prev.has(id) === editing) return prev;
				const next = new Set(prev);
				if (editing) next.add(id);
				else next.delete(id);
				return next;
			}),
		[],
	);
	useEffect(() => {
		if (editingDocs.size === 0) return;
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [editingDocs]);
	const entries = useMemo(() => {
		const result = new Map<string, string>(active === "space" ? [] : docTitlesById);
		for (const doc of documents) result.set(doc.id, doc.title);
		const filter = query.trim().toLowerCase();
		return [...result].filter(([, title]) => !filter || title.toLowerCase().includes(filter));
	}, [active, docTitlesById, documents, query]);
	const documentMetaById = useMemo(() => new Map(documents.map((doc) => [doc.id, doc])), [documents]);
	const closeTab = (tab: MatterSideTab) => {
		if (
			tab.kind === "document" &&
			editingDocs.has(tab.id) &&
			!window.confirm("文档正在编辑，关闭标签会丢弃未保存的修改。确定关闭吗？")
		)
			return;
		onCloseTab(sideTabKey(tab));
	};
	const openSpace = (id?: string) => {
		if (editingDocs.size === 0 || window.confirm("有文档正在编辑，离开会丢弃未保存的修改。确定离开吗？"))
			onOpenSpace(id);
	};
	return (
		<section
			aria-label="事项右侧面板"
			className={cn(
				"flex flex-col min-w-0 min-h-0 h-full border-l border-line bg-stage overflow-hidden",
				overlay && "absolute inset-0 z-25 shadow-lg",
			)}
			style={{ display: visible ? undefined : "none" }}
		>
			<header className="flex items-center gap-1 px-2 py-1.5 border-b border-line bg-stage shrink-0">
				<div
					role="tablist"
					aria-label="右侧标签页"
					className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto"
					onKeyDown={(event) => {
						if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
						const index = tabs.findIndex((tab) => sideTabKey(tab) === active);
						if (index < 0 || tabs.length === 0) return;
						const next =
							event.key === "Home"
								? 0
								: event.key === "End"
									? tabs.length - 1
									: (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
						const tab = tabs[next];
						if (!tab) return;
						event.preventDefault();
						onSelect(sideTabKey(tab));
						event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
					}}
				>
					{tabs.map((tab) => {
						const key = sideTabKey(tab);
						const label =
							tab.kind === "board"
								? "团队公告板"
								: tab.kind === "launcher"
									? "新标签页"
									: tab.kind === "space"
										? "资料空间"
										: docTitlesById.get(tab.id) || `文档 ${tab.id.slice(-6)}`;
						return (
							<div
								key={key}
								className={cn(
									"inline-flex items-center min-w-0 max-w-[180px] rounded-md border text-xs",
									active === key
										? "bg-subtle border-line text-ink font-semibold"
										: "border-transparent text-ink-secondary",
								)}
							>
								<button
									type="button"
									role="tab"
									aria-selected={active === key}
									id={`matter-side-tab-${key}`}
									aria-controls={`matter-side-panel-${key}`}
									tabIndex={active === key ? 0 : -1}
									title={label}
									onClick={() => onSelect(key)}
									className="min-w-0 truncate px-2 py-1 cursor-pointer"
								>
									{label}
									{tab.kind === "document" && editingDocs.has(tab.id) ? " · 编辑中" : ""}
								</button>
								<button
									type="button"
									aria-label={`关闭标签 ${label}`}
									onClick={() => closeTab(tab)}
									className="px-1.5 py-1 text-ink-muted cursor-pointer"
								>
									×
								</button>
							</div>
						);
					})}
				</div>
				<Button
					variant="secondary"
					size="xs"
					aria-label="新建右侧标签页"
					title="新建标签页"
					onClick={onOpenLauncher}
				>
					+
				</Button>
				<Button variant="inline" size="xs" aria-label="收起右侧面板" onClick={onClosePane}>
					收起
				</Button>
			</header>
			{tabs.map((tab) => {
				const key = sideTabKey(tab);
				const selected = visible && active === key;
				if (tab.kind === "document")
					return (
						<div
							key={key}
							role="tabpanel"
							id={`matter-side-panel-${key}`}
							aria-labelledby={`matter-side-tab-${key}`}
							hidden={!selected}
							className="flex-1 min-h-0"
						>
							{renderDocument(tab.id, selected, onEditingChange, openSpace)}
						</div>
					);
				if (tab.kind === "board")
					return (
						<div
							key={key}
							role="tabpanel"
							id={`matter-side-panel-${key}`}
							aria-labelledby={`matter-side-tab-${key}`}
							hidden={!selected}
							className="flex-1 min-h-0"
						>
							{renderBoard()}
						</div>
					);
				return (
					<div
						key={key}
						role="tabpanel"
						id={`matter-side-panel-${key}`}
						aria-labelledby={`matter-side-tab-${key}`}
						hidden={!selected}
						className="flex-1 min-h-0 overflow-y-auto px-5 py-8"
					>
						<div className="mx-auto max-w-[520px] flex flex-col gap-4">
							<div>
								<h2 className="m-0 text-lg font-semibold text-ink">
									{tab.kind === "space" ? "资料空间" : "打开内容"}
								</h2>
								<p className="mt-1 mb-0 text-xs text-ink-secondary">
									{tab.kind === "space"
										? "选择空间并打开文档。"
										: "搜索当前事项和默认资料空间中的文档，或打开团队公告板。"}
								</p>
							</div>
							{tab.kind === "space" && (
								<Select
									aria-label="选择资料空间"
									value={selectedSpaceId ?? ""}
									onChange={(event) => {
										setSelectedSpaceId(event.target.value || null);
										setDocuments([]);
									}}
								>
									{!selectedSpaceId && <option value="">选择空间</option>}
									{spaces.map((space) => (
										<option key={space.id} value={space.id}>
											{space.name}
										</option>
									))}
								</Select>
							)}
							{tab.kind === "space" && spaceError && (
								<p role="alert" className="m-0 text-xs text-danger-text">
									加载空间列表失败：{spaceError}
								</p>
							)}
							<Input
								type="search"
								aria-label="搜索空间文档"
								placeholder="搜索空间文档…"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
							{tab.kind === "launcher" && (
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
									{allowBoard && (
										<button
											type="button"
											onClick={onOpenBoard}
											className="flex flex-col items-start gap-1 rounded-md border border-line bg-surface px-4 py-3 text-left cursor-pointer hover:bg-hover"
										>
											<strong className="text-sm text-ink">团队公告板</strong>
											<span className="text-xs text-ink-secondary">成员、板帖与协作进展</span>
										</button>
									)}
									<button
										type="button"
										onClick={onOpenSpaceTab}
										className="flex flex-col items-start gap-1 rounded-md border border-line bg-surface px-4 py-3 text-left cursor-pointer hover:bg-hover"
									>
										<strong className="text-sm text-ink">资料空间</strong>
										<span className="text-xs text-ink-secondary">浏览空间并打开文档</span>
									</button>
								</div>
							)}
							{tab.kind === "space" && (
								<Button variant="inline" size="xs" onClick={() => openSpace()}>
									打开完整资料空间
								</Button>
							)}
							<section aria-label="可打开的空间文档" className="flex flex-col gap-1.5">
								<h3 className="m-0 text-xs font-semibold text-ink-secondary">空间文档</h3>
								{loading && <p className="m-0 text-xs text-ink-muted">正在加载文档…</p>}
								{error && (
									<p role="alert" className="m-0 text-xs text-danger-text">
										加载空间文档失败：{error}
									</p>
								)}
								{!loading && !error && entries.length === 0 && (
									<p className="m-0 text-xs text-ink-muted">
										{query ? "没有匹配的文档。" : "当前没有可打开的文档。"}
									</p>
								)}
								{entries.map(([id, title]) => {
									// Space documents carry the drawer's old per-record metadata (rev/commit/author/time).
									const meta = documentMetaById.get(id);
									return (
										<button
											key={id}
											type="button"
											onClick={() => onOpenDoc(id, { title })}
											className="w-full rounded-md border border-line bg-surface px-3 py-2 text-left text-sm text-ink cursor-pointer hover:bg-hover"
											title={title}
										>
											<span className="block truncate">{title}</span>
											{meta && (
												<span className="mt-0.5 block truncate text-micro text-ink-muted">
													rev {meta.revision} · {meta.headCommit.slice(0, 7)}
													{meta.linkedFilePath ? ` · ${meta.linkedFilePath}` : ""} ·{" "}
													{memberName(meta.updatedBy)} · {formatClockTime(meta.updatedAt)}
												</span>
											)}
										</button>
									);
								})}
							</section>
						</div>
					</div>
				);
			})}
		</section>
	);
}
