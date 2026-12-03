/** Directory-isolated Space tool bridge (`read_space` / `save_space_page`) for unified runs (P-1010). */

import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import {
	normalizeSpaceDocumentType,
	normalizeSpaceOwnerDir,
	type SpaceDocumentType,
	type SpaceEntryKind,
} from "@pa/contracts/space";
import type { SpaceDocument } from "../../storage/repos/space-types.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";

export interface ReadSpaceArgs {
	pageId?: string;
	ownerDir?: string;
	docType?: SpaceDocumentType;
	subPath?: string;
}

export interface SaveSpacePageArgs {
	title: string;
	ownerDir?: string;
	docType?: SpaceDocumentType;
	entryKind?: SpaceEntryKind;
	filePath?: string;
	content?: string;
	sourcePath?: string;
	files?: Array<{ path: string; content: string }>;
	summary?: string;
	pageId?: string;
	revision?: number;
}

export interface UnifiedSpaceTools {
	spaceId: string;
	allowedOwnerDir: string;
	canSaveSpace: boolean;
	readSpace(args: ReadSpaceArgs): Promise<unknown>;
	saveSpacePage(args: SaveSpacePageArgs): Promise<unknown>;
}

const VALID_DOC_TYPES = new Set<SpaceDocumentType>(["docs", "artifacts"]);

function normalizeDocType(raw: unknown): SpaceDocumentType | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim().toLowerCase();
	return VALID_DOC_TYPES.has(trimmed as SpaceDocumentType) ? (trimmed as SpaceDocumentType) : undefined;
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

/** Resolves the Space ID backing a unified Project or personal repository Chat. Subagents never fall back to user personal space. */
export function resolveUnifiedSpaceId(
	store: PersonalAgentStore,
	ctx: { projectId: string | null; workspaceId: string | null; userId: string; isSubagent?: boolean },
): string | null {
	if (ctx.projectId) {
		const project = store.unified.getProject(ctx.projectId);
		if (project?.sharedSpaceId) {
			return project.sharedSpaceId;
		}
		if (project) {
			return store.spaces.ensureProjectSpace({
				id: project.id,
				name: project.name,
				orgId: project.orgId,
				ownerUserId: project.orgId ? null : project.createdByUserId,
				createdBy: project.createdByUserId,
			}).id;
		}
	}
	// Lightweight (non-Project) specialists share the workspace/user Space with Main;
	// only refuse Space when there is no workspace and no user fallback (avoid null tools).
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
	if (ctx.isSubagent && !ctx.userId) {
		return null;
	}
	const user = store.getUserById(ctx.userId);
	return store.spaces.ensureUserSpace({ id: ctx.userId, displayName: user?.displayName ?? ctx.userId }).id;
}

/** Creates directory-isolated `read_space` and `save_space_page` handlers for a unified turn. */
export function createUnifiedSpaceTools(options: {
	store: PersonalAgentStore;
	spaceId: string;
	cwd: string;
	orgId?: string | null;
	workspaceId?: string | null;
	actorId: string;
	actorName: string;
	allowedOwnerDir?: string;
	canSaveSpace: boolean;
	onSpacePageUpdated?: (payload: { spaceId: string; documentId: string }) => void;
}): UnifiedSpaceTools {
	const { store, spaceId, cwd, orgId, workspaceId, actorId, canSaveSpace, onSpacePageUpdated } = options;
	const allowedOwnerDir = normalizeSpaceOwnerDir(options.allowedOwnerDir, "main");

	return {
		spaceId,
		allowedOwnerDir,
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
			const ownerDir =
				typeof args.ownerDir === "string" && args.ownerDir.trim()
					? normalizeSpaceOwnerDir(args.ownerDir)
					: undefined;
			const pages = store.spaces.listDocuments({ spaceId, docType, ownerDir });
			return { spaceId, allowedOwnerDir, pages };
		},

		async saveSpacePage(args: SaveSpacePageArgs): Promise<unknown> {
			if (!canSaveSpace) {
				throw new Error("当前 Agent 未获授权调用 save_space_page");
			}
			const title = typeof args.title === "string" ? args.title.trim() : "";
			if (!title) {
				throw new Error("save_space_page 必须提供非空 title");
			}
			const docType = normalizeSpaceDocumentType(args.docType, "docs");
			const entryKind: SpaceEntryKind = args.entryKind === "folder" || Array.isArray(args.files) ? "folder" : "file";
			const requestedOwnerDir =
				typeof args.ownerDir === "string" && args.ownerDir.trim() ? args.ownerDir.trim() : allowedOwnerDir;
			const requestedFilePath =
				typeof args.filePath === "string" && args.filePath.trim() ? args.filePath.trim() : undefined;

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

			let doc: SpaceDocument | null;
			if (pageId) {
				const previous = await store.spaces.getDocument(pageId);
				if (!previous || previous.spaceId !== spaceId) {
					throw new Error(`未找到当前空间内的文档：${pageId}`);
				}
				const expectedRevision = typeof args.revision === "number" ? args.revision : previous.revision;
				doc = await store.spaces.updateDocument(previous.id, {
					revision: expectedRevision,
					allowedOwnerDir,
					title,
					docType,
					content,
					...(linkedFilePath
						? { linkedOrgId: orgId ?? null, linkedWorkspaceId: workspaceId ?? null, linkedFilePath }
						: {}),
					actorId,
				});
				if (!doc) {
					throw new Error("文档修订号已变更，请先调用 read_space 读取最新 revision 后重试");
				}
			} else {
				doc = await store.spaces.createDocument({
					spaceId,
					ownerDir: requestedOwnerDir,
					allowedOwnerDir,
					filePath: requestedFilePath,
					title,
					docType,
					entryKind,
					content: content || `# ${title}\n`,
					extraFiles,
					...(linkedFilePath
						? { linkedOrgId: orgId ?? null, linkedWorkspaceId: workspaceId ?? null, linkedFilePath }
						: {}),
					actorId,
				});
			}

			onSpacePageUpdated?.({ spaceId: doc.spaceId, documentId: doc.id });
			return { page: doc };
		},
	};
}
