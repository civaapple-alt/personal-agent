import { extname } from "node:path";
import type { Hono } from "hono";
import {
	normalizeSpaceDocumentType,
	normalizeSpaceEntryKind,
	normalizeSpaceOwnerDir,
	type SpaceDocumentType,
	SpacePathError,
	SpacePermissionError,
} from "../../storage/repos/space-repo.ts";
import {
	canAccessOrganization,
	canAccessSpace,
	canWriteSpace,
	getActorOrgRole,
	isViewerInAllOrgsOrTarget,
} from "../acl.ts";
import { isSuperAdminActor, type RequestActor, requireActiveActor } from "../auth.ts";
import { HttpRequestError } from "../http.ts";
import { type ApiRouterEnv, parseJsonBody } from "../router.ts";
import type { ServerRouteContext } from "./context.ts";

const PREVIEW_MIME_BY_EXT: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".mjs": "application/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".txt": "text/plain; charset=utf-8",
	".md": "text/markdown; charset=utf-8",
	".csv": "text/csv; charset=utf-8",
	".xml": "application/xml; charset=utf-8",
	".woff": "font/woff",
	".woff2": "font/woff2",
};

function canActorReadSpaceDoc(
	store: ServerRouteContext["store"],
	actor: RequestActor | null,
	document: { matterId: string | null },
): boolean {
	if (!document.matterId) return true;
	const project = store.unified.getProject(document.matterId);
	return project ? canAccessOrganization(store, actor, project.orgId) : true;
}

function rethrowSpaceError(error: unknown, fallbackMessage: string): never {
	if (error instanceof HttpRequestError) throw error;
	if (error instanceof SpacePermissionError) throw new HttpRequestError(403, error.message);
	if (error instanceof SpacePathError) throw new HttpRequestError(400, error.message);
	throw new HttpRequestError(400, error instanceof Error ? error.message : fallbackMessage);
}

/** Register directory-isolated Space document and folder routes (P-1010: zero Git repositories). */
export function registerSpaceRoutes(app: Hono<ApiRouterEnv>): void {
	app.get("/api/spaces", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		store.spaces.ensureAllDefaultSpaces();
		const spaces = store.spaces
			.listSpaces()
			.filter((space) => canAccessSpace(store, actor, space))
			.map((space) => ({
				...space,
				documentCount: store.spaces
					.listDocuments({ spaceId: space.id })
					.filter((doc) => canActorReadSpaceDoc(store, actor, doc)).length,
				canWrite: canWriteSpace(store, actor, space),
			}));
		return c.json({ spaces });
	});

	app.post("/api/spaces", async (c) => {
		const { store, broadcast } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		store.spaces.ensureAllDefaultSpaces();

		const body = await parseJsonBody(c);
		const name = typeof body.name === "string" ? body.name.trim() : "";
		const description = typeof body.description === "string" ? body.description.trim() : "";
		const visibility = body.visibility === "private" ? "private" : "org";
		const rawOrgId = typeof body.orgId === "string" && body.orgId.trim() ? body.orgId.trim() : null;

		if (!name || name.length > 100) {
			throw new HttpRequestError(400, "请提供空间名称（最多 100 字）");
		}
		if (description.length > 500) {
			throw new HttpRequestError(400, "空间描述最多 500 字");
		}

		if (visibility === "org") {
			if (rawOrgId) {
				if (!canAccessOrganization(store, actor, rawOrgId)) {
					throw new HttpRequestError(403, "无权在该组织中创建空间");
				}
				if (!isSuperAdminActor(actor) && getActorOrgRole(store, actor, rawOrgId) === "org_viewer") {
					throw new HttpRequestError(403, "只读成员无权创建空间");
				}
			} else if (!isSuperAdminActor(actor) && isViewerInAllOrgsOrTarget(store, actor)) {
				throw new HttpRequestError(403, "只读成员无权创建空间");
			}
		} else if (!actor.user && actor.authKind !== "loopback") {
			throw new HttpRequestError(403, "请登录个人账号后再创建私密空间");
		}

		const actorId = actor.user?.id ?? actor.collaborator.id;
		const created = store.spaces.createCustomSpace({
			name,
			description,
			orgId: rawOrgId,
			ownerUserId: actor.user?.id ?? null,
			visibility,
			createdBy: actorId,
		});
		await store.spaces.files.ensureSpaceDir(created.id);
		broadcast("space_updated", { spaceId: created.id });
		return c.json(
			{
				space: {
					...created,
					canWrite: canWriteSpace(store, actor, created),
				},
			},
			201,
		);
	});

	app.get("/api/spaces/recent", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		store.spaces.ensureAllDefaultSpaces();
		const accessibleSpaces = store.spaces.listSpaces().filter((space) => canAccessSpace(store, actor, space));
		const rawDocType = c.req.query("docType");
		const docType: SpaceDocumentType | undefined =
			rawDocType && rawDocType !== "all" ? normalizeSpaceDocumentType(rawDocType) : undefined;
		const rawOwnerDir = c.req.query("ownerDir");
		let ownerDir: string | undefined;
		if (rawOwnerDir && rawOwnerDir !== "all") {
			try {
				ownerDir = normalizeSpaceOwnerDir(rawOwnerDir);
			} catch (error) {
				rethrowSpaceError(error, "非法 ownerDir 参数");
			}
		}
		const query = c.req.query("q") ?? undefined;
		const rawLimit = Number(c.req.query("limit"));
		const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 60;
		const documents = store.spaces
			.listRecentDocumentsForSpaces(
				accessibleSpaces.map((s) => s.id),
				{ docType, ownerDir, query, limit },
			)
			.filter((doc) => canActorReadSpaceDoc(store, actor, doc));
		return c.json({ documents });
	});

	app.get("/api/spaces/:spaceId/documents", (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		store.spaces.ensureAllDefaultSpaces();
		const spaceId = c.req.param("spaceId");
		const space = store.spaces.getSpace(spaceId);
		if (!space) {
			throw new HttpRequestError(404, "空间不存在");
		}
		if (!canAccessSpace(store, actor, space)) {
			throw new HttpRequestError(403, "无权访问该空间");
		}
		const rawDocType = c.req.query("docType");
		const docType: SpaceDocumentType | undefined =
			rawDocType && rawDocType !== "all" ? normalizeSpaceDocumentType(rawDocType) : undefined;
		const rawOwnerDir = c.req.query("ownerDir");
		let ownerDir: string | undefined;
		if (rawOwnerDir && rawOwnerDir !== "all") {
			try {
				ownerDir = normalizeSpaceOwnerDir(rawOwnerDir);
			} catch (error) {
				rethrowSpaceError(error, "非法 ownerDir 参数");
			}
		}
		const documents = store.spaces
			.listDocuments({ spaceId, docType, ownerDir })
			.filter((doc) => canActorReadSpaceDoc(store, actor, doc));
		return c.json({
			space: {
				...space,
				documentCount: store.spaces
					.listDocuments({ spaceId })
					.filter((doc) => canActorReadSpaceDoc(store, actor, doc)).length,
				canWrite: canWriteSpace(store, actor, space),
			},
			documents,
		});
	});

	app.post("/api/spaces/:spaceId/documents", async (c) => {
		const { store, broadcast } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		store.spaces.ensureAllDefaultSpaces();
		const spaceId = c.req.param("spaceId");
		const space = store.spaces.getSpace(spaceId);
		if (!space) {
			throw new HttpRequestError(404, "空间不存在");
		}
		if (!canAccessSpace(store, actor, space)) {
			throw new HttpRequestError(403, "无权访问该空间");
		}
		if (!canWriteSpace(store, actor, space)) {
			throw new HttpRequestError(403, "无权编辑该空间的资料");
		}
		const body = await parseJsonBody(c);
		const title = typeof body.title === "string" ? body.title.trim() : "";
		const docType = normalizeSpaceDocumentType(body.docType);
		const entryKind = normalizeSpaceEntryKind(body.entryKind);
		const content = typeof body.content === "string" ? body.content : null;
		const rawOwnerDir = typeof body.ownerDir === "string" ? body.ownerDir : undefined;
		const rawFilePath = typeof body.filePath === "string" && body.filePath.trim() ? body.filePath.trim() : undefined;
		const rawExtraFiles = Array.isArray(body.extraFiles) ? body.extraFiles : [];
		const extraFiles: Array<{ subPath: string; content: string }> = [];
		for (const item of rawExtraFiles) {
			if (!item || typeof item !== "object") continue;
			const subPath =
				typeof (item as { path?: unknown }).path === "string" ? (item as { path: string }).path.trim() : "";
			const fileContent =
				typeof (item as { content?: unknown }).content === "string" ? (item as { content: string }).content : "";
			if (!subPath) continue;
			if (fileContent.length > 512_000) {
				throw new HttpRequestError(400, `子文件 ${subPath} 超过 512000 字上限`);
			}
			extraFiles.push({ subPath, content: fileContent });
		}
		const matterId = typeof body.matterId === "string" && body.matterId.trim() ? body.matterId.trim() : null;
		const linkedOrgId =
			typeof body.linkedOrgId === "string" && body.linkedOrgId.trim() ? body.linkedOrgId.trim() : null;
		const linkedWorkspaceId =
			typeof body.linkedWorkspaceId === "string" && body.linkedWorkspaceId.trim()
				? body.linkedWorkspaceId.trim()
				: null;
		const linkedFilePath =
			typeof body.linkedFilePath === "string" && body.linkedFilePath.trim() ? body.linkedFilePath.trim() : null;
		if (!title || title.length > 200 || content === null || content.length > 512_000) {
			throw new HttpRequestError(400, "请提供标题和正文，标题最多 200 字，正文最多 512000 字");
		}
		if (matterId) {
			const project = store.unified.getProject(matterId);
			if (project && !canAccessOrganization(store, actor, project.orgId)) {
				throw new HttpRequestError(403, "无权关联该项目");
			}
		}
		const actorId = actor.user?.id ?? actor.collaborator.id;
		try {
			const document = await store.spaces.createDocument({
				spaceId: space.id,
				matterId,
				ownerDir: rawOwnerDir,
				filePath: rawFilePath,
				title,
				docType,
				entryKind,
				content,
				extraFiles,
				linkedOrgId,
				linkedWorkspaceId,
				linkedFilePath,
				actorId,
			});
			broadcast("space_page_updated", { spaceId: space.id, documentId: document.id, matterId });
			return c.json({ document }, 201);
		} catch (error) {
			rethrowSpaceError(error, "创建资料失败");
		}
	});

	app.post("/api/spaces/documents/:docId/promote", async (c) => {
		const { store, broadcast } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const docId = c.req.param("docId");
		const meta = store.spaces.getDocumentMeta(docId);
		if (!meta) {
			throw new HttpRequestError(404, "资料不存在");
		}
		const space = store.spaces.getSpace(meta.spaceId);
		if (!space || !canWriteSpace(store, actor, space) || !canActorReadSpaceDoc(store, actor, meta)) {
			throw new HttpRequestError(403, "无权编辑该资料");
		}
		const actorId = actor.user?.id ?? actor.collaborator.id;
		try {
			const promoted = await store.spaces.promoteDocumentToFolder(docId, { actorId });
			if (!promoted) {
				throw new HttpRequestError(404, "资料不存在");
			}
			const listed = await store.spaces.listDocumentFiles(docId);
			broadcast("space_page_updated", { spaceId: space.id, documentId: promoted.id, matterId: promoted.matterId });
			return c.json({
				document: promoted,
				files: listed?.files ?? [],
				previewEntryPath: listed?.previewEntryPath ?? null,
			});
		} catch (error) {
			rethrowSpaceError(error, "转换为目录条目失败");
		}
	});

	app.get("/api/spaces/documents/:docId/preview/*", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const docId = c.req.param("docId");
		const rawRest = c.req.path.replace(/^\/api\/spaces\/documents\/[^/]+\/preview\//, "");
		const rawSubPath = decodeURIComponent(rawRest || "index.html");
		const meta = store.spaces.getDocumentMeta(docId);
		if (!meta || meta.entryKind !== "folder") {
			throw new HttpRequestError(404, "目录条目不存在");
		}
		const space = store.spaces.getSpace(meta.spaceId);
		if (!space || !canAccessSpace(store, actor, space) || !canActorReadSpaceDoc(store, actor, meta)) {
			throw new HttpRequestError(403, "无权访问该空间预览");
		}
		try {
			const buf = await store.spaces.readDocumentFileRaw(docId, rawSubPath);
			if (!buf) {
				throw new HttpRequestError(404, "预览文件不存在");
			}
			const ext = extname(rawSubPath).toLowerCase();
			const mime = PREVIEW_MIME_BY_EXT[ext] ?? "application/octet-stream";
			return new Response(new Uint8Array(buf), {
				status: 200,
				headers: {
					"Content-Type": mime,
					"Content-Security-Policy":
						"sandbox allow-scripts; default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'",
					"X-Content-Type-Options": "nosniff",
					"Cache-Control": "no-store",
				},
			});
		} catch (error) {
			rethrowSpaceError(error, "非法预览路径");
		}
	});

	app.get("/api/spaces/documents/:docId/files", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const docId = c.req.param("docId");
		const meta = store.spaces.getDocumentMeta(docId);
		if (!meta) {
			throw new HttpRequestError(404, "资料不存在");
		}
		const space = store.spaces.getSpace(meta.spaceId);
		if (!space || !canAccessSpace(store, actor, space) || !canActorReadSpaceDoc(store, actor, meta)) {
			throw new HttpRequestError(403, "无权访问该资料");
		}
		const subPath = c.req.query("path");
		if (subPath) {
			try {
				const content = await store.spaces.readDocumentFile(docId, subPath);
				if (content === null) {
					throw new HttpRequestError(404, "子文件不存在");
				}
				return c.json({ path: subPath, content });
			} catch (error) {
				rethrowSpaceError(error, "非法文件路径");
			}
		}
		const listed = await store.spaces.listDocumentFiles(docId);
		return c.json({
			files: listed?.files ?? [],
			previewEntryPath: listed?.previewEntryPath ?? null,
		});
	});

	app.put("/api/spaces/documents/:docId/files", async (c) => {
		const { store, broadcast } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const docId = c.req.param("docId");
		const meta = store.spaces.getDocumentMeta(docId);
		if (!meta) {
			throw new HttpRequestError(404, "资料不存在");
		}
		const space = store.spaces.getSpace(meta.spaceId);
		if (!space || !canAccessSpace(store, actor, space) || !canActorReadSpaceDoc(store, actor, meta)) {
			throw new HttpRequestError(403, "无权访问该资料");
		}
		if (!canWriteSpace(store, actor, space)) {
			throw new HttpRequestError(403, "无权编辑该资料");
		}
		const body = await parseJsonBody(c);
		const batchFiles: Array<{ subPath: string; content: string }> = [];
		if (Array.isArray(body.files)) {
			for (const item of body.files) {
				if (!item || typeof item !== "object") continue;
				const p =
					typeof (item as { path?: unknown }).path === "string" ? (item as { path: string }).path.trim() : "";
				const contentText =
					typeof (item as { content?: unknown }).content === "string"
						? (item as { content: string }).content
						: null;
				if (!p || contentText === null || contentText.length > 512_000) {
					throw new HttpRequestError(400, "每个子文件都需提供有效路径与正文（最多 512000 字）");
				}
				batchFiles.push({ subPath: p, content: contentText });
			}
		} else {
			const subPath = typeof body.path === "string" ? body.path.trim() : "";
			const content = typeof body.content === "string" ? body.content : null;
			if (!subPath || content === null || content.length > 512_000) {
				throw new HttpRequestError(400, "请提供子文件路径与正文（最多 512000 字）");
			}
			batchFiles.push({ subPath, content });
		}
		if (batchFiles.length === 0) {
			throw new HttpRequestError(400, "请至少提供一个子文件");
		}
		const actorId = actor.user?.id ?? actor.collaborator.id;
		try {
			const result = await store.spaces.writeDocumentFiles(docId, {
				files: batchFiles,
				actorId,
			});
			if (!result) {
				throw new HttpRequestError(404, "资料不存在");
			}
			broadcast("space_page_updated", {
				spaceId: space.id,
				documentId: result.document.id,
				matterId: result.document.matterId,
			});
			return c.json(result);
		} catch (error) {
			rethrowSpaceError(error, "写入子文件失败");
		}
	});

	app.delete("/api/spaces/documents/:docId/files", async (c) => {
		const { store, broadcast } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const docId = c.req.param("docId");
		const meta = store.spaces.getDocumentMeta(docId);
		if (!meta) {
			throw new HttpRequestError(404, "资料不存在");
		}
		const space = store.spaces.getSpace(meta.spaceId);
		if (!space || !canAccessSpace(store, actor, space) || !canActorReadSpaceDoc(store, actor, meta)) {
			throw new HttpRequestError(403, "无权访问该资料");
		}
		if (!canWriteSpace(store, actor, space)) {
			throw new HttpRequestError(403, "无权编辑该资料");
		}
		const subPath = c.req.query("path")?.trim() ?? "";
		if (!subPath) {
			throw new HttpRequestError(400, "请指定要删除的子文件路径");
		}
		const actorId = actor.user?.id ?? actor.collaborator.id;
		try {
			const result = await store.spaces.deleteDocumentFile(docId, { subPath, actorId });
			if (!result) {
				throw new HttpRequestError(404, "资料或子文件不存在");
			}
			broadcast("space_page_updated", {
				spaceId: space.id,
				documentId: result.document.id,
				matterId: result.document.matterId,
			});
			return c.json(result);
		} catch (error) {
			rethrowSpaceError(error, "删除子文件失败");
		}
	});

	app.get("/api/spaces/documents/:docId", async (c) => {
		const { store } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const docId = c.req.param("docId");
		const meta = store.spaces.getDocumentMeta(docId);
		if (!meta) {
			throw new HttpRequestError(404, "资料不存在");
		}
		const space = store.spaces.getSpace(meta.spaceId);
		if (!space || !canAccessSpace(store, actor, space) || !canActorReadSpaceDoc(store, actor, meta)) {
			throw new HttpRequestError(403, "无权访问该资料");
		}
		try {
			const document = await store.spaces.getDocument(docId);
			const listed = document?.entryKind === "folder" ? await store.spaces.listDocumentFiles(docId) : null;
			return c.json({
				document,
				canWrite: canWriteSpace(store, actor, space),
				files: listed?.files ?? [],
				previewEntryPath: listed?.previewEntryPath ?? null,
			});
		} catch (error) {
			rethrowSpaceError(error, "读取资料失败");
		}
	});

	app.patch("/api/spaces/documents/:docId", async (c) => {
		const { store, broadcast } = c.var.routeCtx;
		const actor = c.var.actor;
		const res = c.var.nodeRes!;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const docId = c.req.param("docId");
		const meta = store.spaces.getDocumentMeta(docId);
		if (!meta) {
			throw new HttpRequestError(404, "资料不存在");
		}
		const space = store.spaces.getSpace(meta.spaceId);
		if (!space || !canAccessSpace(store, actor, space) || !canActorReadSpaceDoc(store, actor, meta)) {
			throw new HttpRequestError(403, "无权访问该资料");
		}
		if (!canWriteSpace(store, actor, space)) {
			throw new HttpRequestError(403, "无权编辑该资料");
		}
		const body = await parseJsonBody(c);
		const title = typeof body.title === "string" ? body.title.trim() : "";
		const docType = body.docType !== undefined ? normalizeSpaceDocumentType(body.docType) : undefined;
		const content = typeof body.content === "string" ? body.content : null;
		const linkedOrgId =
			body.linkedOrgId === undefined
				? undefined
				: typeof body.linkedOrgId === "string" && body.linkedOrgId.trim()
					? body.linkedOrgId.trim()
					: null;
		const linkedWorkspaceId =
			body.linkedWorkspaceId === undefined
				? undefined
				: typeof body.linkedWorkspaceId === "string" && body.linkedWorkspaceId.trim()
					? body.linkedWorkspaceId.trim()
					: null;
		const linkedFilePath =
			body.linkedFilePath === undefined
				? undefined
				: typeof body.linkedFilePath === "string" && body.linkedFilePath.trim()
					? body.linkedFilePath.trim()
					: null;
		if (!title || title.length > 200 || content === null || content.length > 512_000) {
			throw new HttpRequestError(400, "请提供标题和正文，标题最多 200 字，正文最多 512000 字");
		}
		const revision =
			Number.isSafeInteger(body.revision) && Number(body.revision) >= 1 ? Number(body.revision) : undefined;
		if (revision === undefined) {
			throw new HttpRequestError(400, "请提供资料修订号");
		}
		const actorId = actor.user?.id ?? actor.collaborator.id;
		try {
			const updated = await store.spaces.updateDocument(docId, {
				revision,
				title,
				docType,
				content,
				linkedOrgId,
				linkedWorkspaceId,
				linkedFilePath,
				actorId,
			});
			if (!updated) {
				const latest = await store.spaces.getDocument(docId);
				return c.json(
					{
						error: "资料已被修改，请重新加载后再保存",
						latest,
					},
					409,
				);
			}
			broadcast("space_page_updated", { spaceId: space.id, documentId: updated.id, matterId: updated.matterId });
			return c.json({ document: updated });
		} catch (error) {
			rethrowSpaceError(error, "更新资料失败");
		}
	});
}
