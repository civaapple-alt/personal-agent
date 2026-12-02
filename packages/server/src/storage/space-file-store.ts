import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { normalizeSpaceOwnerDir } from "@pa/contracts/space";

export class SpacePathError extends Error {
	readonly statusCode = 400;

	constructor(message: string) {
		super(message);
		this.name = "SpacePathError";
	}
}

export class SpacePermissionError extends Error {
	readonly statusCode = 403;

	constructor(message: string) {
		super(message);
		this.name = "SpacePermissionError";
	}
}

function normalizeSafeSpaceId(spaceId: string): string {
	const trimmed = spaceId.trim();
	if (!trimmed || !/^[A-Za-z0-9._-]+$/.test(trimmed) || trimmed === "." || trimmed === "..") {
		throw new SpacePathError(`Invalid space id: ${spaceId}`);
	}
	return trimmed;
}

/** Validates and normalizes a relative file path within a Space directory. */
export function normalizeSafeSpaceFilePath(filePath: string): string {
	if (typeof filePath !== "string" || filePath.includes("\0")) {
		throw new SpacePathError(`Invalid space document path: ${String(filePath)}`);
	}
	const raw = filePath.replace(/\\/g, "/").trim();
	if (!raw || raw.startsWith("/")) {
		throw new SpacePathError(`Invalid space document path: ${filePath}`);
	}
	const rawSegments = raw.split("/");
	if (rawSegments.some((segment) => !segment || segment === "." || segment === ".." || segment === ".git")) {
		throw new SpacePathError(`Invalid space document path: ${filePath}`);
	}
	const normalized = normalize(raw).replace(/\\/g, "/");
	if (
		!normalized ||
		normalized === "." ||
		normalized === ".." ||
		normalized.startsWith("../") ||
		normalized.includes("/../") ||
		isAbsolute(normalized)
	) {
		throw new SpacePathError(`Invalid space document path: ${filePath}`);
	}
	return normalized;
}

/** Maps a spaceId to its scoped directory under spacesRoot. Project spaces live at `<projectId>/`. */
export function resolveScopedSpaceRelativeDir(spaceId: string): string {
	const safeId = normalizeSafeSpaceId(spaceId);
	if (safeId.startsWith("spc_prj_") && safeId.length > "spc_prj_".length) {
		return safeId.slice("spc_prj_".length);
	}
	if (safeId.startsWith("spc_org_") && safeId.length > "spc_org_".length) {
		return join("orgs", safeId.slice("spc_org_".length));
	}
	if (safeId.startsWith("spc_ws_") && safeId.length > "spc_ws_".length) {
		return join("workspaces", safeId.slice("spc_ws_".length));
	}
	if (safeId.startsWith("spc_usr_") && safeId.length > "spc_usr_".length) {
		return join("users", safeId.slice("spc_usr_".length));
	}
	if (safeId.startsWith("spc_mem_") && safeId.length > "spc_mem_".length) {
		return join("members", safeId.slice("spc_mem_".length));
	}
	return join("custom", safeId);
}

/** Checks that a target path stays within baseDir and traverses no symbolic links. */
function assertNoSymlinkEscape(baseDir: string, targetPath: string): void {
	const resolvedBase = resolve(baseDir);
	const resolvedTarget = resolve(targetPath);
	const rel = relative(resolvedBase, resolvedTarget);
	if (rel.startsWith("..") || isAbsolute(rel)) {
		throw new SpacePathError(`Space path escapes root directory: ${targetPath}`);
	}
	if (!existsSync(resolvedBase)) return;

	const realBase = realpathSync(resolvedBase);
	const parts = rel ? rel.split(sep).filter(Boolean) : [];
	let current = resolvedBase;
	for (const part of parts) {
		current = join(current, part);
		if (!existsSync(current)) {
			// Also check lstat in case of dangling symlink!
			try {
				const st = lstatSync(current);
				if (st.isSymbolicLink()) {
					throw new SpacePathError(`Symbolic link is not allowed in space path: ${part}`);
				}
			} catch (err) {
				if (err instanceof SpacePathError) throw err;
				// Path segment does not exist yet (e.g. creating a new file/dir)
				break;
			}
		} else {
			const st = lstatSync(current);
			if (st.isSymbolicLink()) {
				throw new SpacePathError(`Symbolic link is not allowed in space path: ${part}`);
			}
			const realCurrent = realpathSync(current);
			const realRel = relative(realBase, realCurrent);
			if (realRel.startsWith("..") || isAbsolute(realRel)) {
				throw new SpacePathError(`Space path escapes root via symlink: ${part}`);
			}
		}
	}
}

/** Ensures a file path belongs under the given ownerDir (`main/...` or `agents/<name>/...`). */
export function assertPathWithinOwnerDir(filePath: string, ownerDir: string): void {
	const safeFile = normalizeSafeSpaceFilePath(filePath);
	const safeOwner = normalizeSpaceOwnerDir(ownerDir);
	if (safeFile !== safeOwner && !safeFile.startsWith(`${safeOwner}/`)) {
		throw new SpacePermissionError(`不允许越权写入他人目录：目标路径 ${safeFile} 不在 ${safeOwner}/ 下`);
	}
}

/**
 * Plain filesystem storage for Spaces (P-1010: zero Git repositories).
 * Enforces canonical path resolution, symlink escape rejection, and per-`<spaceId>/<ownerDir>` serial write queues.
 */
export class SpaceFileStore {
	readonly rootDir: string;
	private readonly writeQueues = new Map<string, Promise<unknown>>();

	constructor(rootDir?: string) {
		if (rootDir) {
			this.rootDir = resolve(rootDir);
			mkdirSync(this.rootDir, { recursive: true });
		} else {
			this.rootDir = mkdtempSync(join(tmpdir(), "personal-agent-spaces-"));
		}
	}

	resolveSpaceDir(spaceId: string): string {
		const safeId = normalizeSafeSpaceId(spaceId);
		const scopedRel = resolveScopedSpaceRelativeDir(safeId);
		const spaceDir = resolve(this.rootDir, scopedRel);
		const rel = relative(this.rootDir, spaceDir);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
			throw new SpacePathError(`Space directory escapes root: ${spaceId}`);
		}
		return spaceDir;
	}

	private enqueue<T>(spaceId: string, ownerDir: string, task: () => Promise<T>): Promise<T> {
		const safeId = normalizeSafeSpaceId(spaceId);
		const safeOwner = normalizeSpaceOwnerDir(ownerDir);
		const key = `${safeId}::${safeOwner}`;
		const previous = this.writeQueues.get(key) ?? Promise.resolve();
		const run = previous.then(task, task);
		const settled = run.then(
			() => undefined,
			() => undefined,
		);
		this.writeQueues.set(key, settled);
		return run;
	}

	private resolveTarget(
		spaceId: string,
		relPath: string,
		enforceOwnerDir?: string,
	): { spaceDir: string; fullPath: string; safeRel: string } {
		const spaceDir = this.resolveSpaceDir(spaceId);
		const safeRel = normalizeSafeSpaceFilePath(relPath);
		if (enforceOwnerDir) {
			assertPathWithinOwnerDir(safeRel, enforceOwnerDir);
		}
		const fullPath = resolve(spaceDir, safeRel);
		assertNoSymlinkEscape(spaceDir, fullPath);
		return { spaceDir, fullPath, safeRel };
	}

	async ensureSpaceDir(spaceId: string): Promise<string> {
		const spaceDir = this.resolveSpaceDir(spaceId);
		await mkdir(spaceDir, { recursive: true });
		return spaceDir;
	}

	async readDocument(spaceId: string, filePath: string): Promise<string | null> {
		const { spaceDir, fullPath } = this.resolveTarget(spaceId, filePath);
		if (!existsSync(spaceDir)) return null;
		try {
			const st = await lstat(fullPath);
			if (st.isSymbolicLink()) {
				throw new SpacePathError(`Symbolic link is not allowed in space path: ${filePath}`);
			}
			if (!st.isFile()) return null;
			return await readFile(fullPath, "utf8");
		} catch (error) {
			if (error instanceof SpacePathError) throw error;
			const code = (error as NodeJS.ErrnoException).code;
			if (code === "ENOENT") return null;
			throw error;
		}
	}

	async readRawFile(spaceId: string, filePath: string): Promise<Buffer | null> {
		const { spaceDir, fullPath } = this.resolveTarget(spaceId, filePath);
		if (!existsSync(spaceDir)) return null;
		try {
			const st = await lstat(fullPath);
			if (st.isSymbolicLink()) {
				throw new SpacePathError(`Symbolic link is not allowed in space path: ${filePath}`);
			}
			if (!st.isFile()) return null;
			return await readFile(fullPath);
		} catch (error) {
			if (error instanceof SpacePathError) throw error;
			const code = (error as NodeJS.ErrnoException).code;
			if (code === "ENOENT") return null;
			throw error;
		}
	}

	async listDirectoryFiles(spaceId: string, dirPath: string): Promise<Array<{ path: string; sizeBytes: number }>> {
		const { spaceDir, fullPath } = this.resolveTarget(spaceId, dirPath);
		if (!existsSync(spaceDir) || !existsSync(fullPath)) return [];
		const results: Array<{ path: string; sizeBytes: number }> = [];

		const walk = async (currentAbs: string, currentRel: string): Promise<void> => {
			const entries = await readdir(currentAbs, { withFileTypes: true });
			for (const entry of entries) {
				if (entry.name === ".git") continue;
				const childAbs = join(currentAbs, entry.name);
				const childRel = currentRel ? `${currentRel}/${entry.name}` : entry.name;
				const st = await lstat(childAbs);
				if (st.isSymbolicLink()) continue;
				if (st.isDirectory()) {
					await walk(childAbs, childRel);
				} else if (st.isFile()) {
					const fileStat = await stat(childAbs);
					results.push({ path: childRel, sizeBytes: fileStat.size });
				}
			}
		};

		await walk(fullPath, "");
		results.sort((a, b) => a.path.localeCompare(b.path));
		return results;
	}

	async writeDocument(input: { spaceId: string; ownerDir: string; filePath: string; content: string }): Promise<void> {
		const safeOwner = normalizeSpaceOwnerDir(input.ownerDir);
		return this.enqueue(input.spaceId, safeOwner, async () => {
			await this.ensureSpaceDir(input.spaceId);
			const { fullPath } = this.resolveTarget(input.spaceId, input.filePath, safeOwner);
			await mkdir(dirname(fullPath), { recursive: true });
			assertNoSymlinkEscape(this.resolveSpaceDir(input.spaceId), fullPath);
			await writeFile(fullPath, input.content, "utf8");
		});
	}

	async writeFolderFiles(input: {
		spaceId: string;
		ownerDir: string;
		dirPath: string;
		files: Array<{ subPath: string; content: string }>;
	}): Promise<void> {
		const safeOwner = normalizeSpaceOwnerDir(input.ownerDir);
		const safeDir = normalizeSafeSpaceFilePath(input.dirPath);
		assertPathWithinOwnerDir(safeDir, safeOwner);
		return this.enqueue(input.spaceId, safeOwner, async () => {
			const spaceDir = await this.ensureSpaceDir(input.spaceId);
			const dirFull = resolve(spaceDir, safeDir);
			assertNoSymlinkEscape(spaceDir, dirFull);
			await mkdir(dirFull, { recursive: true });
			for (const file of input.files) {
				const safeSub = normalizeSafeSpaceFilePath(file.subPath);
				const fullPath = resolve(dirFull, safeSub);
				assertNoSymlinkEscape(spaceDir, fullPath);
				await mkdir(dirname(fullPath), { recursive: true });
				await writeFile(fullPath, file.content, "utf8");
			}
		});
	}

	async deleteFolderFile(input: {
		spaceId: string;
		ownerDir: string;
		dirPath: string;
		subPath: string;
	}): Promise<void> {
		const safeOwner = normalizeSpaceOwnerDir(input.ownerDir);
		const safeDir = normalizeSafeSpaceFilePath(input.dirPath);
		const safeSub = normalizeSafeSpaceFilePath(input.subPath);
		const relPath = `${safeDir}/${safeSub}`;
		return this.enqueue(input.spaceId, safeOwner, async () => {
			const { fullPath } = this.resolveTarget(input.spaceId, relPath, safeOwner);
			await rm(fullPath, { force: true });
		});
	}

	async promoteFileToFolder(input: {
		spaceId: string;
		ownerDir: string;
		oldFilePath: string;
		dirPath: string;
	}): Promise<void> {
		const safeOwner = normalizeSpaceOwnerDir(input.ownerDir);
		const safeOld = normalizeSafeSpaceFilePath(input.oldFilePath);
		const safeDir = normalizeSafeSpaceFilePath(input.dirPath);
		assertPathWithinOwnerDir(safeOld, safeOwner);
		assertPathWithinOwnerDir(safeDir, safeOwner);
		return this.enqueue(input.spaceId, safeOwner, async () => {
			const spaceDir = await this.ensureSpaceDir(input.spaceId);
			const oldFull = resolve(spaceDir, safeOld);
			const dirFull = resolve(spaceDir, safeDir);
			assertNoSymlinkEscape(spaceDir, oldFull);
			assertNoSymlinkEscape(spaceDir, dirFull);
			const content = existsSync(oldFull) ? await readFile(oldFull, "utf8") : "";
			await mkdir(dirFull, { recursive: true });
			const readmeFull = resolve(dirFull, "README.md");
			assertNoSymlinkEscape(spaceDir, readmeFull);
			await writeFile(readmeFull, content, "utf8");
			if (oldFull !== readmeFull) {
				await rm(oldFull, { force: true });
			}
		});
	}
}
