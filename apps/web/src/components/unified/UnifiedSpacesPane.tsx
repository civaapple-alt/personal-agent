import { useCallback, useEffect, useMemo, useState } from "react";
import {
	listSpaceDocuments,
	resolveChatSpaceId,
	type SpaceDocumentMetaDto,
	type SpaceDocumentType,
	spaceDocTypeLabel,
} from "../../api/space.ts";
import { Badge, Button } from "../../primitives/index.ts";
import { selectMemberName, useSessionStore } from "../../stores/index.ts";
import { cn } from "../../utils/cn.ts";
import { MatterDocSidePane } from "../chat/MatterDocSidePane.tsx";

interface UnifiedSpacesPaneProps {
	spaceId: string | null;
	workspaceId: string | null;
	refreshToken: number;
	readOnly?: boolean;
	onOpenDocumentTab?: (doc: SpaceDocumentMetaDto) => void;
	/** Adds the doc to the composer as a `read_space` reference; omitted when the user cannot send. */
	onAddToChat?: (doc: SpaceDocumentMetaDto) => void;
	onOpenFullSpace: (docOrSpaceId?: string) => void;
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
}: UnifiedSpacesPaneProps) {
	const bootstrap = useSessionStore((s) => s.bootstrap);
	const workspaces = bootstrap?.workspaces ?? [];
	const memberName = (id: string) => selectMemberName(bootstrap, id);

	const [resolvedSpaceId, setResolvedSpaceId] = useState<string | null>(spaceId);
	const [docs, setDocs] = useState<SpaceDocumentMetaDto[]>([]);
	const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
	const [ownerFilter, setOwnerFilter] = useState<string>("all");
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

	const ownerDirs = useMemo(() => {
		const set = new Set<string>();
		for (const doc of docs) set.add(doc.ownerDir || "main");
		return Array.from(set).sort((a, b) => (a === "main" ? -1 : b === "main" ? 1 : a.localeCompare(b)));
	}, [docs]);

	const filteredDocs = useMemo(
		() =>
			docs.filter((doc) => {
				if (ownerFilter !== "all" && (doc.ownerDir || "main") !== ownerFilter) return false;
				if (docTypeFilter !== "all" && doc.docType !== docTypeFilter) return false;
				return true;
			}),
		[docs, ownerFilter, docTypeFilter],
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
						{filteredDocs.length}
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
				<div className="flex flex-col gap-1.5">
					<fieldset className="border-0 p-0 m-0 flex items-center gap-1 flex-wrap" aria-label="按目录筛选">
						{(["all", ...ownerDirs] as const).map((dir) => (
							<button
								key={dir}
								type="button"
								className={cn(
									"border rounded-pill px-2 py-0.5 text-micro cursor-pointer transition-colors font-mono",
									ownerFilter === dir
										? "bg-accent-soft border-accent-border text-accent font-semibold"
										: "border-line bg-stage text-ink-secondary hover:text-ink",
								)}
								onClick={() => setOwnerFilter(dir)}
							>
								{dir === "all" ? "全部目录" : dir}
							</button>
						))}
					</fieldset>
					<fieldset className="border-0 p-0 m-0 flex items-center gap-1" aria-label="按分类筛选">
						{(
							[
								{ id: "all", label: "全部" },
								{ id: "docs", label: "docs/" },
								{ id: "artifacts", label: "artifacts/" },
							] as const
						).map((item) => (
							<button
								key={item.id}
								type="button"
								className={cn(
									"border rounded-md px-2 py-0.5 text-micro cursor-pointer transition-colors",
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
			) : filteredDocs.length === 0 ? (
				<p className="m-0 text-micro text-ink-muted">
					暂无文档。Main 与子 Agent 可通过 <code>save_space_page</code> 写入各自目录的 <code>docs/</code> 与{" "}
					<code>artifacts/</code>。
				</p>
			) : (
				<div className="flex flex-col gap-1.5">
					{filteredDocs.map((doc) => (
						<div
							key={doc.id}
							className="w-full rounded-md border border-line bg-stage flex items-stretch hover:border-accent-border"
						>
							<button
								type="button"
								className="flex-1 min-w-0 text-left border-0 bg-transparent px-2.5 py-2 flex flex-col gap-1 cursor-pointer"
								onClick={() => {
									if (onOpenDocumentTab) {
										onOpenDocumentTab(doc);
									} else {
										setSelectedDocId(doc.id);
									}
								}}
							>
								<div className="flex items-center justify-between gap-1.5">
									<strong className="text-xs text-ink truncate">{doc.title}</strong>
									<Badge size="xs" tone={doc.docType === "artifacts" ? "accent" : "info"}>
										{spaceDocTypeLabel(doc.docType)}
									</Badge>
								</div>
								<div className="flex items-center justify-between gap-1 text-micro text-ink-muted font-mono">
									<span className="truncate">{doc.ownerDir}</span>
									<span className="shrink-0">v{doc.revision}</span>
								</div>
							</button>
							{onAddToChat && (
								<button
									type="button"
									title="作为引用加入对话，发送时由 Main 用 read_space 阅读"
									className="shrink-0 border-0 border-l border-line bg-transparent px-2 text-micro text-accent hover:bg-hover cursor-pointer"
									onClick={() => onAddToChat(doc)}
								>
									加入对话
								</button>
							)}
						</div>
					))}
				</div>
			)}
		</div>
	);
}
