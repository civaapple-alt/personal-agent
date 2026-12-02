import {
	type SpaceDocumentDto,
	type SpaceDocumentFileDto,
	type SpaceDocumentType,
	spaceDocTypeLabel,
} from "../../api/space.ts";
import type { BootstrapPayload } from "../../api.ts";
import { MarkdownView } from "../../MarkdownView.tsx";
import { Badge, type BadgeTone, Button } from "../../primitives/index.ts";
import { SpaceFolderFilesPanel } from "../SpaceFolderFilesPanel.tsx";

const DOC_TYPE_TONE: Record<SpaceDocumentType, BadgeTone> = {
	docs: "info",
	artifacts: "accent",
};

export interface SpaceDocumentDetailPaneProps {
	bootstrap: BootstrapPayload | null;
	selectedDoc: SpaceDocumentDto;
	spaceNameById: Map<string, string>;
	docFiles: SpaceDocumentFileDto[];
	docPreviewPath: string | null;
	docCanWrite: boolean;
	busy: boolean;
	resolveActorLabel: (actorId: string) => string | undefined;
	onPromoteToFolder: () => void;
	onStartEdit: () => void;
	onOpenMatter: (matterId: string) => void;
	onReloadFolderFiles: () => Promise<void>;
}

export function SpaceDocumentDetailPane({
	bootstrap,
	selectedDoc,
	spaceNameById,
	docFiles,
	docPreviewPath,
	docCanWrite,
	busy,
	resolveActorLabel,
	onPromoteToFolder,
	onStartEdit,
	onOpenMatter,
	onReloadFolderFiles,
}: SpaceDocumentDetailPaneProps) {
	return (
		<>
			<div className="flex items-start justify-between gap-3 flex-wrap pb-3 border-b border-line">
				<div className="min-w-0 flex-1">
					<h2 className="m-0 text-lg font-semibold text-ink leading-snug">{selectedDoc.title}</h2>
					<div className="flex flex-wrap items-center gap-1.5 mt-2 text-xs">
						<Badge tone={DOC_TYPE_TONE[selectedDoc.docType]} dot size="xs">
							{spaceDocTypeLabel(selectedDoc.docType)}
						</Badge>
						<Badge tone="neutral" size="xs" className="font-mono">
							{selectedDoc.ownerDir}
						</Badge>
						<Badge tone="neutral" size="xs">
							{spaceNameById.get(selectedDoc.spaceId) ?? selectedDoc.spaceId}
						</Badge>
						<Badge tone="neutral" size="xs" className="font-mono">
							rev {selectedDoc.revision}
						</Badge>
						{selectedDoc.linkedFilePath && (
							<Badge tone="info" size="xs">
								关联：
								{selectedDoc.linkedWorkspaceId
									? `${bootstrap?.workspaces.find((w) => w.id === selectedDoc.linkedWorkspaceId)?.name ?? selectedDoc.linkedWorkspaceId} / `
									: ""}
								<code className="font-mono">{selectedDoc.linkedFilePath}</code>
							</Badge>
						)}
						<span className="text-xs text-ink-muted">
							最近更新：{resolveActorLabel(selectedDoc.updatedBy)} ·{" "}
							{new Date(selectedDoc.updatedAt).toLocaleString()}
						</span>
					</div>
				</div>
				{docCanWrite && (
					<div className="flex items-center gap-2 shrink-0">
						{selectedDoc.entryKind === "file" && (
							<Button
								variant="secondary"
								size="xs"
								disabled={busy}
								title="转为目录条目，便于追加参考文件或静态演示站点"
								onClick={onPromoteToFolder}
							>
								转为目录条目
							</Button>
						)}
						<Button variant="secondary" size="sm" onClick={onStartEdit}>
							{selectedDoc.entryKind === "folder" ? "编辑主说明" : "编辑"}
						</Button>
					</div>
				)}
			</div>

			{selectedDoc.matterId && (
				<div className="mt-2.5">
					<Button variant="inline" size="xs" onClick={() => onOpenMatter(selectedDoc.matterId!)}>
						查看来源事项 →
					</Button>
				</div>
			)}

			{selectedDoc.entryKind === "folder" ? (
				<SpaceFolderFilesPanel
					docId={selectedDoc.id}
					readmeContent={selectedDoc.content}
					files={docFiles}
					previewEntryPath={docPreviewPath}
					canWrite={docCanWrite}
					onChanged={onReloadFolderFiles}
				/>
			) : (
				<div className="my-5">
					<MarkdownView content={selectedDoc.content || "（空白）"} />
				</div>
			)}
		</>
	);
}
