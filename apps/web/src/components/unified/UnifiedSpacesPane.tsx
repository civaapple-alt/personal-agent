import { useCallback, useEffect, useState } from "react";
import { listSpaceDocuments, listSpaces, type SpaceDocumentMetaDto, spaceDocTypeLabel } from "../../api/space.ts";
import { Badge, Button } from "../../primitives/index.ts";
import { selectMemberName, useSessionStore } from "../../stores/index.ts";
import { cn } from "../../utils/cn.ts";
import { MatterDocSidePane } from "../chat/MatterDocSidePane.tsx";

interface UnifiedSpacesPaneProps {
	spaceId: string | null;
	workspaceId: string | null;
	refreshToken: number;
	onOpenFullSpace: (docOrSpaceId?: string) => void;
}

/** Right-pane Git Spaces viewer/editor for UnifiedProjectView (reuses MatterDocSidePane for inline editing and Git diff). */
export function UnifiedSpacesPane({ spaceId, workspaceId, refreshToken, onOpenFullSpace }: UnifiedSpacesPaneProps) {
	const bootstrap = useSessionStore((s) => s.bootstrap);
	const workspaces = bootstrap?.workspaces ?? [];
	const memberName = (id: string) => selectMemberName(bootstrap, id);

	const [resolvedSpaceId, setResolvedSpaceId] = useState<string | null>(spaceId);
	const [docs, setDocs] = useState<SpaceDocumentMetaDto[]>([]);
	const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [isEditing, setIsEditing] = useState(false);

	const loadSpaceDocs = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			let targetSpaceId = spaceId;
			if (!targetSpaceId && workspaceId) {
				const spacesRes = await listSpaces();
				const wsSpace = spacesRes.spaces.find((s) => s.kind === "workspace" && s.workspaceId === workspaceId);
				targetSpaceId = wsSpace?.id ?? null;
			}
			setResolvedSpaceId(targetSpaceId);
			if (!targetSpaceId) {
				setDocs([]);
				setSelectedDocId(null);
				return;
			}
			const res = await listSpaceDocuments(targetSpaceId);
			setDocs(res.documents);
			setSelectedDocId((prev) =>
				prev && res.documents.some((d) => d.id === prev) ? prev : (res.documents[0]?.id ?? null),
			);
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [spaceId, workspaceId]);

	useEffect(() => {
		if (isEditing) return;
		void loadSpaceDocs();
	}, [loadSpaceDocs, refreshToken, isEditing]);

	if (selectedDocId) {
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
					<h2 className="m-0 text-xs font-semibold text-ink">资料空间文档</h2>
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

			{error && <p className="m-0 text-xs text-danger-text">{error}</p>}

			{!resolvedSpaceId ? (
				<p className="m-0 text-micro text-ink-muted">
					当前对话尚未关联资料空间；调用 <code>save_space_page</code> 后将自动初始化 Git 空间。
				</p>
			) : docs.length === 0 ? (
				<p className="m-0 text-micro text-ink-muted">
					暂无文档。Main Agent 可通过 <code>save_space_page</code> 保存方案、规格或决策文档。
				</p>
			) : (
				<div className="flex flex-col gap-1.5">
					{docs.map((doc) => (
						<button
							key={doc.id}
							type="button"
							className={cn(
								"w-full text-left rounded-md border border-line bg-stage px-2.5 py-2 flex flex-col gap-1 hover:border-accent-border cursor-pointer",
							)}
							onClick={() => setSelectedDocId(doc.id)}
						>
							<div className="flex items-center justify-between gap-1.5">
								<strong className="text-xs text-ink truncate">{doc.title}</strong>
								<Badge size="xs" tone="neutral">
									{spaceDocTypeLabel(doc.docType)}
								</Badge>
							</div>
							<div className="flex items-center justify-between gap-1 text-micro text-ink-muted">
								<span>v{doc.revision}</span>
								<span className="truncate">{doc.headCommit ? doc.headCommit.slice(0, 7) : ""}</span>
							</div>
						</button>
					))}
				</div>
			)}
		</div>
	);
}
