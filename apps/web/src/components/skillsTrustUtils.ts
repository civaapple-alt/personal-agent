import type {
	ManagedSkillEntryDto,
	ManagedSkillScriptDetailDto,
	PiNativeSkillDto,
	SkillTrustLevel,
	SkillTrustScope,
} from "@pa/contracts/skill-trust";
import type { BadgeTone } from "../primitives/index.ts";

/** Left-nav selection for the Settings → Skills & Trust panel. */
export type SkillsNavSelection =
	| { kind: "managed_all" }
	| { kind: "managed_scope"; scope: SkillTrustScope; scopeId?: string }
	| { kind: "builtin_all" }
	| { kind: "builtin_source"; source: string }
	| { kind: "pi_all" }
	| { kind: "pi_source"; source: string };

export const TRUST_BADGE_TONES: Record<SkillTrustLevel, BadgeTone> = {
	confirm: "warn",
	autonomous: "success",
	disabled: "danger",
};

export function formatPiSourceLabel(source: string): string {
	if (source === "pa-builtin:role-skills") return "岗位方法 (role-skills)";
	if (source === "pa-builtin:workflow") return "协作工作流";
	if (source === "pa-builtin:self-inspect") return "宿主自检";
	if (source === "local" || source === "auto") return "本机用户";
	if (source.startsWith("git:")) return source.slice("git:".length);
	if (source.startsWith("npm:")) return source.slice("npm:".length);
	return source;
}

export function stripScopePrefix(label: string): string {
	return label.replace(/^(工作区|仓库|组织)\s*·\s*/, "");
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

export function skillKey(skill: Pick<ManagedSkillEntryDto, "scope" | "scopeId" | "name">): string {
	return `${skill.scope}:${skill.scopeId}:${skill.name}`;
}

export interface ManagedScopeGroup {
	scopeId: string;
	label: string;
	count: number;
}

export interface GroupedManagedSkills {
	workspaces: ManagedScopeGroup[];
	orgs: ManagedScopeGroup[];
	personalCount: number;
	globalCount: number;
}

export interface SkillsHeading {
	title: string;
	subtitle: string;
}

/** Heading copy for the active nav selection; a pure function of selection + managed grouping. */
export function getActiveHeading(selection: SkillsNavSelection, groupedManaged: GroupedManagedSkills): SkillsHeading {
	if (selection.kind === "managed_all") {
		return {
			title: "全部 PA 托管技能",
			subtitle: "通过 propose_skill 沉淀在工作区、组织、个人或全局作用域的标准 Skill 与脚本信任策略",
		};
	}
	if (selection.kind === "managed_scope") {
		if (selection.scope === "workspace") {
			const target = groupedManaged.workspaces.find((w) => w.scopeId === selection.scopeId);
			return {
				title: target ? `工作区 · ${target.label}` : "工作区技能",
				subtitle:
					"来自 PA 工作区专属目录（.data/skills/workspaces/<id>/）以及工作区主目录/关联目录的 .agents/skills、.pi/skills，脚本默认步骤 3 执行前确认",
			};
		}
		if (selection.scope === "org") {
			const target = groupedManaged.orgs.find((o) => o.scopeId === selection.scopeId);
			return {
				title: target ? `组织 · ${target.label}` : "组织共享技能",
				subtitle: "组织内共享的受管 Skill，仅组织管理员可调整脚本信任策略",
			};
		}
		if (selection.scope === "personal") {
			return {
				title: "个人技能",
				subtitle: "仅当前账号可见与使用的私有 Skill",
			};
		}
		return {
			title: "平台全局技能",
			subtitle: "平台级共享 Skill，由超级管理员维护信任策略",
		};
	}
	if (selection.kind === "builtin_all") {
		return {
			title: "PA 内置技能（只读）",
			subtitle: "随 PA 启动自动挂载到 Pi 的岗位方法（pi-extensions/role-skills）、协作工作流与宿主自检技能",
		};
	}
	if (selection.kind === "builtin_source") {
		return {
			title: `PA 内置 · ${formatPiSourceLabel(selection.source)}`,
			subtitle: "由 Pi RPC get_commands 直接回报的 PA 内置技能，随角色按需读取",
		};
	}
	if (selection.kind === "pi_source") {
		return {
			title: `Pi 原生发现 · ${formatPiSourceLabel(selection.source)}`,
			subtitle: "由本机 Pi RPC get_commands 直接回报，PA 不重复扫描，仅只读展示",
		};
	}
	return {
		title: "全部 Pi 原生发现技能（只读）",
		subtitle: "由本机 Pi RPC get_commands 直接回报（含 ~/.agents/skills、~/.pi/agent/skills 及已启用 Pi 包）",
	};
}
