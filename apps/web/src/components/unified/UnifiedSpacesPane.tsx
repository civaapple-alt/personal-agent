import { useCallback, useEffect, useMemo, useState } from "react";
import {
	listSpaceDocuments,
	resolveChatSpaceId,
	type SpaceDocumentMetaDto,
	type SpaceDocumentType,
	spaceDocTypeLabel,
} from "../../api/space.ts";
import type { UnifiedTaskRunDto } from "../../api/unified.ts";
import { Badge, Button, Input } from "../../primitives/index.ts";
import { selectMemberName, useSessionStore } from "../../stores/index.ts";
import { cn } from "../../utils/cn.ts";
import { formatRelativeTime } from "../../utils/formatters.ts";
import { MatterDocSidePane } from "../chat/MatterDocSidePane.tsx";
import { filterSpaceDocs, groupSpaceDocs, runArtifactDocIds } from "./space-doc-groups.ts";

/** Groups beyond this many (by recency) start collapsed. */
const EXPANDED_GROUPS = 3;

interface UnifiedSpacesPaneProps {
	spaceId: string | null;
	workspaceId: string | null;
	refreshToken: number;
	readOnly?: boolean;
	onOpenDocumentTab?: (doc: SpaceDocumentMetaDto) => void;
	/** Adds the doc to the composer as a `read_space` reference; omitted when the user cannot send. */
	onAddToChat?: (doc: SpaceDocumentMetaDto) => void;
	onOpenFullSpace: (docOrSpaceId?: string) => void;
	/** Runs of the current chat / Project; their artifact doc ids are pinned on top. */
	runs?: readonly UnifiedTaskRunDto[];
	pinnedLabel?: string;
}

/** Right-pane directory-isolated Spaces browser (P-1010: ownerDir + docs/artifacts). */
export function UnifiedSpacesPane({
	spaceId,
	workspaceId,
	refreshToken,
	readOnly = false,
	onOpenDocumentTab,
	onAddToChat,
	onOpenFullSpace,
	runs = [],
	pinnedLabel = "本对话成果",
}: UnifiedSpacesPaneProps) {
	const bootstrap = useSessionStore((s) => s.bootstrap);
	const workspaces = bootstrap?.workspaces ?? [];
	const memberName = (id: string) => selectMemberName(bootstrap, id);

	const [resolvedSpaceId, setResolvedSpaceId] = useState<string | null>(spaceId);
	const [docs, setDocs] = useState<SpaceDocumentMetaDto[]>([]);
	const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
	const [docTypeFilter, setDocTypeFilter] = useState<"all" | SpaceDocumentType>("all");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [isEditing, setIsEditing] = useState(false);

	const loadSpaceDocs = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const targetSpaceId = await resolveChatSpaceId(spaceId, workspaceId);
			setResolvedSpaceId(targetSpaceId);
			if (!targetSpaceId) {
				setDocs([]);
				setSelectedDocId(null);
				return;
			}
			const res = await listSpaceDocuments(targetSpaceId);
			setDocs(res.documents);
			if (!onOpenDocumentTab) {
				setSelectedDocId((prev) =>
					prev && res.documents.some((d) => d.id === prev) ? prev : (res.documents[0]?.id ?? null),
				);
			}
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [spaceId, workspaceId, onOpenDocumentTab]);

	useEffect(() => {
		if (isEditing) return;
		void loadSpaceDocs();
	}, [loadSpaceDocs, refreshToken, isEditing]);

	const filteredDocs = useMemo(() => filterSpaceDocs(docs, query, docTypeFilter), [docs, query, docTypeFilter]);
	const pinnedIds = useMemo(() => runArtifactDocIds(runs), [runs]);
	const { pinned, groups } = useMemo(() => groupSpaceDocs(filteredDocs, pinnedIds), [filteredDocs, pinnedIds]);
	const searching = query.trim().length > 0;

	const openDoc = (doc: SpaceDocumentMetaDto) => {
		if (onOpenDocumentTab) onOpenDocumentTab(doc);
		else setSelectedDocId(doc.id);
	};
	const docRow = (doc: SpaceDocumentMetaDto) => (
		<li key={doc.id} className="group flex items-center rounded-md hover:bg-hover">
			<button
				type="button"
				title={`${doc.filePath} · v${doc.revision}`}
				className="flex-1 min-w-0 border-0 bg-transparent px-2 py-1 flex items-center gap-1.5 text-left cursor-pointer"
				onClick={() => openDoc(doc)}
			>
				<span className="flex-1 min-w-0 truncate text-xs text-ink">{doc.title}</span>
				{doc.docType === "artifacts" && (
					<Badge size="xs" tone="accent">
						{spaceDocTypeLabel(doc.docType)}
					</Badge>
				)}
				<span className="shrink-0 text-micro text-ink-muted">{formatRelativeTime(doc.updatedAt)}</span>
			</button>
			{onAddToChat && (
				<button
					type="button"
					aria-label={`加入对话：${doc.title}`}
					title="作为引用加入对话，发送时由 Main 用 read_space 阅读"
					className="shrink-0 border-0 bg-transparent px-1.5 text-sm leading-none text-accent cursor-pointer opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
					onClick={() => onAddToChat(doc)}
				>
					+
				</button>
			)}
		</li>
	);

	if (!onOpenDocumentTab && selectedDocId) {
		return (
			<div className="flex-1 min-h-0 flex flex-col overflow-hidden">
				<div className="px-3 py-2 border-b border-line bg-surface flex items-center justify-between gap-2 shrink-0">
					<button
						type="button"
						className="border-0 bg-transparent p-0 text-xs text-accent hover:underline cursor-pointer"
						onClick={() => setSelectedDocId(null)}
					>
						← 返回文档列表（{docs.length}）
					</button>
					<Button size="xs" variant="secondary" disabled={loading} onClick={() => void loadSpaceDocs()}>
						刷新
					</Button>
				</div>
				<div className="flex-1 min-h-0 flex flex-col overflow-hidden">
					<MatterDocSidePane
						activeDocId={selectedDocId}
						isActive
						openNonce={refreshToken}
						workspaces={workspaces}
						memberName={memberName}
						readOnly={readOnly}
						onEditingChange={(_docId, editing) => setIsEditing(editing)}
						onOpenFullSpace={(docId) => onOpenFullSpace(docId)}
					/>
				</div>
			</div>
		);
	}

	return (
		<div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-3.5 gap-3">
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5">
					<h2 className="m-0 text-xs font-semibold text-ink">资料空间</h2>
					<Badge size="xs" tone="neutral">
						{docs.length}
					</Badge>
				</div>
				<div className="flex items-center gap-1.5">
					{resolvedSpaceId && (
						<Button size="xs" variant="secondary" onClick={() => onOpenFullSpace(resolvedSpaceId)}>
							完整空间
						</Button>
					)}
					<Button size="xs" variant="secondary" disabled={loading} onClick={() => void loadSpaceDocs()}>
						{loading ? "加载中…" : "刷新"}
					</Button>
				</div>
			</div>

			{docs.length > 0 && (
				<div className="flex items-center gap-1.5">
					<Input
						size="sm"
						className="flex-1 min-w-0"
						aria-label="搜索文档标题或目录"
						placeholder="搜索标题或目录"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
					<fieldset className="border-0 p-0 m-0 flex items-center gap-0.5 shrink-0" aria-label="按分类筛选">
						{(
							[
								{ id: "all", label: "全部" },
								{ id: "docs", label: "文档" },
								{ id: "artifacts", label: "成果" },
							] as const
						).map((item) => (
							<button
								key={item.id}
								type="button"
								aria-pressed={docTypeFilter === item.id}
								className={cn(
									"border rounded-md px-1.5 py-0.5 text-micro cursor-pointer transition-colors",
									docTypeFilter === item.id
										? "bg-stage border-accent-border text-ink font-semibold"
										: "border-transparent bg-transparent text-ink-muted hover:text-ink",
								)}
								onClick={() => setDocTypeFilter(item.id)}
							>
								{item.label}
							</button>
						))}
					</fieldset>
				</div>
			)}

			{error && <p className="m-0 text-xs text-danger-text">{error}</p>}

			{!resolvedSpaceId ? (
				<p className="m-0 text-micro text-ink-muted">
					当前对话尚未关联资料空间；调用 <code>save_space_page</code> 后将自动初始化资料空间。
				</p>
			) : docs.length === 0 ? (
				<p className="m-0 text-micro text-ink-muted">
					暂无文档。Main 与子 Agent 可通过 <code>save_space_page</code> 写入各自目录的 <code>docs/</code> 与{" "}
					<code>artifacts/</code>。
				</p>
			) : filteredDocs.length === 0 ? (
				<p className="m-0 text-micro text-ink-muted">没有匹配的文档。</p>
			) : (
				<div className="flex flex-col gap-2">
					{pinned.length > 0 && (
						<section
							aria-label={pinnedLabel}
							className="rounded-lg border border-accent-border bg-accent-soft/40 p-1.5"
						>
							<h3 className="m-0 px-2 pb-1 text-micro font-semibold text-accent">
								{pinnedLabel} · {pinned.length}
							</h3>
							<ul className="m-0 p-0 list-none flex flex-col">{pinned.map(docRow)}</ul>
						</section>
					)}
					{groups.map((group, index) => {
						const open = searching || (groupOpen[group.ownerDir] ?? index < EXPANDED_GROUPS);
						return (
							<section key={group.ownerDir} aria-label={group.label}>
								<button
									type="button"
									aria-expanded={open}
									className="w-full border-0 bg-transparent px-1 py-1 flex items-center gap-1.5 text-left cursor-pointer text-ink-secondary hover:text-ink"
									onClick={() => setGroupOpen((prev) => ({ ...prev, [group.ownerDir]: !open }))}
								>
									<span aria-hidden="true" className="text-micro w-3">
										{open ? "▾" : "▸"}
									</span>
									<span className="text-xs font-semibold">{group.label}</span>
									<span className="text-micro text-ink-muted">{group.docs.length} 篇</span>
									<span className="ml-auto text-micro text-ink-muted">
										{formatRelativeTime(group.latestAt)}
									</span>
								</button>
								{open && <ul className="m-0 p-0 pl-3 list-none flex flex-col">{group.docs.map(docRow)}</ul>}
							</section>
						);
					})}
				</div>
			)}
		</div>
	);
}
