/** Discovers `*.agent.md` profiles under a workspace's `.pi/agents` and `.pa/agents`. */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { type AgentProfileDto, DEFAULT_AGENT_PROFILE_TOOLS, normalizePiTools } from "@pa/contracts";

export const SHIPPED_AGENT_CATALOG_GROUP = "PA 随包";

const AGENT_DIR_SEGMENTS = [
	[".pi", "agents"],
	[".pa", "agents"],
] as const;
const PROFILE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const FORBIDDEN_TOOLS = new Set(["*", "board_add", "board_post", "define_subagent", "invoke_subagent"]);
const MAX_FILE_BYTES = 256_000;

export interface FileAgentWorkspace {
	id: string;
	name: string;
	repoPath: string;
}

export interface AssembleFileAgentProfilesInput {
	/** Process directory. When it is the Personal Agent repo, its agent files ship with every chat. */
	packageRoot: string;
	workspaces?: readonly FileAgentWorkspace[];
	/**
	 * Workspace-local files are limited to these ids.
	 * Omit to include every workspace (the customizations list).
	 */
	activeWorkspaceIds?: readonly string[] | null;
}

/** True when `root` is a Personal Agent checkout (`package.json` name `personal-agent`). */
export function isPersonalAgentRepo(root: string): boolean {
	try {
		const parsed = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown };
		return parsed.name === "personal-agent";
	} catch {
		return false;
	}
}

/** Slug used as the Profile name. `FlashWorker` becomes `flash-worker`. */
export function agentProfileSlug(raw: string): string | null {
	const trimmed = raw.trim();
	if (PROFILE_NAME_RE.test(trimmed) && trimmed !== "main" && trimmed !== "all") return trimmed;
	const kebab = trimmed
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
		.toLowerCase()
		.replace(/[\s_]+/g, "-")
		.replace(/[^a-z0-9-]/g, "")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 32);
	if (!PROFILE_NAME_RE.test(kebab) || kebab === "main" || kebab === "all") return null;
	return kebab;
}

/**
 * Reads agent files for the package root and the selected workspaces.
 * Package-root files are shipped only when that directory is the Personal Agent repo.
 * A workspace whose path is that same directory is not listed twice.
 */
export function assembleFileAgentProfiles(input: AssembleFileAgentProfilesInput): AgentProfileDto[] {
	const packageReal = tryRealpath(input.packageRoot);
	const shipped = packageReal && isPersonalAgentRepo(packageReal);
	const profiles: AgentProfileDto[] = [];
	const seenFiles = new Set<string>();
	if (packageReal) {
		profiles.push(
			...readAgentDir(packageReal, {
				idPrefix: "file:shipped",
				catalogGroup: shipped ? SHIPPED_AGENT_CATALOG_GROUP : null,
				seenFiles,
			}),
		);
	}
	const active = input.activeWorkspaceIds ? new Set(input.activeWorkspaceIds) : null;
	for (const workspace of input.workspaces ?? []) {
		if (active && !active.has(workspace.id)) continue;
		const root = tryRealpath(workspace.repoPath);
		if (!root || root === packageReal) continue;
		const catalogGroup = workspace.name.trim() || workspace.id;
		profiles.push(
			...readAgentDir(root, {
				idPrefix: `file:${workspace.id}`,
				catalogGroup,
				seenFiles,
			}),
		);
	}
	return profiles;
}

/** Drops file profiles whose name is already stored, including disabled rows. */
export function visibleFileAgentProfiles(
	stored: readonly { name: string }[],
	fileProfiles: readonly AgentProfileDto[],
): AgentProfileDto[] {
	const occupied = new Set(stored.map((profile) => profile.name));
	const seen = new Set<string>();
	const visible: AgentProfileDto[] = [];
	for (const profile of fileProfiles) {
		if (occupied.has(profile.name) || seen.has(profile.name)) continue;
		seen.add(profile.name);
		visible.push(profile);
	}
	return visible;
}

/** Stored profiles first, then file profiles that do not reuse a stored name. */
export function mergePromptProfiles(
	stored: readonly AgentProfileDto[],
	fileProfiles: readonly AgentProfileDto[],
): AgentProfileDto[] {
	return [...stored, ...visibleFileAgentProfiles(stored, fileProfiles)].filter((profile) => profile.enabled);
}

function readAgentDir(
	root: string,
	input: { idPrefix: string; catalogGroup: string | null; seenFiles: Set<string> },
): AgentProfileDto[] {
	if (!input.catalogGroup) return [];
	const found: AgentProfileDto[] = [];
	for (const segments of AGENT_DIR_SEGMENTS) {
		const dir = join(root, ...segments);
		if (!existsSync(dir)) continue;
		let names: string[];
		try {
			names = readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
		} catch {
			continue;
		}
		for (const name of names) {
			if (!name.endsWith(".agent.md")) continue;
			const fullPath = join(dir, name);
			const realFile = insideRoot(root, fullPath);
			if (!realFile || input.seenFiles.has(realFile)) continue;
			input.seenFiles.add(realFile);
			const profile = readAgentFile(realFile, name.slice(0, -".agent.md".length), input);
			if (profile) found.push(profile);
		}
	}
	return found;
}

function readAgentFile(
	filePath: string,
	fallbackName: string,
	input: { idPrefix: string; catalogGroup: string | null },
): AgentProfileDto | null {
	let stat: ReturnType<typeof statSync>;
	try {
		stat = statSync(filePath);
	} catch {
		return null;
	}
	if (!stat.isFile() || stat.size > MAX_FILE_BYTES || stat.size === 0) return null;
	let raw: string;
	try {
		raw = readFileSync(filePath, "utf8");
	} catch {
		return null;
	}
	const front = splitFrontmatter(raw);
	const yaml = front?.yaml ?? "";
	const body = (front?.body ?? raw).trim();
	if (!body) return null;
	const name = agentProfileSlug(frontmatterValue(yaml, "name") ?? fallbackName);
	if (!name || !parseBool(frontmatterValue(yaml, "enabled"), true)) return null;
	const tools = parseTools(frontmatterValue(yaml, "tools"));
	if (!tools) return null;
	const description = (frontmatterValue(yaml, "description") ?? "").trim() || firstLine(body);
	const when = stat.mtime.toISOString();
	const catalogGroup = input.catalogGroup ?? SHIPPED_AGENT_CATALOG_GROUP;
	return {
		id: `${input.idPrefix}:${name}`,
		name,
		description,
		scope: "global",
		orgId: null,
		ownerUserId: null,
		tools,
		modelPin: null,
		skills: [],
		userInvocable: parseBool(
			frontmatterValue(yaml, "user-invocable") ?? frontmatterValue(yaml, "userInvocable"),
			false,
		),
		inheritProjectContext: parseBool(
			frontmatterValue(yaml, "inherit-project-context") ?? frontmatterValue(yaml, "inheritProjectContext"),
			false,
		),
		systemPrompt: body,
		enabled: true,
		source: "file",
		catalogGroup,
		createdAt: when,
		updatedAt: when,
	};
}

function parseTools(raw: string | null): string[] | null {
	if (raw == null || raw === "" || raw === "|" || raw === ">") {
		return [...DEFAULT_AGENT_PROFILE_TOOLS];
	}
	const inner = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
	const tools = normalizePiTools(inner.split(/[,\s]+/).map((token) => token.trim().replace(/^["']|["']$/g, "")));
	if (tools.length === 0 || tools.some((tool) => FORBIDDEN_TOOLS.has(tool))) return null;
	return tools;
}

function parseBool(raw: string | null, fallback: boolean): boolean {
	if (raw == null) return fallback;
	if (raw === "true") return true;
	if (raw === "false") return false;
	return fallback;
}

function frontmatterValue(yaml: string, key: string): string | null {
	const match = yaml.match(new RegExp(`^${key}:\\s*(.*)$`, "m"));
	if (!match) return null;
	let value = (match[1] ?? "").trim();
	if (
		(value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
		(value.startsWith("'") && value.endsWith("'") && value.length >= 2)
	) {
		value = value.slice(1, -1);
	}
	return value;
}

function splitFrontmatter(raw: string): { yaml: string; body: string } | null {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
	if (!match) return null;
	return { yaml: match[1] ?? "", body: raw.slice(match[0].length) };
}

function firstLine(body: string): string {
	const line = body.split(/\r?\n/).find((item) => item.trim()) ?? "";
	return line.trim().slice(0, 240);
}

function tryRealpath(path: string): string | null {
	try {
		return realpathSync(path);
	} catch {
		return null;
	}
}

function insideRoot(root: string, candidate: string): string | null {
	try {
		const realTarget = realpathSync(candidate);
		const rel = relative(root, realTarget);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
		return realTarget;
	} catch {
		return null;
	}
}
