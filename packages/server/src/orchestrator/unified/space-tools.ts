/** Git Space tool bridge (`read_space` / `save_space_page`) for P-1005 unified runs. */

import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { SpaceDocumentType, SpaceEntryKind } from "@pa/contracts/space";
import type { SpaceDocument } from "../../storage/repos/space-types.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";

export interface ReadSpaceArgs {
	pageId?: string;
	docType?: SpaceDocumentType;
	subPath?: string;
}

export interface SaveSpacePageArgs {
	title: string;
	docType?: SpaceDocumentType;
	entryKind?: SpaceEntryKind;
	content?: string;
	sourcePath?: string;
	files?: Array<{ path: string; content: string }>;
	summary?: string;
	changeNote?: string;
	pageId?: string;
	revision?: number;
}

export interface UnifiedSpaceTools {
	spaceId: string;
	canSaveSpace: boolean;
	readSpace(args: ReadSpaceArgs): Promise<unknown>;
	saveSpacePage(args: SaveSpacePageArgs): Promise<unknown>;
}

const VALID_DOC_TYPES = new Set<SpaceDocumentType>(["plan", "spec", "decision", "rule", "note"]);

function normalizeDocType(raw: unknown): SpaceDocumentType | undefined {
	if (typeof raw !== "string") return undefined;
	return VALID_DOC_TYPES.has(raw as SpaceDocumentType) ? (raw as SpaceDocumentType) : undefined;
}

function readSafeWorkspaceFile(cwd: string, sourcePath: string): { content: string; linkedFilePath: string } {
	const root = resolve(cwd);
	const full = isAbsolute(sourcePath) ? resolve(sourcePath) : resolve(root, sourcePath);
	const rel = relative(root, full);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
		throw new Error(`sourcePath 必须位于当前工作区目录内：${sourcePath}`);
	}
	const content = readFileSync(full, "utf8");
	return { content, linkedFilePath: rel.replaceAll("\\", "/") };
}

/** Resolves the Git Space ID backing a unified Project or personal repository Chat. */
export function resolveUnifiedSpaceId(
	store: PersonalAgentStore,
	ctx: { projectId: string | null; workspaceId: string | null; userId: string },
): string {
	if (ctx.projectId) {
		const project = store.unified.getProject(ctx.projectId);
		if (project?.sharedSpaceId) {
			return project.sharedSpaceId;
		}
	}
	if (ctx.workspaceId) {
		const ws = store.getWorkspace(ctx.workspaceId);
		if (ws) {
			return store.spaces.ensureWorkspaceSpace({
				id: ws.id,
				name: ws.name,
				orgId: ws.orgId,
				visibility: ws.visibility ?? "org",
			}).id;
		}
	}
	const user = store.getUserById(ctx.userId);
	return store.spaces.ensureUserSpace({ id: ctx.userId, displayName: user?.displayName ?? ctx.userId }).id;
}

/** Creates scoped `read_space` and `save_space_page` handlers for a unified turn. */
export function createUnifiedSpaceTools(options: {
	store: PersonalAgentStore;
	spaceId: string;
	cwd: string;
	orgId?: string | null;
	workspaceId?: string | null;
	actorId: string;
	actorName: string;
	canSaveSpace: boolean;
	onSpacePageUpdated?: (payload: { spaceId: string; documentId: string }) => void;
}): UnifiedSpaceTools {
	const { store, spaceId, cwd, orgId, workspaceId, actorId, actorName, canSaveSpace, onSpacePageUpdated } = options;

	return {
		spaceId,
		canSaveSpace,

		async readSpace(args: ReadSpaceArgs): Promise<unknown> {
			const pageId = typeof args.pageId === "string" ? args.pageId.trim() : "";
			if (pageId) {
				const doc = await store.spaces.getDocument(pageId);
				if (!doc || doc.spaceId !== spaceId) {
					throw new Error(`未找到当前空间内的文档：${pageId}`);
				}
				const subPath = typeof args.subPath === "string" ? args.subPath.trim() : "";
				if (subPath && doc.entryKind === "folder") {
					const fileContent = await store.spaces.readDocumentFile(doc.id, subPath);
					if (fileContent === null) {
						throw new Error(`目录文档内未找到文件：${subPath}`);
					}
					return { page: doc, subPath, content: fileContent };
				}
				return { page: doc };
			}
			const docType = normalizeDocType(args.docType);
			const pages = store.spaces.listDocuments({ spaceId, docType });
			return { spaceId, pages };
		},

		async saveSpacePage(args: SaveSpacePageArgs): Promise<unknown> {
			if (!canSaveSpace) {
				throw new Error("当前 Agent 未获授权调用 save_space_page（仅 Main 或显式授权 Profile 可写入资料空间）");
			}
			const title = typeof args.title === "string" ? args.title.trim() : "";
			if (!title) {
				throw new Error("save_space_page 必须提供非空 title");
			}
			const docType = normalizeDocType(args.docType) ?? "note";
			const entryKind: SpaceEntryKind = args.entryKind === "folder" || Array.isArray(args.files) ? "folder" : "file";

			let content = typeof args.content === "string" ? args.content : "";
			let linkedFilePath: string | null = null;
			if (!content && typeof args.sourcePath === "string" && args.sourcePath.trim()) {
				const loaded = readSafeWorkspaceFile(cwd, args.sourcePath.trim());
				content = loaded.content;
				linkedFilePath = loaded.linkedFilePath;
			}
			const extraFiles = Array.isArray(args.files)
				? args.files
						.filter(
							(f): f is { path: string; content: string } =>
								Boolean(f) && typeof f.path === "string" && typeof f.content === "string",
						)
						.map((f) => ({ subPath: f.path, content: f.content }))
				: undefined;

			if (!content && (!extraFiles || extraFiles.length === 0)) {
				throw new Error("save_space_page 需要提供 content、sourcePath 或 files");
			}

			const pageId = typeof args.pageId === "string" ? args.pageId.trim() : "";
			const commitMessage =
				typeof args.changeNote === "string" && args.changeNote.trim()
					? args.changeNote.trim()
					: pageId
						? `Update ${title}`
						: `Create ${title}`;

			let doc: SpaceDocument | null;
			if (pageId) {
				const previous = await store.spaces.getDocument(pageId);
				if (!previous || previous.spaceId !== spaceId) {
					throw new Error(`未找到当前空间内的文档：${pageId}`);
				}
				const expectedRevision = typeof args.revision === "number" ? args.revision : previous.revision;
				doc = await store.spaces.updateDocument(previous.id, {
					revision: expectedRevision,
					title,
					docType,
					content,
					...(linkedFilePath
						? { linkedOrgId: orgId ?? null, linkedWorkspaceId: workspaceId ?? null, linkedFilePath }
						: {}),
					actorId,
					actorName,
					commitMessage,
				});
				if (!doc) {
					throw new Error("文档修订号已变更，请先调用 read_space 读取最新 revision 后重试");
				}
			} else {
				doc = await store.spaces.createDocument({
					spaceId,
					title,
					docType,
					entryKind,
					content: content || `# ${title}\n`,
					extraFiles,
					...(linkedFilePath
						? { linkedOrgId: orgId ?? null, linkedWorkspaceId: workspaceId ?? null, linkedFilePath }
						: {}),
					actorId,
					actorName,
					commitMessage,
				});
			}

			onSpacePageUpdated?.({ spaceId: doc.spaceId, documentId: doc.id });
			return { page: doc };
		},
	};
}
