import type {
	ManagedSkillEntryDto,
	ManagedSkillScriptDetailDto,
	PiNativeSkillDto,
	SkillTrustScope,
} from "@pa/contracts/skill-trust";

/** Left-nav leaf selection — always a concrete source group, never an aggregate「全部」. */
export type SkillsNavSelection =
	| { kind: "platform_scope"; scope: SkillTrustScope; scopeId?: string }
	| { kind: "workspace_repo"; repoKey: string }
	| { kind: "pa_builtin"; source: string }
	| { kind: "pi_package"; packageId: string }
	| { kind: "host_user"; root: "agents" | "pi_agent" };

export interface PiPackageRef {
	/** Stable id aligned with `pi list`, e.g. `git:github.com/backnotprop/pstack`. */
	id: string;
	/** Short display label, e.g. `pstack`. */
	shortLabel: string;
}

export interface ManagedScopeGroup {
	scopeId: string;
	label: string;
	count: number;
}

export interface WorkspaceRepoGroup {
	repoKey: string;
	repoLabel: string;
	workspaceId: string;
	workspaceLabel: string;
	count: number;
}

export interface PiPackageGroup {
	id: string;
	shortLabel: string;
	count: number;
}

export interface SkillsSourceCatalog {
	platformWorkspaces: ManagedScopeGroup[];
	platformOrgs: ManagedScopeGroup[];
	platformPersonalCount: number;
	platformGlobalCount: number;
	workspaceRepos: WorkspaceRepoGroup[];
	builtinSources: Array<[string, number]>;
	piPackages: PiPackageGroup[];
	hostAgentsCount: number;
	hostPiAgentCount: number;
	platformSkills: ManagedSkillEntryDto[];
	repoSkills: ManagedSkillEntryDto[];
	builtinSkills: PiNativeSkillDto[];
	packageSkills: PiNativeSkillDto[];
	hostAgentsSkills: PiNativeSkillDto[];
	hostPiAgentSkills: PiNativeSkillDto[];
}

export type PreviewTarget =
	| { kind: "managed"; key: string; skill: ManagedSkillEntryDto }
	| { kind: "native"; key: string; skill: PiNativeSkillDto };

export interface UnifiedSkillPreviewDetail {
	filePath: string | null;
	content: string;
	truncated?: boolean;
	files: ManagedSkillScriptDetailDto[];
}

export interface SkillsHeading {
	title: string;
	subtitle: string;
}

export function normalizeSkillPath(path: string): string {
	return path.replaceAll("\\", "/");
}

export function formatPiSourceLabel(source: string): string {
	if (source === "pa-builtin:role-skills") return "岗位方法 (role-skills)";
	if (source === "pa-builtin:workflow") return "协作工作流";
	if (source === "pa-builtin:self-inspect") return "宿主自检";
	if (source === "pa-builtin:skills") return "便携技能";
	if (source === "local" || source === "auto") return "本机用户";
	if (source.startsWith("git:")) return source.slice("git:".length);
	if (source.startsWith("npm:")) return source.slice("npm:".length);
	return source;
}

export function stripScopePrefix(label: string): string {
	return label.replace(/^(工作区|仓库|组织)\s*·\s*/, "");
}

export function skillKey(skill: Pick<ManagedSkillEntryDto, "scope" | "scopeId" | "name">): string {
	return `${skill.scope}:${skill.scopeId}:${skill.name}`;
}

export function groupSkillPreviewFiles(files: ManagedSkillScriptDetailDto[]) {
	const groups = new Map<string, ManagedSkillScriptDetailDto[]>();
	for (const file of files) {
		const slashIdx = file.path.indexOf("/");
		const group = slashIdx > 0 ? `${file.path.slice(0, slashIdx)}/` : "根目录";
		const list = groups.get(group) ?? [];
		list.push(file);
		groups.set(group, list);
	}
	return [...groups.entries()].map(([group, items]) => ({ group, items }));
}

export function splitFrontmatterForMarkdown(raw: string): { frontmatter: string | null; body: string } {
	const match = raw.match(/^(---\r?\n[\s\S]*?\r?\n---)\r?\n?([\s\S]*)$/u);
	if (!match) return { frontmatter: null, body: raw };
	return { frontmatter: match[1]!, body: match[2]!.trimStart() };
}

/** True when path lives under PA `.data/skills/{global,orgs,users,workspaces}/`. */
export function isPlatformManagedPath(filePath: string): boolean {
	const path = normalizeSkillPath(filePath);
	return /\/skills\/(workspaces|global|orgs|users)(\/|$)/.test(path);
}

/** Repo-local skill dirs: `<repo>/.agents/skills` or `<repo>/.pi/skills` (not `~/.pi/agent/skills`). */
export function isWorkspaceRepoSkillPath(filePath: string): boolean {
	const path = normalizeSkillPath(filePath);
	if (/\/\.pi\/agent\/skills\//.test(path)) return false;
	return /\/\.agents\/skills\//.test(path) || /\/\.pi\/skills\//.test(path);
}

export function deriveWorkspaceRepoRef(filePath: string): { repoKey: string; repoLabel: string } | null {
	const path = normalizeSkillPath(filePath);
	if (/\/\.pi\/agent\/skills\//.test(path)) return null;
	let marker = "/.agents/skills/";
	let idx = path.indexOf(marker);
	if (idx < 0) {
		marker = "/.pi/skills/";
		idx = path.indexOf(marker);
	}
	if (idx < 0) return null;
	const repoKey = path.slice(0, idx);
	const parts = repoKey.split("/").filter(Boolean);
	return { repoKey, repoLabel: parts.at(-1) ?? repoKey };
}

/**
 * Map an install path to a `pi list` package id.
 * `~/.pi/agent/git/github.com/backnotprop/pstack/...` → `{ id: "git:github.com/backnotprop/pstack", shortLabel: "pstack" }`
 */
export function derivePiPackageRef(filePath: string | null | undefined): PiPackageRef | null {
	if (!filePath) return null;
	const path = normalizeSkillPath(filePath);
	const git = path.match(/\/\.pi\/agent\/git\/([^/]+\/[^/]+\/[^/]+)(?=\/|$)/);
	if (git?.[1]) {
		const idPath = git[1];
		return { id: `git:${idPath}`, shortLabel: idPath.split("/").at(-1) ?? idPath };
	}
	const npm = path.match(/\/\.pi\/agent\/npm\/(?:node_modules\/)?([^/]+)(?=\/|$)/);
	if (npm?.[1]) {
		return { id: `npm:${npm[1]}`, shortLabel: npm[1] };
	}
	return null;
}

export function classifyHostUserRoot(filePath: string | null | undefined): "agents" | "pi_agent" | null {
	if (!filePath) return null;
	const path = normalizeSkillPath(filePath);
	if (/\/\.pi\/agent\/skills\//.test(path)) return "pi_agent";
	// Home-level only: `<home>/.agents/skills` — not `<repo>/.agents/skills`.
	if (/\/\.agents\/skills\//.test(path)) {
		const before = path.slice(0, path.indexOf("/.agents/skills/"));
		// Home-level only (`/Users/<name>` / `/home/<name>`), not `<repo>/.agents/skills`.
		if (/\/(Users|home)\/[^/]+$/.test(before) || /^\/[^/]+$/.test(before)) return "agents";
		return null;
	}
	return null;
}

/** Settings-aligned origin badge for Composer `/` commands (kind stays in section headers). */
export function describeCommandOrigin(cmd: {
	filePath: string | null;
	origin?: string;
	scope?: string;
}): { label: string; title: string } {
	const path = cmd.filePath ? normalizeSkillPath(cmd.filePath) : "";
	if (path.includes("/pa-extensions/workflow/skills/")) {
		return { label: "PA 随包 · 协作工作流", title: path };
	}
	if (path.includes("/pa-extensions/self-inspect/skills/")) {
		return { label: "PA 随包 · 宿主自检", title: path };
	}
	if (path.includes("/pi-extensions/skills/")) {
		return { label: "PA 随包 · 便携技能", title: path };
	}
	if (path && isPlatformManagedPath(path)) {
		return { label: "平台托管", title: path };
	}
	const pkg = derivePiPackageRef(cmd.filePath);
	if (pkg) {
		return { label: `Pi 包 · ${pkg.shortLabel}`, title: pkg.id };
	}
	const hostRoot = classifyHostUserRoot(cmd.filePath);
	if (hostRoot === "agents") {
		return { label: "宿主机 · ~/.agents/skills", title: path || "~/.agents/skills" };
	}
	if (hostRoot === "pi_agent") {
		return { label: "宿主机 · ~/.pi/agent/skills", title: path || "~/.pi/agent/skills" };
	}
	if (path && isWorkspaceRepoSkillPath(path)) {
		const repo = deriveWorkspaceRepoRef(path);
		return {
			label: repo ? `仓库 · ${repo.repoLabel}` : "工作区仓库",
			title: path,
		};
	}
	if (cmd.origin === "package") {
		return { label: "Pi 包", title: path || "package" };
	}
	if (cmd.scope === "project") {
		return { label: "项目", title: path || "project" };
	}
	return { label: "本机用户", title: path || cmd.scope || "user" };
}

function emptyCatalog(): SkillsSourceCatalog {
	return {
		platformWorkspaces: [],
		platformOrgs: [],
		platformPersonalCount: 0,
		platformGlobalCount: 0,
		workspaceRepos: [],
		builtinSources: [],
		piPackages: [],
		hostAgentsCount: 0,
		hostPiAgentCount: 0,
		platformSkills: [],
		repoSkills: [],
		builtinSkills: [],
		packageSkills: [],
		hostAgentsSkills: [],
		hostPiAgentSkills: [],
	};
}

/** Classify managed + Pi-discovered skills into the five source layers; dedupe by path. */
export function buildSkillsSourceCatalog(input: {
	managed: ManagedSkillEntryDto[];
	piNative: PiNativeSkillDto[];
	organizations: Array<{ id: string; name: string }>;
	workspaces: Array<{ id: string; name: string }>;
}): SkillsSourceCatalog {
	const catalog = emptyCatalog();
	const managedPaths = new Set<string>();

	const platformSkills: ManagedSkillEntryDto[] = [];
	const repoSkills: ManagedSkillEntryDto[] = [];
	for (const skill of input.managed) {
		managedPaths.add(normalizeSkillPath(skill.filePath));
		if (
			skill.scope === "workspace" &&
			isWorkspaceRepoSkillPath(skill.filePath) &&
			!isPlatformManagedPath(skill.filePath)
		) {
			repoSkills.push(skill);
		} else if (
			skill.scope === "global" ||
			skill.scope === "org" ||
			skill.scope === "personal" ||
			isPlatformManagedPath(skill.filePath) ||
			(skill.scope === "workspace" && isPlatformManagedPath(skill.filePath))
		) {
			platformSkills.push(skill);
		} else if (skill.scope === "workspace" && isWorkspaceRepoSkillPath(skill.filePath)) {
			repoSkills.push(skill);
		} else if (skill.scope === "workspace") {
			// Fallback: unknown workspace path → treat as platform if under skillsDir pattern else repo attempt
			if (isPlatformManagedPath(skill.filePath)) platformSkills.push(skill);
			else repoSkills.push(skill);
		} else {
			platformSkills.push(skill);
		}
	}
	catalog.platformSkills = platformSkills;
	catalog.repoSkills = repoSkills;

	const wsMap = new Map<string, ManagedScopeGroup>();
	const orgMap = new Map<string, ManagedScopeGroup>();
	for (const ws of input.workspaces) {
		wsMap.set(ws.id, { scopeId: ws.id, label: ws.name, count: 0 });
	}
	for (const org of input.organizations) {
		orgMap.set(org.id, { scopeId: org.id, label: org.name, count: 0 });
	}
	let personalCount = 0;
	let globalCount = 0;
	for (const item of platformSkills) {
		if (item.scope === "workspace") {
			const existing = wsMap.get(item.scopeId);
			if (existing) existing.count += 1;
			else
				wsMap.set(item.scopeId, {
					scopeId: item.scopeId,
					label: stripScopePrefix(item.scopeLabel),
					count: 1,
				});
		} else if (item.scope === "org") {
			const existing = orgMap.get(item.scopeId);
			if (existing) existing.count += 1;
			else orgMap.set(item.scopeId, { scopeId: item.scopeId, label: stripScopePrefix(item.scopeLabel), count: 1 });
		} else if (item.scope === "personal") {
			personalCount += 1;
		} else if (item.scope === "global") {
			globalCount += 1;
		}
	}
	catalog.platformWorkspaces = Array.from(wsMap.values()).sort(
		(a, b) => b.count - a.count || a.label.localeCompare(b.label),
	);
	catalog.platformOrgs = Array.from(orgMap.values()).sort(
		(a, b) => b.count - a.count || a.label.localeCompare(b.label),
	);
	catalog.platformPersonalCount = personalCount;
	catalog.platformGlobalCount = globalCount;

	const repoMap = new Map<string, WorkspaceRepoGroup>();
	for (const skill of repoSkills) {
		const ref = deriveWorkspaceRepoRef(skill.filePath);
		if (!ref) continue;
		const existing = repoMap.get(ref.repoKey);
		if (existing) {
			existing.count += 1;
			continue;
		}
		const wsLabel = input.workspaces.find((w) => w.id === skill.scopeId)?.name ?? stripScopePrefix(skill.scopeLabel);
		repoMap.set(ref.repoKey, {
			repoKey: ref.repoKey,
			repoLabel: ref.repoLabel,
			workspaceId: skill.scopeId,
			workspaceLabel: wsLabel,
			count: 1,
		});
	}
	catalog.workspaceRepos = Array.from(repoMap.values()).sort(
		(a, b) => b.count - a.count || a.repoLabel.localeCompare(b.repoLabel),
	);

	const builtinSkills: PiNativeSkillDto[] = [];
	const packageSkills: PiNativeSkillDto[] = [];
	const hostAgentsSkills: PiNativeSkillDto[] = [];
	const hostPiAgentSkills: PiNativeSkillDto[] = [];
	const packageCounts = new Map<string, PiPackageGroup>();

	for (const item of input.piNative) {
		const path = item.filePath ? normalizeSkillPath(item.filePath) : "";
		if (path && managedPaths.has(path)) continue;

		if (item.source.startsWith("pa-builtin:")) {
			builtinSkills.push(item);
			continue;
		}

		const pkg = derivePiPackageRef(item.filePath);
		if (pkg) {
			packageSkills.push(item);
			const prev = packageCounts.get(pkg.id);
			if (prev) prev.count += 1;
			else packageCounts.set(pkg.id, { id: pkg.id, shortLabel: pkg.shortLabel, count: 1 });
			continue;
		}

		const hostRoot = classifyHostUserRoot(item.filePath);
		if (hostRoot === "agents") {
			hostAgentsSkills.push(item);
			continue;
		}
		if (hostRoot === "pi_agent") {
			hostPiAgentSkills.push(item);
			continue;
		}

		// Unregistered repo-local discovery: count under workspace-repo groups (cards via nativeSkillsForRepo).
		if (item.filePath && isWorkspaceRepoSkillPath(item.filePath)) {
			const ref = deriveWorkspaceRepoRef(item.filePath);
			if (ref) {
				const existing = repoMap.get(ref.repoKey);
				if (existing) existing.count += 1;
				else {
					repoMap.set(ref.repoKey, {
						repoKey: ref.repoKey,
						repoLabel: ref.repoLabel,
						workspaceId: "",
						workspaceLabel: "本机发现",
						count: 1,
					});
				}
			}
		}
	}

	catalog.builtinSkills = builtinSkills;
	catalog.packageSkills = packageSkills;
	catalog.hostAgentsSkills = hostAgentsSkills;
	catalog.hostPiAgentSkills = hostPiAgentSkills;
	catalog.hostAgentsCount = hostAgentsSkills.length;
	catalog.hostPiAgentCount = hostPiAgentSkills.length;
	catalog.workspaceRepos = Array.from(repoMap.values()).sort(
		(a, b) => b.count - a.count || a.repoLabel.localeCompare(b.repoLabel),
	);

	const builtinCounts = new Map<string, number>();
	for (const item of builtinSkills) {
		builtinCounts.set(item.source, (builtinCounts.get(item.source) ?? 0) + 1);
	}
	catalog.builtinSources = Array.from(builtinCounts.entries()).sort((a, b) => b[1] - a[1]);
	catalog.piPackages = Array.from(packageCounts.values()).sort(
		(a, b) => b.count - a.count || a.shortLabel.localeCompare(b.shortLabel),
	);

	return catalog;
}

/** Native skills that belong to a workspace repo leaf (path under that repo), including Pi-only orphans. */
export function nativeSkillsForRepo(
	piNative: PiNativeSkillDto[],
	repoKey: string,
	managedPaths: Set<string>,
): PiNativeSkillDto[] {
	const key = normalizeSkillPath(repoKey);
	return piNative.filter((item) => {
		if (!item.filePath) return false;
		const path = normalizeSkillPath(item.filePath);
		if (managedPaths.has(path)) return false;
		if (item.source.startsWith("pa-builtin:")) return false;
		if (derivePiPackageRef(item.filePath)) return false;
		if (classifyHostUserRoot(item.filePath)) return false;
		const ref = deriveWorkspaceRepoRef(item.filePath);
		return ref?.repoKey === key;
	});
}

export function selectionsEqual(a: SkillsNavSelection, b: SkillsNavSelection): boolean {
	if (a.kind !== b.kind) return false;
	if (a.kind === "platform_scope" && b.kind === "platform_scope") {
		return a.scope === b.scope && a.scopeId === b.scopeId;
	}
	if (a.kind === "workspace_repo" && b.kind === "workspace_repo") return a.repoKey === b.repoKey;
	if (a.kind === "pa_builtin" && b.kind === "pa_builtin") return a.source === b.source;
	if (a.kind === "pi_package" && b.kind === "pi_package") return a.packageId === b.packageId;
	if (a.kind === "host_user" && b.kind === "host_user") return a.root === b.root;
	return false;
}

export function isSelectionInCatalog(selection: SkillsNavSelection, catalog: SkillsSourceCatalog): boolean {
	switch (selection.kind) {
		case "platform_scope":
			if (selection.scope === "personal") return true;
			if (selection.scope === "global") return true;
			if (selection.scope === "workspace") {
				return catalog.platformWorkspaces.some((w) => w.scopeId === selection.scopeId);
			}
			if (selection.scope === "org") {
				return catalog.platformOrgs.some((o) => o.scopeId === selection.scopeId);
			}
			return false;
		case "workspace_repo":
			return catalog.workspaceRepos.some((r) => r.repoKey === selection.repoKey);
		case "pa_builtin":
			return catalog.builtinSources.some(([src]) => src === selection.source);
		case "pi_package":
			return catalog.piPackages.some((p) => p.id === selection.packageId);
		case "host_user":
			return selection.root === "agents" ? catalog.hostAgentsCount > 0 : catalog.hostPiAgentCount > 0;
		default:
			return false;
	}
}

export function selectionItemCount(selection: SkillsNavSelection, catalog: SkillsSourceCatalog): number {
	switch (selection.kind) {
		case "platform_scope":
			if (selection.scope === "personal") return catalog.platformPersonalCount;
			if (selection.scope === "global") return catalog.platformGlobalCount;
			if (selection.scope === "workspace") {
				return catalog.platformWorkspaces.find((w) => w.scopeId === selection.scopeId)?.count ?? 0;
			}
			return catalog.platformOrgs.find((o) => o.scopeId === selection.scopeId)?.count ?? 0;
		case "workspace_repo":
			return catalog.workspaceRepos.find((r) => r.repoKey === selection.repoKey)?.count ?? 0;
		case "pa_builtin":
			return catalog.builtinSources.find(([src]) => src === selection.source)?.[1] ?? 0;
		case "pi_package":
			return catalog.piPackages.find((p) => p.id === selection.packageId)?.count ?? 0;
		case "host_user":
			return selection.root === "agents" ? catalog.hostAgentsCount : catalog.hostPiAgentCount;
		default:
			return 0;
	}
}

/** Prefer first non-empty leaf; fall back to first platform workspace / personal. */
export function pickDefaultSelection(catalog: SkillsSourceCatalog): SkillsNavSelection {
	const repo = catalog.workspaceRepos.find((r) => r.count > 0);
	if (repo) return { kind: "workspace_repo", repoKey: repo.repoKey };
	const pkg = catalog.piPackages[0];
	if (pkg) return { kind: "pi_package", packageId: pkg.id };
	const builtin = catalog.builtinSources[0];
	if (builtin) return { kind: "pa_builtin", source: builtin[0] };
	if (catalog.hostAgentsCount > 0) return { kind: "host_user", root: "agents" };
	if (catalog.hostPiAgentCount > 0) return { kind: "host_user", root: "pi_agent" };
	const ws = catalog.platformWorkspaces[0];
	if (ws) return { kind: "platform_scope", scope: "workspace", scopeId: ws.scopeId };
	const org = catalog.platformOrgs[0];
	if (org) return { kind: "platform_scope", scope: "org", scopeId: org.scopeId };
	if (catalog.platformPersonalCount > 0) return { kind: "platform_scope", scope: "personal" };
	if (catalog.platformGlobalCount > 0) return { kind: "platform_scope", scope: "global" };
	return { kind: "platform_scope", scope: "personal" };
}

export function getActiveHeading(selection: SkillsNavSelection, catalog: SkillsSourceCatalog): SkillsHeading {
	if (selection.kind === "platform_scope") {
		if (selection.scope === "workspace") {
			const target = catalog.platformWorkspaces.find((w) => w.scopeId === selection.scopeId);
			return {
				title: target ? `平台托管 · 工作区 · ${target.label}` : "平台托管 · 工作区",
				subtitle: "仅 `.data/skills/workspaces/<id>/` 下由 PA 沉淀的 Skill",
			};
		}
		if (selection.scope === "org") {
			const target = catalog.platformOrgs.find((o) => o.scopeId === selection.scopeId);
			return {
				title: target ? `平台托管 · 组织 · ${target.label}` : "平台托管 · 组织",
				subtitle: "`.data/skills/orgs/<orgId>/` 组织共享 Skill",
			};
		}
		if (selection.scope === "personal") {
			return {
				title: "平台托管 · 个人",
				subtitle: "`.data/skills/users/<userId>/`（PA 账号个人作用域，不是宿主机 ~/.agents/skills）",
			};
		}
		return {
			title: "平台托管 · 全局",
			subtitle: "`.data/skills/global/` 平台级共享 Skill",
		};
	}
	if (selection.kind === "workspace_repo") {
		const target = catalog.workspaceRepos.find((r) => r.repoKey === selection.repoKey);
		return {
			title: target ? `仓库 · ${target.repoLabel}` : "工作区仓库技能",
			subtitle: target
				? `${target.workspaceLabel} · ${target.repoKey}/.agents/skills 或 .pi/skills`
				: "绑定仓库内的 `.agents/skills` / `.pi/skills`",
		};
	}
	if (selection.kind === "pa_builtin") {
		return {
			title: `PA 随包 · ${formatPiSourceLabel(selection.source)}`,
			subtitle: "启动时经 --skill 挂载的 PA 仓库内技能（只读）",
		};
	}
	if (selection.kind === "pi_package") {
		const pkg = catalog.piPackages.find((p) => p.id === selection.packageId);
		return {
			title: pkg ? `Pi 包 · ${pkg.shortLabel}` : "本机 Pi 包",
			subtitle: pkg ? pkg.id : "pi install / pi list 用户包（只读）",
		};
	}
	if (selection.root === "agents") {
		return {
			title: "宿主机 · ~/.agents/skills",
			subtitle: "启动 PA 的操作系统用户全局 Skills（不是 PA 平台个人作用域）",
		};
	}
	return {
		title: "宿主机 · ~/.pi/agent/skills",
		subtitle: "启动 PA 的操作系统用户 Pi Agent Skills（只读）",
	};
}
