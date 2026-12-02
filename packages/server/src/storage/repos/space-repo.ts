import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
	assertPathWithinOwnerDir,
	normalizeSafeSpaceFilePath,
	SpaceFileStore,
	SpacePermissionError,
} from "../space-file-store.ts";
import { DEFAULT_LOCAL_ADMIN_USER_ID, DEFAULT_ORGANIZATION_ID, nowIso } from "./helpers.ts";
import {
	type DocumentRow,
	defaultDocFilePath,
	detectPreviewEntryPath,
	mapDocumentMeta,
	mapSpace,
	memberSpaceId,
	normalizeSpaceDocumentType,
	normalizeSpaceEntryKind,
	normalizeSpaceOwnerDir,
	orgSpaceId,
	projectSpaceId,
	type SpaceDocument,
	type SpaceDocumentFile,
	type SpaceDocumentMeta,
	type SpaceDocumentType,
	type SpaceEntryKind,
	type SpaceKind,
	type SpaceRecord,
	type SpaceRow,
	type SpaceVisibility,
	userSpaceId,
	workspaceSpaceId,
} from "./space-types.ts";

export { SpacePathError, SpacePermissionError } from "../space-file-store.ts";
export * from "./space-types.ts";

export class SpaceRepo {
	private readonly db: DatabaseSync;
	readonly files: SpaceFileStore;

	constructor(db: DatabaseSync, fileStore?: SpaceFileStore) {
		this.db = db;
		this.files = fileStore ?? new SpaceFileStore();
	}

	private selectSpaceWithCounts(whereSql: string, params: Array<string | number>): SpaceRow[] {
		return this.db
			.prepare(
				`SELECT s.*,
				 (SELECT COUNT(*) FROM space_documents d WHERE d.space_id = s.id) AS doc_count
				 FROM spaces s ${whereSql}`,
			)
			.all(...params) as unknown as SpaceRow[];
	}

	getSpace(id: string): SpaceRecord | null {
		const row = this.selectSpaceWithCounts("WHERE s.id = ?", [id])[0];
		return row ? mapSpace(row) : null;
	}

	listSpaces(kind?: SpaceKind): SpaceRecord[] {
		const rows = kind
			? this.selectSpaceWithCounts("WHERE s.kind = ? ORDER BY s.updated_at DESC, s.name ASC", [kind])
			: this.selectSpaceWithCounts(
					`ORDER BY CASE s.kind
						WHEN 'org' THEN 1
						WHEN 'workspace' THEN 2
						WHEN 'user' THEN 3
						WHEN 'member' THEN 4
						ELSE 5
					END, s.updated_at DESC, s.name ASC`,
					[],
				);
		return rows.map(mapSpace);
	}

	ensureProjectSpace(project: {
		id: string;
		name: string;
		orgId?: string | null;
		ownerUserId?: string | null;
		createdBy: string;
	}): SpaceRecord {
		const id = projectSpaceId(project.id);
		const now = nowIso();
		const name = `${project.name.trim()} · 资料空间`;
		const visibility: SpaceVisibility = project.orgId ? "org" : "private";
		const existing = this.getSpace(id);
		if (existing) {
			if (existing.name !== name || existing.orgId !== (project.orgId ?? null)) {
				this.db
					.prepare("UPDATE spaces SET name = ?, org_id = ?, visibility = ?, updated_at = ? WHERE id = ?")
					.run(name, project.orgId ?? null, visibility, now, id);
				return this.getSpace(id)!;
			}
			return existing;
		}
		this.db
			.prepare(
				`INSERT INTO spaces (id, kind, org_id, workspace_id, owner_user_id, member_id, name, description, visibility, created_by, created_at, updated_at)
				 VALUES (?, 'custom', ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				id,
				project.orgId ?? null,
				project.ownerUserId ?? null,
				name,
				`Project ${project.name.trim()} 共享资料空间`,
				visibility,
				project.createdBy,
				now,
				now,
			);
		return this.getSpace(id)!;
	}

	ensureOrgSpace(org: { id: string; name: string }): SpaceRecord {
		const id = orgSpaceId(org.id);
		const now = nowIso();
		const name = `${org.name} · 组织空间`;
		const existing = this.getSpace(id);
		if (existing) {
			if (existing.name !== name) {
				this.db.prepare("UPDATE spaces SET name = ?, updated_at = ? WHERE id = ?").run(name, now, id);
				return this.getSpace(id)!;
			}
			return existing;
		}
		this.db
			.prepare(
				`INSERT INTO spaces (id, kind, org_id, workspace_id, owner_user_id, member_id, name, description, visibility, created_by, created_at, updated_at)
				 VALUES (?, 'org', ?, NULL, NULL, NULL, ?, '', 'org', 'system', ?, ?)`,
			)
			.run(id, org.id, name, now, now);
		return this.getSpace(id)!;
	}

	ensureWorkspaceSpace(ws: {
		id: string;
		orgId: string | null;
		name: string;
		visibility: "org" | "restricted";
	}): SpaceRecord {
		const id = workspaceSpaceId(ws.id);
		const now = nowIso();
		const name = `${ws.name} · 仓库空间`;
		const visibility: SpaceVisibility = ws.visibility === "restricted" ? "private" : "org";
		const existing = this.getSpace(id);
		if (existing) {
			if (existing.name !== name || existing.orgId !== ws.orgId || existing.visibility !== visibility) {
				this.db
					.prepare("UPDATE spaces SET name = ?, org_id = ?, visibility = ?, updated_at = ? WHERE id = ?")
					.run(name, ws.orgId, visibility, now, id);
				return this.getSpace(id)!;
			}
			return existing;
		}
		this.db
			.prepare(
				`INSERT INTO spaces (id, kind, org_id, workspace_id, owner_user_id, member_id, name, description, visibility, created_by, created_at, updated_at)
				 VALUES (?, 'workspace', ?, ?, NULL, NULL, ?, '', ?, 'system', ?, ?)`,
			)
			.run(id, ws.orgId, ws.id, name, visibility, now, now);
		return this.getSpace(id)!;
	}

	ensureUserSpace(user: { id: string; displayName: string }): SpaceRecord {
		const id = userSpaceId(user.id);
		const now = nowIso();
		const name = `${user.displayName} · 个人空间`;
		const existing = this.getSpace(id);
		if (existing) {
			if (existing.name !== name) {
				this.db.prepare("UPDATE spaces SET name = ?, updated_at = ? WHERE id = ?").run(name, now, id);
				return this.getSpace(id)!;
			}
			return existing;
		}
		this.db
			.prepare(
				`INSERT INTO spaces (id, kind, org_id, workspace_id, owner_user_id, member_id, name, description, visibility, created_by, created_at, updated_at)
				 VALUES (?, 'user', NULL, NULL, ?, NULL, ?, '个人资料与私密事项空间', 'private', ?, ?, ?)`,
			)
			.run(id, user.id, name, user.id, now, now);
		return this.getSpace(id)!;
	}

	ensureMemberSpace(member: {
		id: string;
		name: string;
		roleScope?: string;
		ownerOrgId?: string | null;
		ownerUserId?: string | null;
	}): SpaceRecord {
		const id = memberSpaceId(member.id);
		const now = nowIso();
		const name = `${member.name} · 角色空间`;
		const visibility: SpaceVisibility = member.roleScope === "personal" ? "private" : "org";
		const existing = this.getSpace(id);
		if (existing) {
			if (
				existing.name !== name ||
				existing.orgId !== (member.ownerOrgId ?? null) ||
				existing.ownerUserId !== (member.ownerUserId ?? null) ||
				existing.visibility !== visibility
			) {
				this.db
					.prepare(
						"UPDATE spaces SET name = ?, org_id = ?, owner_user_id = ?, visibility = ?, updated_at = ? WHERE id = ?",
					)
					.run(name, member.ownerOrgId ?? null, member.ownerUserId ?? null, visibility, now, id);
				return this.getSpace(id)!;
			}
			return existing;
		}
		this.db
			.prepare(
				`INSERT INTO spaces (id, kind, org_id, workspace_id, owner_user_id, member_id, name, description, visibility, created_by, created_at, updated_at)
				 VALUES (?, 'member', ?, NULL, ?, ?, ?, 'AI 角色沉淀与过程资料空间', ?, 'system', ?, ?)`,
			)
			.run(id, member.ownerOrgId ?? null, member.ownerUserId ?? null, member.id, name, visibility, now, now);
		return this.getSpace(id)!;
	}

	ensureAllDefaultSpaces(): void {
		const orgs = this.db.prepare("SELECT id, name FROM organizations").all() as Array<{ id: string; name: string }>;
		for (const org of orgs) this.ensureOrgSpace(org);

		const workspaces = this.db.prepare("SELECT id, org_id, name, visibility FROM workspace_links").all() as Array<{
			id: string;
			org_id: string | null;
			name: string;
			visibility: "org" | "restricted";
		}>;
		for (const ws of workspaces) {
			this.ensureWorkspaceSpace({
				id: ws.id,
				orgId: ws.org_id,
				name: ws.name,
				visibility: ws.visibility === "restricted" ? "restricted" : "org",
			});
		}

		const users = this.db.prepare("SELECT id, display_name FROM users").all() as Array<{
			id: string;
			display_name: string;
		}>;
		for (const user of users) {
			this.ensureUserSpace({ id: user.id, displayName: user.display_name });
		}
	}

	createCustomSpace(input: {
		name: string;
		description?: string;
		orgId?: string | null;
		ownerUserId?: string | null;
		visibility: SpaceVisibility;
		createdBy: string;
	}): SpaceRecord {
		const id = `spc_${randomUUID()}`;
		const now = nowIso();
		const name = input.name.trim();
		if (!name || name.length > 100) {
			throw new Error("请提供空间名称（最多 100 字）");
		}
		this.db
			.prepare(
				`INSERT INTO spaces (id, kind, org_id, workspace_id, owner_user_id, member_id, name, description, visibility, created_by, created_at, updated_at)
				 VALUES (?, 'custom', ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				id,
				input.orgId ?? null,
				input.ownerUserId ?? null,
				name,
				(input.description ?? "").trim(),
				input.visibility,
				input.createdBy,
				now,
				now,
			);
		return this.getSpace(id)!;
	}

	resolveMatterDefaultSpace(matter: {
		id: string;
		orgId?: string | null;
		workspaceId?: string | null;
		visibility?: "org" | "private";
		createdByUserId?: string | null;
	}): SpaceRecord {
		this.ensureAllDefaultSpaces();
		if (matter.visibility === "private") {
			const ownerId = matter.createdByUserId || DEFAULT_LOCAL_ADMIN_USER_ID;
			const userSpace = this.getSpace(userSpaceId(ownerId));
			if (userSpace) return userSpace;
			const userRow = this.db.prepare("SELECT id, display_name FROM users WHERE id = ?").get(ownerId) as
				| { id: string; display_name: string }
				| undefined;
			if (userRow) return this.ensureUserSpace({ id: userRow.id, displayName: userRow.display_name });
		}
		if (matter.workspaceId) {
			const wsSpace = this.getSpace(workspaceSpaceId(matter.workspaceId));
			if (wsSpace) return wsSpace;
		}
		const targetOrgId = matter.orgId ?? DEFAULT_ORGANIZATION_ID;
		const orgSpace = this.getSpace(orgSpaceId(targetOrgId));
		if (orgSpace) return orgSpace;
		const orgRow = this.db.prepare("SELECT id, name FROM organizations WHERE id = ?").get(targetOrgId) as
			| { id: string; name: string }
			| undefined;
		if (orgRow) return this.ensureOrgSpace(orgRow);
		const firstOrg = this.db.prepare("SELECT id, name FROM organizations LIMIT 1").get() as
			| { id: string; name: string }
			| undefined;
		if (firstOrg) return this.ensureOrgSpace(firstOrg);
		const fallbackId = `spc_default`;
		const existingFallback = this.getSpace(fallbackId);
		if (existingFallback) return existingFallback;
		const now = nowIso();
		this.db
			.prepare(
				`INSERT INTO spaces (id, kind, org_id, workspace_id, owner_user_id, member_id, name, description, visibility, created_by, created_at, updated_at)
				 VALUES (?, 'custom', NULL, NULL, NULL, NULL, '默认空间', '默认资料空间', 'org', 'system', ?, ?)`,
			)
			.run(fallbackId, now, now);
		return this.getSpace(fallbackId)!;
	}

	listDocuments(filter?: {
		spaceId?: string;
		matterId?: string;
		ownerDir?: string;
		docType?: SpaceDocumentType;
	}): SpaceDocumentMeta[] {
		const conditions: string[] = [];
		const params: Array<string | number> = [];
		if (filter?.spaceId) {
			conditions.push("space_id = ?");
			params.push(filter.spaceId);
		}
		if (filter?.matterId) {
			conditions.push("matter_id = ?");
			params.push(filter.matterId);
		}
		if (filter?.ownerDir) {
			conditions.push("owner_dir = ?");
			params.push(normalizeSpaceOwnerDir(filter.ownerDir));
		}
		if (filter?.docType) {
			conditions.push("doc_type = ?");
			params.push(filter.docType);
		}
		const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
		const rows = this.db
			.prepare(`SELECT * FROM space_documents ${where} ORDER BY updated_at DESC, id ASC`)
			.all(...params) as unknown as DocumentRow[];
		return rows.map(mapDocumentMeta);
	}

	listRecentDocumentsForSpaces(
		spaceIds: string[],
		filter?: { docType?: SpaceDocumentType; ownerDir?: string; query?: string; limit?: number },
	): SpaceDocumentMeta[] {
		if (spaceIds.length === 0) return [];
		const placeholders = spaceIds.map(() => "?").join(", ");
		const conditions: string[] = [`space_id IN (${placeholders})`];
		const params: Array<string | number> = [...spaceIds];
		if (filter?.ownerDir) {
			conditions.push("owner_dir = ?");
			params.push(normalizeSpaceOwnerDir(filter.ownerDir));
		}
		if (filter?.docType) {
			conditions.push("doc_type = ?");
			params.push(filter.docType);
		}
		const trimmedQuery = filter?.query?.trim();
		if (trimmedQuery) {
			const like = `%${trimmedQuery}%`;
			conditions.push("(title LIKE ? OR file_path LIKE ? OR COALESCE(linked_file_path, '') LIKE ?)");
			params.push(like, like, like);
		}
		const limit = Math.max(1, Math.min(200, filter?.limit ?? 60));
		params.push(limit);
		const rows = this.db
			.prepare(
				`SELECT * FROM space_documents WHERE ${conditions.join(" AND ")} ORDER BY updated_at DESC, id ASC LIMIT ?`,
			)
			.all(...params) as unknown as DocumentRow[];
		return rows.map(mapDocumentMeta);
	}

	getDocumentMeta(docId: string): SpaceDocumentMeta | null {
		const row = this.db.prepare("SELECT * FROM space_documents WHERE id = ?").get(docId) as unknown as
			| DocumentRow
			| undefined;
		return row ? mapDocumentMeta(row) : null;
	}

	async getDocument(docId: string): Promise<SpaceDocument | null> {
		const meta = this.getDocumentMeta(docId);
		if (!meta) return null;
		const entryFile = meta.entryKind === "folder" ? `${meta.filePath}/README.md` : meta.filePath;
		const content = (await this.files.readDocument(meta.spaceId, entryFile)) ?? "";
		return { ...meta, content };
	}

	async listDocumentFiles(
		docId: string,
	): Promise<{ files: SpaceDocumentFile[]; previewEntryPath: string | null } | null> {
		const meta = this.getDocumentMeta(docId);
		if (!meta) return null;
		if (meta.entryKind !== "folder") {
			return { files: [], previewEntryPath: null };
		}
		const files = await this.files.listDirectoryFiles(meta.spaceId, meta.filePath);
		return { files, previewEntryPath: detectPreviewEntryPath(files) };
	}

	async readDocumentFile(docId: string, subPath: string): Promise<string | null> {
		const meta = this.getDocumentMeta(docId);
		if (!meta || meta.entryKind !== "folder") return null;
		const safeSub = normalizeSafeSpaceFilePath(subPath);
		return this.files.readDocument(meta.spaceId, `${meta.filePath}/${safeSub}`);
	}

	async readDocumentFileRaw(docId: string, subPath: string): Promise<Buffer | null> {
		const meta = this.getDocumentMeta(docId);
		if (!meta || meta.entryKind !== "folder") return null;
		const safeSub = normalizeSafeSpaceFilePath(subPath);
		return this.files.readRawFile(meta.spaceId, `${meta.filePath}/${safeSub}`);
	}

	private assertAllowedOwner(targetOwnerDir: string, allowedOwnerDir?: string): void {
		if (!allowedOwnerDir) return;
		const normalizedAllowed = normalizeSpaceOwnerDir(allowedOwnerDir);
		if (targetOwnerDir !== normalizedAllowed) {
			throw new SpacePermissionError(
				`不允许越权写入他人目录：当前身份仅允许写入 ${normalizedAllowed}/，无法写入 ${targetOwnerDir}/`,
			);
		}
	}

	async createDocument(input: {
		spaceId: string;
		matterId?: string | null;
		ownerDir?: string;
		allowedOwnerDir?: string;
		title: string;
		docType?: SpaceDocumentType;
		entryKind?: SpaceEntryKind;
		content: string;
		extraFiles?: Array<{ subPath: string; content: string }>;
		linkedOrgId?: string | null;
		linkedWorkspaceId?: string | null;
		linkedFilePath?: string | null;
		actorId: string;
		filePath?: string;
	}): Promise<SpaceDocument> {
		const space = this.getSpace(input.spaceId);
		if (!space) throw new Error(`Space not found: ${input.spaceId}`);
		const id = `doc_${randomUUID()}`;
		const docType = normalizeSpaceDocumentType(input.docType);
		const entryKind = normalizeSpaceEntryKind(input.entryKind);
		const ownerDir = normalizeSpaceOwnerDir(input.ownerDir ?? input.allowedOwnerDir, "main");
		this.assertAllowedOwner(ownerDir, input.allowedOwnerDir);

		const filePath = input.filePath
			? normalizeSafeSpaceFilePath(input.filePath)
			: defaultDocFilePath(id, docType, entryKind, ownerDir);
		assertPathWithinOwnerDir(filePath, ownerDir);

		const title = input.title.trim();
		const linkedOrgId = input.linkedOrgId?.trim() || null;
		const linkedWorkspaceId = input.linkedWorkspaceId?.trim() || null;
		const linkedFilePath = input.linkedFilePath?.trim() || null;
		const now = nowIso();

		if (entryKind === "folder") {
			const folderFilesMap = new Map<string, string>();
			folderFilesMap.set("README.md", input.content);
			for (const extra of input.extraFiles ?? []) {
				const safeSub = normalizeSafeSpaceFilePath(extra.subPath);
				folderFilesMap.set(safeSub, extra.content);
			}
			await this.files.writeFolderFiles({
				spaceId: space.id,
				ownerDir,
				dirPath: filePath,
				files: Array.from(folderFilesMap.entries()).map(([subPath, content]) => ({ subPath, content })),
			});
		} else {
			await this.files.writeDocument({
				spaceId: space.id,
				ownerDir,
				filePath,
				content: input.content,
			});
		}

		this.db
			.prepare(
				`INSERT INTO space_documents (id, space_id, matter_id, owner_dir, file_path, title, doc_type, entry_kind, linked_org_id, linked_workspace_id, linked_file_path, revision, created_by, updated_by, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
			)
			.run(
				id,
				space.id,
				input.matterId ?? null,
				ownerDir,
				filePath,
				title,
				docType,
				entryKind,
				linkedOrgId,
				linkedWorkspaceId,
				linkedFilePath,
				input.actorId,
				input.actorId,
				now,
				now,
			);
		this.db.prepare("UPDATE spaces SET updated_at = ? WHERE id = ?").run(now, space.id);
		return {
			id,
			spaceId: space.id,
			matterId: input.matterId ?? null,
			ownerDir,
			filePath,
			title,
			docType,
			entryKind,
			linkedOrgId,
			linkedWorkspaceId,
			linkedFilePath,
			content: input.content,
			revision: 1,
			createdBy: input.actorId,
			updatedBy: input.actorId,
			createdAt: now,
			updatedAt: now,
		};
	}

	async updateDocument(
		docId: string,
		input: {
			revision?: number;
			allowedOwnerDir?: string;
			title: string;
			docType?: SpaceDocumentType;
			content: string;
			linkedOrgId?: string | null;
			linkedWorkspaceId?: string | null;
			linkedFilePath?: string | null;
			actorId: string;
		},
	): Promise<SpaceDocument | null> {
		const current = this.getDocumentMeta(docId);
		if (!current) return null;
		this.assertAllowedOwner(current.ownerDir, input.allowedOwnerDir);
		if (input.revision !== undefined && input.revision !== current.revision) {
			return null;
		}
		const title = input.title.trim();
		const docType = input.docType !== undefined ? normalizeSpaceDocumentType(input.docType) : current.docType;
		const linkedOrgId = input.linkedOrgId !== undefined ? input.linkedOrgId?.trim() || null : current.linkedOrgId;
		const linkedWorkspaceId =
			input.linkedWorkspaceId !== undefined ? input.linkedWorkspaceId?.trim() || null : current.linkedWorkspaceId;
		const linkedFilePath =
			input.linkedFilePath !== undefined ? input.linkedFilePath?.trim() || null : current.linkedFilePath;
		const now = nowIso();

		if (current.entryKind === "folder") {
			await this.files.writeFolderFiles({
				spaceId: current.spaceId,
				ownerDir: current.ownerDir,
				dirPath: current.filePath,
				files: [{ subPath: "README.md", content: input.content }],
			});
		} else {
			await this.files.writeDocument({
				spaceId: current.spaceId,
				ownerDir: current.ownerDir,
				filePath: current.filePath,
				content: input.content,
			});
		}

		const nextRevision = current.revision + 1;
		const changed = this.db
			.prepare(
				`UPDATE space_documents
				 SET title = ?, doc_type = ?, linked_org_id = ?, linked_workspace_id = ?, linked_file_path = ?, revision = ?, updated_by = ?, updated_at = ?
				 WHERE id = ? AND revision = ?`,
			)
			.run(
				title,
				docType,
				linkedOrgId,
				linkedWorkspaceId,
				linkedFilePath,
				nextRevision,
				input.actorId,
				now,
				docId,
				current.revision,
			);
		if (changed.changes !== 1) return null;
		this.db.prepare("UPDATE spaces SET updated_at = ? WHERE id = ?").run(now, current.spaceId);
		return {
			...current,
			title,
			docType,
			linkedOrgId,
			linkedWorkspaceId,
			linkedFilePath,
			content: input.content,
			revision: nextRevision,
			updatedBy: input.actorId,
			updatedAt: now,
		};
	}

	async promoteDocumentToFolder(
		docId: string,
		input: { actorId: string; allowedOwnerDir?: string },
	): Promise<SpaceDocument | null> {
		const current = this.getDocumentMeta(docId);
		if (!current) return null;
		this.assertAllowedOwner(current.ownerDir, input.allowedOwnerDir);
		if (current.entryKind === "folder") {
			return this.getDocument(docId);
		}
		const targetDir = defaultDocFilePath(current.id, current.docType, "folder", current.ownerDir);
		const now = nowIso();
		await this.files.promoteFileToFolder({
			spaceId: current.spaceId,
			ownerDir: current.ownerDir,
			oldFilePath: current.filePath,
			dirPath: targetDir,
		});
		const nextRevision = current.revision + 1;
		this.db
			.prepare(
				`UPDATE space_documents
				 SET file_path = ?, entry_kind = 'folder', revision = ?, updated_by = ?, updated_at = ?
				 WHERE id = ?`,
			)
			.run(targetDir, nextRevision, input.actorId, now, docId);
		this.db.prepare("UPDATE spaces SET updated_at = ? WHERE id = ?").run(now, current.spaceId);
		return this.getDocument(docId);
	}

	async writeDocumentFiles(
		docId: string,
		input: {
			files: Array<{ subPath: string; content: string }>;
			actorId: string;
			allowedOwnerDir?: string;
		},
	): Promise<{
		document: SpaceDocument;
		files: SpaceDocumentFile[];
		previewEntryPath: string | null;
	} | null> {
		if (input.files.length === 0) return null;
		const normalized = input.files.map((item) => ({
			subPath: normalizeSafeSpaceFilePath(item.subPath),
			content: item.content,
		}));
		let current = this.getDocumentMeta(docId);
		if (!current) return null;
		this.assertAllowedOwner(current.ownerDir, input.allowedOwnerDir);
		if (current.entryKind !== "folder") {
			await this.promoteDocumentToFolder(docId, {
				actorId: input.actorId,
				allowedOwnerDir: input.allowedOwnerDir,
			});
			current = this.getDocumentMeta(docId);
			if (!current || current.entryKind !== "folder") return null;
		}
		const now = nowIso();
		await this.files.writeFolderFiles({
			spaceId: current.spaceId,
			ownerDir: current.ownerDir,
			dirPath: current.filePath,
			files: normalized,
		});
		const nextRevision = current.revision + 1;
		this.db
			.prepare(
				`UPDATE space_documents
				 SET revision = ?, updated_by = ?, updated_at = ?
				 WHERE id = ?`,
			)
			.run(nextRevision, input.actorId, now, docId);
		this.db.prepare("UPDATE spaces SET updated_at = ? WHERE id = ?").run(now, current.spaceId);
		const doc = await this.getDocument(docId);
		if (!doc) return null;
		const listed = await this.listDocumentFiles(docId);
		return {
			document: doc,
			files: listed?.files ?? [],
			previewEntryPath: listed?.previewEntryPath ?? null,
		};
	}

	async writeDocumentFile(
		docId: string,
		input: {
			subPath: string;
			content: string;
			actorId: string;
			allowedOwnerDir?: string;
		},
	): Promise<{
		document: SpaceDocument;
		subPath: string;
		files: SpaceDocumentFile[];
		previewEntryPath: string | null;
	} | null> {
		const safeSub = normalizeSafeSpaceFilePath(input.subPath);
		const res = await this.writeDocumentFiles(docId, {
			files: [{ subPath: safeSub, content: input.content }],
			actorId: input.actorId,
			allowedOwnerDir: input.allowedOwnerDir,
		});
		return res ? { ...res, subPath: safeSub } : null;
	}

	async deleteDocumentFile(
		docId: string,
		input: {
			subPath: string;
			actorId: string;
			allowedOwnerDir?: string;
		},
	): Promise<{
		document: SpaceDocument;
		files: SpaceDocumentFile[];
		previewEntryPath: string | null;
	} | null> {
		const current = this.getDocumentMeta(docId);
		if (!current || current.entryKind !== "folder") return null;
		this.assertAllowedOwner(current.ownerDir, input.allowedOwnerDir);
		const safeSub = normalizeSafeSpaceFilePath(input.subPath);
		if (safeSub === "README.md") {
			throw new Error("不能删除目录条目的主入口文件 README.md");
		}
		const now = nowIso();
		await this.files.deleteFolderFile({
			spaceId: current.spaceId,
			ownerDir: current.ownerDir,
			dirPath: current.filePath,
			subPath: safeSub,
		});
		const nextRevision = current.revision + 1;
		this.db
			.prepare(
				`UPDATE space_documents
				 SET revision = ?, updated_by = ?, updated_at = ?
				 WHERE id = ?`,
			)
			.run(nextRevision, input.actorId, now, docId);
		this.db.prepare("UPDATE spaces SET updated_at = ? WHERE id = ?").run(now, current.spaceId);
		const doc = await this.getDocument(docId);
		if (!doc) return null;
		const listed = await this.listDocumentFiles(docId);
		return {
			document: doc,
			files: listed?.files ?? [],
			previewEntryPath: listed?.previewEntryPath ?? null,
		};
	}
}
