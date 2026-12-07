import type { PiUserPackageDto, RuntimeExtensionDto } from "@pa/contracts/runtime";
import type { ManagedSkillEntryDto, PiNativeSkillDto } from "@pa/contracts/skill-trust";
import type { PiNativeCommandDto } from "../api/unified.ts";
import {
	classifyHostUserRoot,
	derivePiPackageRef,
	deriveWorkspaceRepoRef,
	describeCommandOrigin,
	normalizeSkillPath,
} from "../components/skillsTrustUtils.ts";

export interface CatalogRow {
	id: string;
	name: string;
	description: string;
	group: string;
}

export interface CatalogGroup {
	title: string;
	items: CatalogRow[];
}

export const CATALOG_PREVIEW_LIMIT = 5;

export function filterCatalogRows(rows: CatalogRow[], query: string): CatalogRow[] {
	const q = query.trim().toLowerCase();
	if (!q) return rows;
	return rows.filter(
		(row) =>
			row.name.toLowerCase().includes(q) ||
			row.description.toLowerCase().includes(q) ||
			row.group.toLowerCase().includes(q) ||
			row.id.toLowerCase().includes(q),
	);
}

export function groupCatalogRows(rows: CatalogRow[]): CatalogGroup[] {
	const map = new Map<string, CatalogRow[]>();
	for (const row of rows) {
		const list = map.get(row.group);
		if (list) list.push(row);
		else map.set(row.group, [row]);
	}
	return [...map.entries()]
		.map(([title, items]) => ({ title, items }))
		.sort(
			(a, b) =>
				groupRank(a.title) - groupRank(b.title) ||
				b.items.length - a.items.length ||
				a.title.localeCompare(b.title, "zh"),
		);
}

export function previewCatalogItems<T>(
	items: T[],
	expanded: boolean,
	limit = CATALOG_PREVIEW_LIMIT,
): { visible: T[]; hidden: number } {
	if (expanded || items.length <= limit) return { visible: items, hidden: 0 };
	return { visible: items.slice(0, limit), hidden: items.length - limit };
}

/**
 * Prefer `pi list` User packages. A missing field falls back to runtime `pi_package` rows;
 * an empty array does not, so an uninstalled pi-web-access placeholder is not shown as installed.
 */
export function pluginCatalogRows(input: {
	piUserPackages?: PiUserPackageDto[] | null;
	extensions?: RuntimeExtensionDto[];
}): CatalogRow[] {
	const source = Array.isArray(input.piUserPackages)
		? input.piUserPackages
		: (input.extensions ?? [])
				.filter((ext) => ext.sourceKind === "pi_package")
				.map((ext) => ({ id: ext.id, name: ext.name, description: ext.description }));
	return source.map((pkg) => ({
		id: pkg.id,
		name: pkg.name,
		description: pkg.description || pkg.id,
		group: "用户",
	}));
}

export function skillCatalogRows(input: {
	managed: ManagedSkillEntryDto[];
	piNative: PiNativeSkillDto[];
}): CatalogRow[] {
	const seen = new Set<string>();
	const rows: CatalogRow[] = [];
	const push = (row: CatalogRow, pathKey: string | null) => {
		const key = pathKey || row.id;
		if (seen.has(key)) return;
		seen.add(key);
		rows.push(row);
	};
	for (const skill of input.managed) {
		push(
			{
				id: skill.filePath || `${skill.scope}:${skill.name}`,
				name: skill.name,
				description: skill.description,
				group: skillGroup({ filePath: skill.filePath, source: "", scope: skill.scope }),
			},
			skill.filePath ? normalizeSkillPath(skill.filePath) : null,
		);
	}
	for (const skill of input.piNative) {
		push(
			{
				id: `${skill.source}:${skill.name}`,
				name: skill.name,
				description: skill.description,
				group: skillGroup(skill),
			},
			skill.filePath ? normalizeSkillPath(skill.filePath) : null,
		);
	}
	return rows;
}

export function agentCatalogRows(
	agents: Array<{ id: string; name: string; description: string; scope: string; catalogGroup?: string }>,
): CatalogRow[] {
	return agents.map((agent) => ({
		id: agent.id,
		name: agent.name,
		description: agent.description,
		group: agent.catalogGroup || (agent.scope === "builtin" ? "内置" : "用户"),
	}));
}

export function commandCatalogRows(commands: PiNativeCommandDto[]): CatalogRow[] {
	return commands.map((cmd) => ({
		id: `${cmd.source}:${cmd.name}`,
		name: cmd.name.startsWith("/") ? cmd.name : `/${cmd.name}`,
		description: cmd.description,
		group: commandGroup(cmd),
	}));
}

function groupRank(title: string): number {
	if (title === "用户") return 0;
	if (title === "内置") return 2;
	if (title === "PA 随包") return 3;
	return 1;
}

function skillGroup(input: { filePath: string | null; source: string; scope: string }): string {
	if (input.source.startsWith("pa-builtin:")) {
		return input.source.slice("pa-builtin:".length).trim() || "PA 随包";
	}
	const pkg = derivePiPackageRef(input.filePath);
	if (pkg) return pkg.shortLabel;
	if (classifyHostUserRoot(input.filePath)) return "用户";
	const repo = input.filePath ? deriveWorkspaceRepoRef(input.filePath) : null;
	if (repo) return repo.repoLabel;
	if (input.scope === "personal" || input.scope === "global" || input.scope === "user") return "用户";
	if (input.scope === "org") return "组织";
	if (input.scope === "project") return "项目";
	return "其他";
}

function commandGroup(cmd: { filePath: string | null; origin?: string; scope?: string }): string {
	const pkg = derivePiPackageRef(cmd.filePath);
	if (pkg) return pkg.shortLabel;
	if (classifyHostUserRoot(cmd.filePath)) return "用户";
	const repo = cmd.filePath ? deriveWorkspaceRepoRef(cmd.filePath) : null;
	if (repo) return repo.repoLabel;
	const origin = describeCommandOrigin(cmd);
	if (origin.label === "本机用户") return "用户";
	return origin.label;
}
