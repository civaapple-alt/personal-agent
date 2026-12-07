import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";

const RESOURCE_DIRS = ["extensions", "skills", "prompts", "themes"] as const;
const SKIP_DIRS = new Set(["node_modules", ".git", ".claude-plugin", "dist", "coverage"]);
const SKIP_MARKDOWN = new Set(["readme.md", "介绍.md", "license.md", "changelog.md"]);

export interface LocalResourceLink {
	name: string;
	target: string;
	kind: "dir" | "file";
}

export interface LocalResourceInstallResult {
	kind: "pi-package" | "market";
	source: string;
	installRoot: string;
	names: string[];
}

export interface LocalMarketItem {
	id: string;
	name: string;
	description: string;
	enabled: boolean;
	available: boolean;
}

export interface LocalResourceGroup {
	id: string;
	title: string;
	items: Array<{ name: string; description: string; occupiedBy?: string }>;
}

/** A plugin `agents/*.md` role resolved from an enabled copy. Not an AgentProfile. */
export interface PluginAgentRole {
	name: string;
	description: string;
	systemPrompt: string;
	ownerLabel: string;
	ownerKey: string;
}

export interface LocalResourceDetail {
	id: string;
	name: string;
	description: string;
	enabled: boolean;
	available: boolean;
	groups: LocalResourceGroup[];
}

export interface LocalMarket {
	id: string;
	name: string;
	source: string;
	items: LocalMarketItem[];
}

export function defaultPiSkillsRoot(): string {
	const agentDir = process.env.PI_CODING_AGENT_DIR?.trim();
	if (agentDir) return join(agentDir, "skills");
	return join(homedir(), ".pi", "agent", "skills");
}

/** Lowercase slug Pi accepts as a skill name: a-z, 0-9, single hyphens, at most 64 characters. */
export function sanitizeSkillName(raw: string): string {
	const name = raw
		.trim()
		.toLowerCase()
		.replaceAll("_", "-")
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "");
	if (!name || name.length > 64) return "";
	return name;
}

export function isPiPackageDirectory(root: string): boolean {
	const manifestPath = join(root, "package.json");
	if (existsSync(manifestPath)) {
		try {
			const parsed: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
			const pi =
				parsed && typeof parsed === "object" && "pi" in parsed ? (parsed as { pi?: unknown }).pi : undefined;
			if (pi && typeof pi === "object") {
				for (const key of RESOURCE_DIRS) {
					if (Array.isArray((pi as Record<string, unknown>)[key])) return true;
				}
			}
		} catch {
			// An unreadable manifest does not make the directory a Pi package.
		}
	}
	return RESOURCE_DIRS.some((name) => existsSync(join(root, name)));
}

/**
 * Install a local directory into the Pi user resource set.
 * Pi packages use `pi install` and keep their original path. Other directories are registered as markets; each plugin stays disabled until `enableLocalMarketItem`.
 */
export async function installLocalResourceDirectory(options: {
	sourcePath: string;
	skillsRoot: string;
	installPiPackage: (source: string) => Promise<void>;
}): Promise<LocalResourceInstallResult> {
	const source = resolveExistingDirectory(options.sourcePath);
	if (isPiPackageDirectory(source)) {
		await options.installPiPackage(source);
		return { kind: "pi-package", source, installRoot: source, names: [] };
	}
	const installRoot = registerLocalMarket(options.skillsRoot, source);
	const items = catalogEntries(source);
	if (items.length === 0) throw new Error("这个目录里没有可安装的插件或技能。");
	return { kind: "market", source, installRoot, names: items.map((item) => item.id) };
}

/** Copy one plugin or skill from a registered market into the Pi user skill root. */
export function enableLocalMarketItem(skillsRoot: string, sourcePath: string, itemId: string): LocalMarketItem {
	const source = resolveExistingDirectory(sourcePath);
	const item = catalogEntries(source).find((entry) => entry.id === itemId);
	if (!item) throw new Error("市场里没有这个插件。");
	if (!item.dir) throw new Error("这个插件没有本地文件，不能启用。");
	const installRoot = registerLocalMarket(skillsRoot, source);
	const enabled = readEnabledIds(installRoot);
	const dest = join(installRoot, item.id);
	if (!enabled.has(item.id)) {
		const links = collectLocalResourceLinks(item.dir);
		if (links.length === 0) throw new Error("这个插件里没有可启用的技能、命令或子智能体说明。");
		placeLinks(dest, links);
		enabled.add(item.id);
		writeFileSync(join(installRoot, "enabled.json"), `${JSON.stringify({ items: [...enabled].sort() }, null, 2)}\n`);
	}
	ensureAgentCopies(item.dir, dest);
	return { ...publicItem(item, true), enabled: true };
}

/** Remove one enabled plugin copy. The market registration and the source directory stay. */
export function disableLocalMarketItem(skillsRoot: string, sourcePath: string, itemId: string): LocalMarketItem {
	const source = resolveExistingDirectory(sourcePath);
	const item = catalogEntries(source).find((entry) => entry.id === itemId);
	if (!item) throw new Error("市场里没有这个插件。");
	const installRoot = marketInstallRoot(skillsRoot, source);
	if (!existsSync(installRoot)) throw new Error("还没有这个市场。");
	const enabled = readEnabledIds(installRoot);
	enabled.delete(item.id);
	writeFileSync(join(installRoot, "enabled.json"), `${JSON.stringify({ items: [...enabled].sort() }, null, 2)}\n`);
	removeTreeInside(installRoot, item.id);
	return { ...publicItem(item, false), enabled: false };
}

export function describeLocalMarketItem(skillsRoot: string, marketId: string, itemId: string): LocalResourceDetail {
	const installRoot = resolve(skillsRoot, "pa-local", marketId);
	const source = readMarketSource(installRoot);
	if (!source) throw new Error("还没有这个市场。");
	const item = catalogEntries(source).find((entry) => entry.id === itemId);
	if (!item) throw new Error("市场里没有这个插件。");
	const enabled = isItemEnabled(installRoot, item, readEnabledIds(installRoot));
	return {
		...publicItem(item, enabled),
		enabled,
		groups: item.dir ? annotateOccupiedAgents(skillsRoot, marketId, item.id, describeGroups(item.dir)) : [],
	};
}

/**
 * The earliest enabled market copy that defines `name`.
 * `pi install` packages are not under `pa-local` and are ignored.
 * A saved AgentProfile still wins; this function does not know about profiles.
 */
export function resolveEnabledPluginAgent(skillsRoot: string, name: string): PluginAgentRole | null {
	const wanted = name.trim();
	if (!wanted) return null;
	return pluginAgentOwners(skillsRoot).get(wanted) ?? null;
}

/** `/skill:<name>` at the start of a user message. Later words are skill arguments. */
export function parseSelectedSkillName(prompt: string): string | null {
	const match = prompt.trim().match(/^\/skill:([a-zA-Z0-9][a-zA-Z0-9_-]*)(?:\s|$)/);
	if (!match?.[1]) return null;
	return sanitizeSkillName(match[1]) || null;
}

/**
 * Name and one-line description of every agent in the enabled plugin that owns
 * the skill Pi would load. The markdown body stays on disk until dispatch.
 */
export function listAgentsForSelectedSkill(
	skillsRoot: string,
	skillName: string,
): Array<{ name: string; description: string }> {
	const wanted = sanitizeSkillName(skillName);
	if (!wanted) return [];
	const skillFile = findFirstSkillFile(skillsRoot, wanted);
	if (!skillFile) return [];
	const itemDir = enabledItemDirContaining(skillsRoot, skillFile);
	if (!itemDir) return [];
	repairItemAgents(skillsRoot, itemDir);
	return collectAgentDocuments(itemDir)
		.map(({ name, description }) => ({ name, description }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

export function describeResourceDirectory(dir: string): LocalResourceDetail {
	const source = resolveExistingDirectory(dir);
	const manifest = readPluginManifest(source);
	const name = manifest.name || basename(source);
	return {
		id: sanitizeSkillName(name) || name,
		name,
		description: manifest.description,
		enabled: true,
		available: true,
		groups: describeGroups(source),
	};
}

export function collectLocalResourceLinks(root: string): LocalResourceLink[] {
	const links: LocalResourceLink[] = [];
	const used = new Set<string>();
	const rootSkill = join(root, "SKILL.md");
	if (existsSync(rootSkill)) {
		pushLink(links, used, skillName(rootSkill, basename(root)), root, "dir", basename(root));
		return links;
	}
	const walk = (dir: string) => {
		let entries: Array<{
			name: string;
			isSymbolicLink: () => boolean;
			isDirectory: () => boolean;
			isFile: () => boolean;
		}>;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				if (existsSync(join(full, "SKILL.md"))) {
					pushLink(links, used, skillName(join(full, "SKILL.md"), entry.name), full, "dir", entry.name);
				} else {
					walk(full);
				}
				continue;
			}
			if (!entry.isFile() || !entry.name.endsWith(".md") || entry.name === "SKILL.md") continue;
			if (SKIP_MARKDOWN.has(entry.name.toLowerCase())) continue;
			const stem = entry.name.slice(0, -3);
			const name = skillName(full, stem);
			if (!markdownHasDescription(full)) continue;
			pushLink(links, used, name, full, "file", basename(dir));
		}
	};
	walk(root);
	return links;
}

function resolveExistingDirectory(sourcePath: string): string {
	const trimmed = sourcePath.trim();
	if (!trimmed) throw new Error("请提供本地目录的绝对路径。");
	if (!existsSync(trimmed)) throw new Error("目录不存在。");
	let source: string;
	try {
		source = resolve(trimmed);
		if (!statSync(source).isDirectory()) throw new Error("请指定目录，而不是文件。");
	} catch (error) {
		if (error instanceof Error && error.message.startsWith("请")) throw error;
		throw new Error("目录不存在或无法读取。");
	}
	return source;
}

/** Markets registered under `skillsRoot/pa-local`. Rows are plugins or skills, not every inner file. */
export function listInstalledLocalMarkets(skillsRoot: string): LocalMarket[] {
	const paLocal = join(skillsRoot, "pa-local");
	if (!existsSync(paLocal)) return [];
	const markets: LocalMarket[] = [];
	let entries: Array<{ name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean }>;
	try {
		entries = readdirSync(paLocal, { withFileTypes: true });
	} catch {
		return [];
	}
	for (const entry of entries) {
		if (entry.name.startsWith(".") || entry.name === "source.json") continue;
		const dir = join(paLocal, entry.name);
		if (!isDirectoryEntry(dir, entry)) continue;
		const source = readMarketSource(dir);
		const enabled = readEnabledIds(dir);
		const items = source
			? catalogEntries(source).map((item) => publicItem(item, isItemEnabled(dir, item, enabled)))
			: [];
		markets.push({
			id: entry.name,
			name: source ? marketTitle(source, entry.name) : titleFromSlug(entry.name),
			source,
			items,
		});
	}
	markets.sort((a, b) => a.name.localeCompare(b.name, "zh"));
	return markets;
}

function marketInstallRoot(skillsRoot: string, source: string): string {
	const paLocal = resolve(skillsRoot, "pa-local");
	const slug = sanitizeSkillName(basename(source));
	if (!slug) throw new Error("目录名不能作为安装名。");
	const installRoot = resolve(paLocal, slug);
	if (installRoot !== paLocal && !installRoot.startsWith(`${paLocal}${sep}`)) {
		throw new Error("安装位置超出 Pi 用户技能目录。");
	}
	return installRoot;
}

function removeTreeInside(parent: string, name: string): void {
	const dest = resolve(parent, name);
	if (dest === parent || !dest.startsWith(`${parent}${sep}`)) return;
	rmSync(dest, { recursive: true, force: true });
}

function registerLocalMarket(skillsRoot: string, source: string): string {
	const installRoot = marketInstallRoot(skillsRoot, source);
	mkdirSync(installRoot, { recursive: true });
	writeFileSync(join(installRoot, "source.json"), `${JSON.stringify({ source }, null, 2)}\n`);
	const enabledPath = join(installRoot, "enabled.json");
	if (!existsSync(enabledPath)) writeFileSync(enabledPath, `${JSON.stringify({ items: [] }, null, 2)}\n`);
	return installRoot;
}

interface CatalogEntry {
	id: string;
	name: string;
	description: string;
	dir: string | null;
}

function publicItem(item: CatalogEntry, enabled: boolean): LocalMarketItem {
	return {
		id: item.id,
		name: item.name,
		description: item.description,
		enabled,
		available: Boolean(item.dir),
	};
}

function catalogEntries(root: string): CatalogEntry[] {
	const fromMarketplace = readMarketplaceEntries(root);
	const found = fromMarketplace ?? scanLooseEntries(root);
	const used = new Set<string>();
	const entries: CatalogEntry[] = [];
	for (const entry of found) {
		let id = sanitizeSkillName(entry.name);
		if (!id) continue;
		if (used.has(id)) id = uniqueSuffix(id, used);
		used.add(id);
		entries.push({ ...entry, id });
	}
	return entries;
}

function readMarketplaceEntries(root: string): CatalogEntry[] | null {
	const parsed = readJson(join(root, ".claude-plugin", "marketplace.json"));
	if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { plugins?: unknown }).plugins)) return null;
	const plugins = (parsed as { plugins: unknown[] }).plugins;
	const entries: CatalogEntry[] = [];
	for (const plugin of plugins) {
		if (!plugin || typeof plugin !== "object") continue;
		const record = plugin as { name?: unknown; description?: unknown; source?: unknown };
		const name = typeof record.name === "string" ? record.name.trim() : "";
		if (!name) continue;
		const dir = localPluginDir(root, record.source, name);
		const manifest = dir ? readPluginManifest(dir) : { name: "", description: "" };
		entries.push({
			id: name,
			name,
			description: (typeof record.description === "string" ? record.description : manifest.description).trim(),
			dir,
		});
	}
	return entries;
}

function scanLooseEntries(root: string): CatalogEntry[] {
	let entries: Array<{ name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean }>;
	try {
		entries = readdirSync(root, { withFileTypes: true });
	} catch {
		return [];
	}
	const found: CatalogEntry[] = [];
	for (const entry of entries) {
		if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
		const dir = join(root, entry.name);
		if (!isDirectoryEntry(dir, entry)) continue;
		const manifest = readPluginManifest(dir);
		const skillFile = join(dir, "SKILL.md");
		if (!manifest.name && !existsSync(skillFile)) continue;
		const skill = existsSync(skillFile) ? skillName(skillFile, entry.name) : entry.name;
		found.push({
			id: entry.name,
			name: manifest.name || skill,
			description: manifest.description || readSkillDescription(skillFile),
			dir,
		});
	}
	return found;
}

function localPluginDir(root: string, source: unknown, name: string): string | null {
	if (typeof source === "string" && (source.startsWith("./") || source.startsWith(".\\"))) {
		const dir = resolve(root, source);
		if ((dir === root || dir.startsWith(`${root}${sep}`)) && existsSync(dir) && statSync(dir).isDirectory())
			return dir;
		return null;
	}
	const fallback = join(root, "plugins", name);
	if (existsSync(fallback) && statSync(fallback).isDirectory()) return fallback;
	return null;
}

function readPluginManifest(dir: string): { name: string; description: string } {
	for (const file of [join(dir, ".claude-plugin", "plugin.json"), join(dir, "plugin.json")]) {
		const parsed = readJson(file);
		if (!parsed || typeof parsed !== "object") continue;
		const record = parsed as { name?: unknown; description?: unknown };
		return {
			name: typeof record.name === "string" ? record.name.trim() : "",
			description: typeof record.description === "string" ? record.description.trim() : "",
		};
	}
	return { name: "", description: "" };
}

function marketTitle(source: string, fallbackSlug: string): string {
	const parsed = readJson(join(source, ".claude-plugin", "marketplace.json"));
	const raw = parsed && typeof parsed === "object" ? (parsed as { name?: unknown }).name : undefined;
	if (typeof raw === "string" && raw.trim()) return displayName(raw.trim(), fallbackSlug);
	return titleFromSlug(fallbackSlug);
}

function displayName(raw: string, fallback: string): string {
	if (raw.includes(" ") || /[A-Z]/.test(raw)) return raw;
	const slug = sanitizeSkillName(raw);
	return slug ? titleFromSlug(slug) : titleFromSlug(fallback);
}

function readEnabledIds(installRoot: string): Set<string> {
	const parsed = readJson(join(installRoot, "enabled.json"));
	const items = parsed && typeof parsed === "object" ? (parsed as { items?: unknown }).items : undefined;
	if (!Array.isArray(items)) return new Set();
	return new Set(items.filter((item): item is string => typeof item === "string"));
}

function isItemEnabled(installRoot: string, item: CatalogEntry, recorded: Set<string>): boolean {
	if (recorded.has(item.id)) return true;
	if (!item.dir) return false;
	if (existsSync(join(installRoot, item.id, "SKILL.md")) || hasCopiedChild(join(installRoot, item.id))) return true;
	const links = collectLocalResourceLinks(item.dir);
	return links.length > 0 && links.every((link) => existsSync(join(installRoot, link.name, "SKILL.md")));
}

function hasCopiedChild(dir: string): boolean {
	if (!existsSync(dir)) return false;
	try {
		return readdirSync(dir).some((name) => existsSync(join(dir, name, "SKILL.md")));
	} catch {
		return false;
	}
}

function placeLinks(dest: string, links: LocalResourceLink[]): void {
	mkdirSync(dest, { recursive: true });
	for (const link of links) {
		if (link.kind === "dir") {
			cpSync(link.target, join(dest, link.name), { recursive: true, dereference: true });
			continue;
		}
		const skillDir = join(dest, link.name);
		mkdirSync(skillDir, { recursive: true });
		cpSync(link.target, join(skillDir, "SKILL.md"), { dereference: true });
	}
}

const PLUGIN_AGENT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** Keep `agents/*.md` inside the item copy. Flattened skill links do not preserve that directory. */
function ensureAgentCopies(sourceDir: string, dest: string): void {
	if (!existsSync(sourceDir) || existsSync(join(sourceDir, "SKILL.md"))) return;
	const visit = (dir: string) => {
		let entries: Array<{ name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean }>;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
			const full = join(dir, entry.name);
			if (!entry.isDirectory()) continue;
			if (entry.name === "agents") {
				copyAgentTree(full, join(dest, "agents"));
				continue;
			}
			if (existsSync(join(full, "SKILL.md"))) continue;
			visit(full);
		}
	};
	visit(sourceDir);
}

function copyAgentTree(source: string, dest: string): void {
	let entries: Array<{
		name: string;
		isDirectory: () => boolean;
		isFile: () => boolean;
		isSymbolicLink: () => boolean;
	}>;
	try {
		entries = readdirSync(source, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
		const full = join(source, entry.name);
		if (entry.isDirectory()) {
			copyAgentTree(full, dest);
			continue;
		}
		if (!entry.isFile() || !entry.name.endsWith(".md") || SKIP_MARKDOWN.has(entry.name.toLowerCase())) continue;
		if (!markdownHasDescription(full)) continue;
		mkdirSync(dest, { recursive: true });
		cpSync(full, join(dest, entry.name), { dereference: true });
	}
}

function pluginAgentOwners(skillsRoot: string): Map<string, PluginAgentRole> {
	const copies = enabledPluginCopies(skillsRoot).sort(
		(a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key),
	);
	const owners = new Map<string, PluginAgentRole>();
	for (const copy of copies) {
		for (const role of collectAgentDocuments(copy.dir)) {
			if (owners.has(role.name)) continue;
			owners.set(role.name, { ...role, ownerLabel: copy.label, ownerKey: copy.key });
		}
	}
	return owners;
}

function enabledPluginCopies(
	skillsRoot: string,
): Array<{ key: string; label: string; dir: string; createdAt: number }> {
	const copies: Array<{ key: string; label: string; dir: string; createdAt: number }> = [];
	for (const market of listInstalledLocalMarkets(skillsRoot)) {
		const installRoot = join(skillsRoot, "pa-local", market.id);
		const enabled = readEnabledIds(installRoot);
		const catalog = market.source ? catalogEntries(market.source) : [];
		for (const item of market.items) {
			if (!enabled.has(item.id)) continue;
			const dir = join(installRoot, item.id);
			if (!existsSync(dir)) continue;
			const stat = statSync(dir);
			const createdAt = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
			const entry = catalog.find((candidate) => candidate.id === item.id);
			if (entry?.dir) ensureAgentCopies(entry.dir, dir);
			copies.push({ key: `${market.id}/${item.id}`, label: item.name, dir, createdAt });
		}
	}
	return copies;
}

function findFirstSkillFile(root: string, wanted: string): string | null {
	const visit = (dir: string): string | null => {
		const skillMd = join(dir, "SKILL.md");
		if (existsSync(skillMd)) {
			const name = sanitizeSkillName(displaySkillName(skillMd, basename(dir)));
			return name === wanted ? skillMd : null;
		}
		let entries: Array<{ name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean }>;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return null;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
			const full = join(dir, entry.name);
			if (!entry.isDirectory()) continue;
			const found = visit(full);
			if (found) return found;
		}
		return null;
	};
	return visit(root);
}

function enabledItemDirContaining(skillsRoot: string, skillFile: string): string | null {
	const paLocal = resolve(skillsRoot, "pa-local");
	const file = resolve(skillFile);
	if (file !== paLocal && !file.startsWith(`${paLocal}${sep}`)) return null;
	const parts = file.slice(paLocal.length + 1).split(sep);
	const marketId = parts[0];
	const itemId = parts[1];
	if (!marketId || !itemId) return null;
	if (!readEnabledIds(join(paLocal, marketId)).has(itemId)) return null;
	return join(paLocal, marketId, itemId);
}

function repairItemAgents(skillsRoot: string, itemDir: string): void {
	const paLocal = resolve(skillsRoot, "pa-local");
	const parts = resolve(itemDir)
		.slice(paLocal.length + 1)
		.split(sep);
	const marketId = parts[0];
	const itemId = parts[1];
	if (!marketId || !itemId) return;
	const source = readMarketSource(join(paLocal, marketId));
	if (!source) return;
	const entry = catalogEntries(source).find((candidate) => candidate.id === itemId);
	if (entry?.dir) ensureAgentCopies(entry.dir, itemDir);
}

function collectAgentDocuments(dir: string): Array<{ name: string; description: string; systemPrompt: string }> {
	const found: Array<{ name: string; description: string; systemPrompt: string }> = [];
	const seen = new Set<string>();
	const visit = (current: string) => {
		let entries: Array<{ name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean }>;
		try {
			entries = readdirSync(current, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
			const full = join(current, entry.name);
			if (!entry.isDirectory()) continue;
			if (entry.name === "agents") readAgentDir(full, found, seen);
			else visit(full);
		}
	};
	visit(dir);
	return found;
}

function readAgentDir(
	dir: string,
	found: Array<{ name: string; description: string; systemPrompt: string }>,
	seen: Set<string>,
): void {
	let entries: Array<{
		name: string;
		isDirectory: () => boolean;
		isFile: () => boolean;
		isSymbolicLink: () => boolean;
	}>;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			readAgentDir(full, found, seen);
			continue;
		}
		if (!entry.isFile() || !entry.name.endsWith(".md") || SKIP_MARKDOWN.has(entry.name.toLowerCase())) continue;
		const role = readAgentDocument(full, entry.name.slice(0, -3));
		if (!role || seen.has(role.name)) continue;
		seen.add(role.name);
		found.push(role);
	}
}

function readAgentDocument(
	filePath: string,
	fallback: string,
): { name: string; description: string; systemPrompt: string } | null {
	let raw = "";
	try {
		raw = readFileSync(filePath, "utf8");
	} catch {
		return null;
	}
	if (!readFrontmatter(raw).hasDescription) return null;
	const name = displaySkillName(filePath, fallback);
	if (!PLUGIN_AGENT_NAME_RE.test(name)) return null;
	const systemPrompt = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, "").trim();
	if (!systemPrompt) return null;
	return { name, description: readSkillDescription(filePath), systemPrompt };
}

function annotateOccupiedAgents(
	skillsRoot: string,
	marketId: string,
	itemId: string,
	groups: LocalResourceGroup[],
): LocalResourceGroup[] {
	const owners = pluginAgentOwners(skillsRoot);
	const self = `${marketId}/${itemId}`;
	return groups.map((group) => {
		if (group.id !== "agents") return group;
		return {
			...group,
			items: group.items.map((item) => {
				const owner = owners.get(item.name);
				if (!owner || owner.ownerKey === self) return item;
				return { ...item, occupiedBy: owner.ownerLabel };
			}),
		};
	});
}

const GROUP_TITLES: Record<string, string> = {
	skills: "技能",
	agents: "子智能体",
	mcp: "MCP",
	rules: "规则",
	commands: "命令",
};

function describeGroups(dir: string): LocalResourceGroup[] {
	const buckets: Record<string, Array<{ name: string; description: string }>> = {
		skills: [],
		agents: [],
		mcp: [],
		rules: [],
		commands: [],
	};
	if (existsSync(join(dir, "SKILL.md"))) absorbSkillDir(dir, buckets.skills ?? [], buckets.agents ?? []);
	collectSkillTree(join(dir, "skills"), buckets.skills ?? [], buckets.agents ?? []);
	collectMarkdownFiles(join(dir, "agents"), buckets.agents ?? []);
	collectMarkdownFiles(join(dir, "commands"), buckets.commands ?? []);
	collectMarkdownFiles(join(dir, "rules"), buckets.rules ?? []);
	collectMcp(dir, buckets.mcp ?? []);
	return Object.entries(GROUP_TITLES)
		.map(([id, title]) => ({ id, title, items: buckets[id] ?? [] }))
		.filter((group) => group.items.length > 0);
}

function collectSkillTree(
	dir: string,
	skills: Array<{ name: string; description: string }>,
	agents: Array<{ name: string; description: string }>,
): void {
	if (!existsSync(dir)) return;
	let entries: Array<{ name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean }>;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
		const child = join(dir, entry.name);
		if (!isDirectoryEntry(child, entry)) continue;
		if (existsSync(join(child, "SKILL.md"))) absorbSkillDir(child, skills, agents);
		else collectSkillTree(child, skills, agents);
	}
}

function absorbSkillDir(
	dir: string,
	skills: Array<{ name: string; description: string }>,
	agents: Array<{ name: string; description: string }>,
): void {
	const file = join(dir, "SKILL.md");
	skills.push({ name: displaySkillName(file, basename(dir)), description: readSkillDescription(file) });
	collectMarkdownFiles(join(dir, "agents"), agents);
}

function collectMarkdownFiles(dir: string, items: Array<{ name: string; description: string }>): void {
	if (!existsSync(dir)) return;
	let entries: Array<{ name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean }>;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		if (entry.name.startsWith(".")) continue;
		const child = join(dir, entry.name);
		if (isDirectoryEntry(child, entry)) {
			collectMarkdownFiles(child, items);
			continue;
		}
		if (!entry.name.endsWith(".md") || SKIP_MARKDOWN.has(entry.name.toLowerCase())) continue;
		if (!markdownHasDescription(child)) continue;
		items.push({ name: displaySkillName(child, entry.name.slice(0, -3)), description: readSkillDescription(child) });
	}
}

function collectMcp(dir: string, items: Array<{ name: string; description: string }>): void {
	for (const file of [join(dir, ".mcp.json"), join(dir, "mcp.json")]) {
		const parsed = readJson(file);
		if (!parsed || typeof parsed !== "object") continue;
		const servers = (parsed as { mcpServers?: unknown }).mcpServers;
		if (servers && typeof servers === "object" && !Array.isArray(servers)) {
			for (const name of Object.keys(servers)) items.push({ name, description: "" });
			continue;
		}
		items.push({ name: basename(file), description: "" });
	}
}

function readJson(file: string): unknown {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

function pushLink(
	links: LocalResourceLink[],
	used: Set<string>,
	preferred: string,
	target: string,
	kind: "dir" | "file",
	parentHint: string,
) {
	const base = sanitizeSkillName(preferred);
	if (!base) return;
	let name = base;
	if (used.has(name)) {
		const qualified = sanitizeSkillName(`${parentHint}-${base}`);
		name = qualified && !used.has(qualified) ? qualified : uniqueSuffix(base, used);
	}
	used.add(name);
	links.push({ name, target, kind });
}

function uniqueSuffix(base: string, used: Set<string>): string {
	let n = 2;
	while (used.has(`${base}-${n}`)) n += 1;
	return `${base}-${n}`;
}

function displaySkillName(filePath: string, fallback: string): string {
	const raw = skillName(filePath, fallback);
	return sanitizeSkillName(raw) || raw;
}

function skillName(filePath: string, fallback: string): string {
	try {
		const frontmatter = readFrontmatter(readFileSync(filePath, "utf8"));
		return frontmatter.name || fallback;
	} catch {
		return fallback;
	}
}

function markdownHasDescription(filePath: string): boolean {
	try {
		return readFrontmatter(readFileSync(filePath, "utf8")).hasDescription;
	} catch {
		return false;
	}
}

function isDirectoryEntry(path: string, entry: { isDirectory: () => boolean; isSymbolicLink: () => boolean }): boolean {
	if (entry.isDirectory()) return true;
	if (!entry.isSymbolicLink()) return false;
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

function readMarketSource(dir: string): string {
	try {
		const parsed: unknown = JSON.parse(readFileSync(join(dir, "source.json"), "utf8"));
		if (parsed && typeof parsed === "object" && "source" in parsed) {
			const source = (parsed as { source?: unknown }).source;
			if (typeof source === "string") return source;
		}
	} catch {
		// A copy without provenance still belongs in the market list.
	}
	return "";
}

function titleFromSlug(slug: string): string {
	return slug
		.split("-")
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");
}

function readSkillDescription(filePath: string): string {
	try {
		const match = readFileSync(filePath, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/);
		const body = match?.[1];
		if (!body) return "";
		const folded = body.match(/^description:\s*>-?\s*\n((?:[ \t].*(?:\n|$))*)/m)?.[1];
		const text = folded
			? folded.replace(/^[ \t]+/gm, " ")
			: (body.match(/^description:\s*["']?(.+?)["']?\s*$/m)?.[1] ?? "");
		return text.replace(/\s+/g, " ").trim().slice(0, 160);
	} catch {
		return "";
	}
}

function readFrontmatter(raw: string): { name?: string; hasDescription: boolean } {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match?.[1]) return { hasDescription: false };
	const body = match[1];
	const name = body.match(/^name:\s*["']?([^"'\r\n]+)["']?/m)?.[1]?.trim();
	return { name, hasDescription: /^description:\s*/m.test(body) };
}
