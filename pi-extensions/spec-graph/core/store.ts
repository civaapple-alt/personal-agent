/**
 * Derived, in-memory, revalidate-on-read SpecIndex over the filesystem (source of truth).
 * Enforces deterministic Unicode NFC total ordering, ignores external AI scratch directories,
 * scans `.pa/context/` for ephemeral task-specs, and prepares a local `.pa/.gitignore`.
 * Zero external dependencies.
 */

import { spawnSync } from "node:child_process";
import {
	appendFileSync,
	type Dirent,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { buildGraph, type SpecFileInput, type SpecGraph } from "./graph.ts";
import { type ParsedSpecDocument, parseSpecDocument } from "./parse.ts";

export const IGNORED_SPEC_DIRS: ReadonlySet<string> = new Set([
	"node_modules",
	".git",
	"dist",
	"build",
	".data",
	".pi",
	".claude",
	".superpowers",
	".gsd",
	".mockups",
	".playwright-mcp",
	"playwright-report",
	"test-results",
]);

/** Relative prefix allowed under dot-directories (ephemeral PA task-specs). */
export const PA_CONTEXT_REL_DIR = ".pa/context";

function toPosix(p: string): string {
	return p.replaceAll("\\", "/");
}

/**
 * Total comparator on directory/file names: compares NFC-normalized form first,
 * then tie-breaks on raw code units so duplicate-id winners are identical across OSes.
 */
export function compareEntryNamesNfc(a: string, b: string): number {
	const aNfc = a.normalize("NFC");
	const bNfc = b.normalize("NFC");
	if (aNfc !== bNfc) return aNfc < bNfc ? -1 : 1;
	if (a !== b) return a < b ? -1 : 1;
	return 0;
}

function isAllowedDirSegment(segment: string, parentRelPosix: string): boolean {
	if (IGNORED_SPEC_DIRS.has(segment)) return false;
	if (segment.startsWith(".")) {
		// Allow descending into `.pa` at root and `.pa/context` beneath it.
		if (parentRelPosix === "" && segment === ".pa") return true;
		return false;
	}
	return true;
}

function shouldDescendDir(segment: string, parentRelPosix: string): boolean {
	if (parentRelPosix === ".pa") {
		return segment === "context";
	}
	return isAllowedDirSegment(segment, parentRelPosix);
}

/**
 * Resolve and validate a candidate spec file path relative to `rootDir`.
 * Rejects path traversal outside `rootDir`, non-`.md` files, and paths inside ignored directories
 * that the index could never discover.
 */
export function resolveSpecPath(rootDir: string, inputPath: string): { absPath: string; relPath: string } {
	const trimmed = inputPath.trim();
	if (!trimmed) throw new Error("Spec path must not be empty");
	if (!trimmed.toLowerCase().endsWith(".md")) {
		throw new Error(`Spec path must end with .md: ${trimmed}`);
	}

	const resolvedRoot = resolve(rootDir);
	const absPath = isAbsolute(trimmed) ? resolve(trimmed) : resolve(resolvedRoot, trimmed);
	const relNative = relative(resolvedRoot, absPath);
	if (!relNative || relNative.startsWith("..") || isAbsolute(relNative)) {
		throw new Error(`Spec path escapes workspace root: ${trimmed}`);
	}

	const relPath = toPosix(relNative);
	const segments = relPath.split("/");
	// Validate every directory segment against the exact traversal policy.
	let parentRel = "";
	for (let i = 0; i < segments.length - 1; i += 1) {
		const seg = segments[i]!;
		if (!shouldDescendDir(seg, parentRel)) {
			throw new Error(`Spec path lies inside an ignored directory and would never be indexed: ${relPath}`);
		}
		parentRel = parentRel ? `${parentRel}/${seg}` : seg;
	}
	if (parentRel === ".pa") {
		throw new Error(`Files under .pa/ must live inside .pa/context/: ${relPath}`);
	}

	return { absPath, relPath };
}

/** True when the workspace Git index already tracks paths under `.pa/context/`. */
export function isPaContextGitTracked(rootDir: string): boolean {
	const result = spawnSync("git", ["-C", rootDir, "ls-files", "--", ".pa/context"], {
		encoding: "utf8",
	});
	if (result.error) throw result.error;
	if (result.status !== 0) {
		const err = (result.stderr || "").trim();
		if (err.includes("not a git repository")) return false;
		throw new Error(err || "git ls-files failed for .pa/context");
	}
	return Boolean(result.stdout.trim());
}

/** Prepare a workspace-local ignore file without replacing existing rules. */
export function ensurePaContextGitExcluded(
	rootDir: string,
	options?: { excludeContext?: boolean },
): boolean {
	const excludeContext = options?.excludeContext !== false;
	const paDir = resolve(rootDir, ".pa");
	if (existsSync(paDir) && lstatSync(paDir).isSymbolicLink()) {
		throw new Error("Cannot prepare exclusion through a .pa symlink");
	}
	mkdirSync(paDir, { recursive: true });
	const ignoreFile = join(paDir, ".gitignore");
	if (!existsSync(ignoreFile)) {
		// Exclusive creation also rejects a dangling symlink or concurrent creator.
		writeFileSync(ignoreFile, excludeContext ? "/.gitignore\n/context/\n" : "/.gitignore\n", {
			flag: "wx",
		});
		return true;
	}
	if (!lstatSync(ignoreFile).isFile()) {
		throw new Error("Cannot modify a non-regular .pa/.gitignore");
	}
	if (!excludeContext) return false;
	const existing = readFileSync(ignoreFile, "utf8");
	const lines = existing.split(/\r?\n/).filter((line) => line.trim());
	if (lines.some((line) => line.trim() === "/context/")) return false;
	appendFileSync(ignoreFile, `${existing && !existing.endsWith("\n") ? "\n" : ""}/context/\n`);
	return true;
}

interface CachedFileEntry {
	mtimeMs: number;
	size: number;
	content: string;
	parsed: ParsedSpecDocument | null;
}

/** Derived in-memory read index over a workspace root, revalidated by `(mtimeMs, size)` on every read. */
export class SpecIndex {
	readonly rootDir: string;
	private readonly fileCache = new Map<string, CachedFileEntry>();
	private cachedGraph: SpecGraph | null = null;
	private lastSpecSignature = "";

	constructor(rootDir: string) {
		this.rootDir = resolve(rootDir);
	}

	/** Revalidate filesystem entries and return the current derived SpecGraph. */
	getGraph(): SpecGraph {
		const discovered: Array<{ relPath: string; absPath: string }> = [];
		this.walk(this.rootDir, "", discovered);

		const seenPaths = new Set<string>();
		const specInputs: SpecFileInput[] = [];
		const signatureParts: string[] = [];

		for (const item of discovered) {
			seenPaths.add(item.relPath);
			let st: ReturnType<typeof statSync>;
			try {
				st = statSync(item.absPath);
			} catch {
				this.fileCache.delete(item.relPath);
				continue;
			}
			if (!st.isFile()) continue;

			let entry = this.fileCache.get(item.relPath);
			if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
				let content: string;
				try {
					content = readFileSync(item.absPath, "utf8");
				} catch {
					this.fileCache.delete(item.relPath);
					continue;
				}
				const parsed = parseSpecDocument(content);
				entry = {
					mtimeMs: st.mtimeMs,
					size: st.size,
					content,
					parsed,
				};
				this.fileCache.set(item.relPath, entry);
			}

			if (entry.parsed) {
				specInputs.push({
					path: item.relPath,
					content: entry.content,
					parsed: entry.parsed,
				});
				signatureParts.push(`${item.relPath}:${entry.mtimeMs}:${entry.size}`);
			}
		}

		// Evict vanished files from cache.
		for (const cachedPath of this.fileCache.keys()) {
			if (!seenPaths.has(cachedPath)) {
				this.fileCache.delete(cachedPath);
			}
		}

		const signature = signatureParts.join("|");
		if (this.cachedGraph && signature === this.lastSpecSignature) {
			return this.cachedGraph;
		}

		this.cachedGraph = buildGraph(specInputs);
		this.lastSpecSignature = signature;
		return this.cachedGraph;
	}

	private walk(absDir: string, relPosix: string, out: Array<{ relPath: string; absPath: string }>): void {
		let entries: Dirent<string>[];
		try {
			entries = readdirSync(absDir, { withFileTypes: true, encoding: "utf8" });
		} catch {
			return;
		}

		// Filter down to traversal candidates first, then sort once in NFC total order.
		const candidates: Array<{ name: string; isDir: boolean }> = [];
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (shouldDescendDir(entry.name, relPosix)) {
					candidates.push({ name: entry.name, isDir: true });
				}
			} else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
				// Never treat files directly under `.pa/` as specs; only `.pa/context/` is scanned.
				if (relPosix !== ".pa") {
					candidates.push({ name: entry.name, isDir: false });
				}
			}
		}

		candidates.sort((a, b) => compareEntryNamesNfc(a.name, b.name));

		for (const cand of candidates) {
			const childRel = relPosix ? `${relPosix}/${cand.name}` : cand.name;
			const childAbs = `${absDir}${sep}${cand.name}`;
			if (cand.isDir) {
				this.walk(childAbs, childRel, out);
			} else {
				out.push({ relPath: childRel, absPath: childAbs });
			}
		}
	}
}

const sharedIndexes = new Map<string, SpecIndex>();

/** Return a reused `SpecIndex` keyed by resolved root path. */
export function getSpecIndex(rootDir: string): SpecIndex {
	const key = resolve(rootDir);
	let index = sharedIndexes.get(key);
	if (!index) {
		index = new SpecIndex(key);
		sharedIndexes.set(key, index);
	}
	return index;
}

/** Evict a cached `SpecIndex` (e.g. when a workspace is removed). */
export function evictSpecIndex(rootDir: string): void {
	sharedIndexes.delete(resolve(rootDir));
}

/**
 * True when `rootDir` contains at least one durable spec (any spec whose `type !== "task-spec"`).
 * Ephemeral `.pa/context/` task-specs never signal that a project has been set up.
 */
export function projectHasSpecs(rootDir: string): boolean {
	try {
		const graph = getSpecIndex(rootDir).getGraph();
		return graph.nodes.some((node) => node.type !== "task-spec");
	} catch {
		return false;
	}
}
