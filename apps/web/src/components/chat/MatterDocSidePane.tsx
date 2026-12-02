import { useCallback, useEffect, useId, useState } from "react";
import {
	getSpaceDocument,
	SPACE_DOC_TYPE_OPTIONS,
	type SpaceDocumentDto,
	type SpaceDocumentFileDto,
	type SpaceDocumentType,
	spaceDocTypeLabel,
	updateSpaceDocument,
} from "../../api/space.ts";
import { resolveApiUrl, type WorkspaceDto } from "../../api.ts";
import { MarkdownView } from "../../MarkdownView.tsx";
import {
	Badge,
	type BadgeTone,
	Banner,
	Button,
	FieldGroup,
	IconButton,
	Input,
	Select,
	Textarea,
} from "../../primitives/index.ts";
import { SpaceFolderFilesPanel } from "../SpaceFolderFilesPanel.tsx";

interface MatterDocSidePaneProps {
	activeDocId: string;
	isActive: boolean;
	onEditingChange: (docId: string, editing: boolean) => void;
	openNonce?: number;
	workspaces: WorkspaceDto[];
	memberName: (id: string) => string;
	onOpenFullSpace: (docId: string) => void;
	readOnly?: boolean;
}

const DOC_TYPE_TONE: Record<SpaceDocumentType, BadgeTone> = {
	docs: "info",
	artifacts: "accent",
};

/** Right-hand split document pane inside a Project/Chat: supports live SSE refresh, inline editing, and folder artifacts. */
export function MatterDocSidePane({
	activeDocId,
	isActive,
	onEditingChange,
	openNonce = 0,
	workspaces,
	memberName,
	onOpenFullSpace,
	readOnly = false,
}: MatterDocSidePaneProps) {
	const [doc, setDoc] = useState<SpaceDocumentDto | null>(null);
	const [docFiles, setDocFiles] = useState<SpaceDocumentFileDto[]>([]);
	const [previewEntryPath, setPreviewEntryPath] = useState<string | null>(null);
	const [canWrite, setCanWrite] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");

	const [editing, setEditing] = useState(false);
	const [title, setTitle] = useState("");
	const [docType, setDocType] = useState<SpaceDocumentType>("docs");
	const [content, setContent] = useState("");
	const [linkedWorkspaceId, setLinkedWorkspaceId] = useState("");
	const [linkedFilePath, setLinkedFilePath] = useState("");
	const [saving, setSaving] = useState(false);

	const titleInputId = useId();
	const typeInputId = useId();
	const contentInputId = useId();
	const wsInputId = useId();
	const fileInputId = useId();

	const loadDoc = useCallback(async (docId: string) => {
		setLoading(true);
		setError("");
		try {
			const docRes = await getSpaceDocument(docId);
			setDoc(docRes.document);
			setDocFiles(docRes.files ?? []);
			setPreviewEntryPath(docRes.previewEntryPath ?? null);
			setCanWrite(docRes.canWrite);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!isActive || editing) return;
		void openNonce;
		void loadDoc(activeDocId);
	}, [activeDocId, openNonce, loadDoc, isActive, editing]);

	useEffect(() => {
		onEditingChange(activeDocId, editing);
		return () => onEditingChange(activeDocId, false);
	}, [activeDocId, editing, onEditingChange]);

	useEffect(() => {
		if (!isActive) return;
		const events = new EventSource(resolveApiUrl("/api/events"));
		const sync = () => {
			if (!editing) {
				void loadDoc(activeDocId);
			}
		};
		events.addEventListener("space_page_updated", sync);
		events.addEventListener("unified_chat_settled", sync);
		return () => {
			events.close();
		};
	}, [activeDocId, editing, loadDoc, isActive]);

	const handleSave = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!doc) return;
		setSaving(true);
		setError("");
		const matchedWs = linkedWorkspaceId ? workspaces.find((w) => w.id === linkedWorkspaceId) : null;
		try {
			await updateSpaceDocument(doc.id, {
				revision: doc.revision,
				title,
				docType,
				content,
				linkedOrgId: linkedFilePath.trim() ? (matchedWs?.orgId ?? doc.linkedOrgId) : null,
				linkedWorkspaceId: linkedFilePath.trim() ? linkedWorkspaceId || null : null,
				linkedFilePath: linkedFilePath.trim() || null,
			});
			setEditing(false);
			await loadDoc(doc.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	};

	const resolveLabel = (actorId: string) => {
		const name = memberName(actorId);
		return name || actorId;
	};

	const effectiveCanWrite = canWrite && !readOnly;

	return (
		<aside className="flex flex-col min-w-0 min-h-0 h-full bg-surface overflow-hidden" aria-label="空间文档侧栏">
			<div className="flex items-center justify-end gap-0.5 px-3 py-1 border-b border-line bg-stage shrink-0">
				<IconButton
					variant="ghost"
					size="sm"
					title="刷新最新内容"
					aria-label="刷新最新内容"
					disabled={editing}
					onClick={() => void loadDoc(activeDocId)}
				>
					↻
				</IconButton>
				<IconButton
					variant="ghost"
					size="sm"
					title="在完整资料空间打开"
					aria-label="在完整资料空间打开"
					onClick={() => onOpenFullSpace(activeDocId)}
				>
					↗
				</IconButton>
			</div>

			<div className="flex-1 overflow-y-auto px-5 pt-4 pb-8 overscroll-contain">
				{error && (
					<Banner tone="danger" className="mb-3">
						{error}
					</Banner>
				)}
				{loading && !doc ? (
					<p className="m-0 text-xs text-ink-muted">正在加载文档…</p>
				) : editing && doc ? (
					<form className="flex flex-col gap-4" onSubmit={(e) => void handleSave(e)}>
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
							<FieldGroup label="标题" htmlFor={titleInputId} className="sm:col-span-2">
								<Input
									id={titleInputId}
									value={title}
									onChange={(e) => setTitle(e.target.value)}
									maxLength={200}
									required
								/>
							</FieldGroup>
							<FieldGroup label="目录分类" htmlFor={typeInputId}>
								<Select
									id={typeInputId}
									value={docType}
									onChange={(e) => setDocType(e.target.value as SpaceDocumentType)}
								>
									{SPACE_DOC_TYPE_OPTIONS.map((opt) => (
										<option key={opt.value} value={opt.value}>
											{opt.label}
										</option>
									))}
								</Select>
							</FieldGroup>
						</div>
						<FieldGroup label="正文（Markdown）" htmlFor={contentInputId}>
							<Textarea
								id={contentInputId}
								className="min-h-[360px]"
								value={content}
								onChange={(e) => setContent(e.target.value)}
								placeholder="支持 Markdown"
							/>
						</FieldGroup>
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
							<FieldGroup label="关联仓库" htmlFor={wsInputId}>
								<Select
									id={wsInputId}
									value={linkedWorkspaceId}
									onChange={(e) => setLinkedWorkspaceId(e.target.value)}
								>
									<option value="">不关联</option>
									{workspaces.map((ws) => (
										<option key={ws.id} value={ws.id}>
											{ws.name}
										</option>
									))}
								</Select>
							</FieldGroup>
							<FieldGroup label="关联文件相对路径或链接" htmlFor={fileInputId} className="sm:col-span-2">
								<Input
									id={fileInputId}
									value={linkedFilePath}
									onChange={(e) => setLinkedFilePath(e.target.value)}
									placeholder="如 docs/plan.md"
									maxLength={300}
								/>
							</FieldGroup>
						</div>
						<div className="flex items-center gap-2.5 pt-1">
							<Button type="submit" variant="primary" size="xs" disabled={saving}>
								{saving ? "保存中…" : "保存"}
							</Button>
							<Button variant="secondary" size="xs" onClick={() => setEditing(false)} disabled={saving}>
								取消
							</Button>
						</div>
					</form>
				) : doc ? (
					<>
						<div className="flex items-start justify-between gap-3 pb-3.5 border-b border-line">
							<div className="min-w-0 flex-1">
								<h2 className="m-0 text-lg font-semibold leading-snug text-ink">{doc.title}</h2>
								<div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs">
									<Badge tone={DOC_TYPE_TONE[doc.docType]} size="xs">
										{spaceDocTypeLabel(doc.docType)}
									</Badge>
									<Badge tone="neutral" size="xs" className="font-mono">
										{doc.ownerDir}
									</Badge>
									<Badge tone="neutral" size="xs" className="font-mono">
										rev {doc.revision}
									</Badge>
									{doc.linkedFilePath && (
										<Badge tone="neutral" size="xs">
											关联：
											{doc.linkedWorkspaceId
												? `${workspaces.find((w) => w.id === doc.linkedWorkspaceId)?.name ?? doc.linkedWorkspaceId} / `
												: ""}
											<code className="font-mono">{doc.linkedFilePath}</code>
										</Badge>
									)}
									<span className="text-xs text-ink-muted">
										{resolveLabel(doc.updatedBy)} · {new Date(doc.updatedAt).toLocaleString()}
									</span>
								</div>
							</div>
							{effectiveCanWrite && (
								<Button
									variant="secondary"
									size="xs"
									onClick={() => {
										setTitle(doc.title);
										setDocType(doc.docType);
										setContent(doc.content);
										setLinkedWorkspaceId(doc.linkedWorkspaceId ?? "");
										setLinkedFilePath(doc.linkedFilePath ?? "");
										setEditing(true);
									}}
								>
									编辑
								</Button>
							)}
						</div>

						{doc.entryKind === "folder" ? (
							<SpaceFolderFilesPanel
								docId={doc.id}
								readmeContent={doc.content}
								files={docFiles}
								previewEntryPath={previewEntryPath}
								canWrite={effectiveCanWrite}
								onChanged={() => loadDoc(activeDocId)}
							/>
						) : (
							<div className="mt-4">
								<MarkdownView content={doc.content || "（空白）"} />
							</div>
						)}
					</>
				) : (
					<p className="m-0 text-xs text-ink-muted">未能加载文档。</p>
				)}
			</div>
		</aside>
	);
}
