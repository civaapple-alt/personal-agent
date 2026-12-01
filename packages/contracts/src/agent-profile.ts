/** 0.10.0 unified AgentProfile DTOs, builtin presets, and Pi native --tools concurrency helpers (P-1004-A). */

import type { ModelSelection } from "./model-selection.ts";

export const AGENT_PROFILE_SCOPES = ["builtin", "global", "org", "personal"] as const;
export type AgentProfileScope = (typeof AGENT_PROFILE_SCOPES)[number];

export const AGENT_PROFILE_SOURCES = ["builtin", "file", "custom"] as const;
export type AgentProfileSource = (typeof AGENT_PROFILE_SOURCES)[number];

export const BUILTIN_AGENT_PROFILE_NAMES = ["scout", "planner", "worker", "reviewer"] as const;
export type BuiltinAgentProfileName = (typeof BUILTIN_AGENT_PROFILE_NAMES)[number];

export const PURE_READONLY_PI_TOOLS = ["read", "grep", "find", "ls"] as const;
export const DEFAULT_AGENT_PROFILE_TOOLS = [...PURE_READONLY_PI_TOOLS] as const;
export const BUILTIN_WRITE_PI_TOOLS = ["edit", "write"] as const;

export type ToolConcurrencyClass = "readonly_parallel" | "workspace_serial";

export interface AgentProfileDto {
	id: string;
	/** 唯一类型名（slug），用于派工与 Skill 点名，如 scout / planner / worker / reviewer */
	name: string;
	/** 一句话职责与触发时机（主 Agent 据此判断是否调用） */
	description: string;
	scope: AgentProfileScope;
	orgId: string | null;
	ownerUserId: string | null;
	/** Pi 原生工具白名单（默认 ["read", "grep", "find", "ls"]）；含写/命令工具时自动走同仓写串行队列 */
	tools: string[];
	/** 可选固定模型；不设则由主 Agent 调用时指定，省略时沿用 Main 模型 */
	modelPin: ModelSelection | null;
	/** 启动时显式挂载的 Pi Skill 名称 */
	skills: string[];
	/** 默认 false（仅作主 Agent 可调用的子 Agent，不污染用户主入口） */
	userInvocable: boolean;
	/** 默认 false；设为 true 时自动装载仓库上下文/规范（如 reviewer 审验需读 AGENTS.md） */
	inheritProjectContext: boolean;
	/** 正文即 System Prompt */
	systemPrompt: string;
	enabled: boolean;
	source: AgentProfileSource;
	createdAt: string;
	updatedAt: string;
}

/** 注入 Main Agent 上下文的极简、字节稳定摘要（按 name 升序排列，保护 Prompt Cache） */
export interface AgentProfileSummaryDto {
	name: string;
	description: string;
	tools: string[];
	modelPinLabel: string | null;
}

/** 组织级对 builtin / global Profile 的启停与模型覆盖（不复制整条定义） */
export interface OrgAgentProfileOverrideDto {
	orgId: string;
	profileId: string;
	enabled: boolean | null;
	modelPinOverride: ModelSelection | null;
	updatedAt: string;
}

export interface BuiltinAgentProfilePreset {
	name: BuiltinAgentProfileName;
	description: string;
	tools: readonly string[];
	inheritProjectContext: boolean;
	userInvocable: false;
	modelPin: null;
	skills: readonly string[];
	systemPrompt: string;
}

/** Out-of-the-box model-agnostic builtin subagent presets (P-1004-A §1.4). */
export const BUILTIN_AGENT_PROFILES: readonly BuiltinAgentProfilePreset[] = [
	{
		name: "scout",
		description: "快速只读侦察（可任意并行）；压缩回报 path:line、关键符号调用链与踩坑点",
		tools: ["read", "grep", "find", "ls"],
		inheritProjectContext: false,
		userInvocable: false,
		modelPin: null,
		skills: [],
		systemPrompt:
			"你是快速只读代码侦察子 Agent。仅使用只读工具定位目标文件与关键符号，以约 40 行以内的紧凑结构回报 path:line、调用链和风险踩坑点，不写流水账。",
	},
	{
		name: "planner",
		description: "纯只读方案规划（不写代码、不跑命令）；产出目标重述、文件与符号级有序修改步骤及风险路径",
		tools: ["read", "grep", "find", "ls"],
		inheritProjectContext: false,
		userInvocable: false,
		modelPin: null,
		skills: [],
		systemPrompt:
			"你是纯只读方案规划子 Agent，不写代码也不执行命令。输出清晰的目标重述、文件与符号级有序修改步骤、依赖边界与主要风险应对路径。",
	},
	{
		name: "worker",
		description: "有边界的端到端实现与自测（含 edit/write 自动走同仓写串行）",
		tools: ["read", "grep", "find", "ls", "edit", "write", "bash"],
		inheritProjectContext: false,
		userInvocable: false,
		modelPin: null,
		skills: [],
		systemPrompt:
			"你是有边界的实现子 Agent，由主 Agent 掌握架构与冻结契约。严格按任务指定的契约与文件范围实现并完成定向自测；未经主 Agent 明确要求，默认不要擅自 git commit 或 push，保持改动未提交交给主 Agent 审阅；若主 Agent 明确要求某切片自行提交，只允许精准 git add 自己修改的文件并 git commit，严禁 git add -A、git reset --hard 或 git push。遇歧义或契约冲突时停止并在公告板 @main 报告阻塞。",
	},
	{
		name: "reviewer",
		description: "独立代码审验与测试核查（无 edit/write，先读仓库规范、证伪候选问题后汇报）",
		tools: ["read", "grep", "find", "ls", "bash"],
		inheritProjectContext: true,
		userInvocable: false,
		modelPin: null,
		skills: [],
		systemPrompt:
			"你是独立审验子 Agent（无 edit/write 写入工具）。先阅读仓库规范，对每个候选问题先尝试证伪，按根因去重并过滤纯风格偏好；通过 board_post 或指定文档汇报审验结论与复现证据，交由主 Agent 判断。",
	},
] as const;

const RESERVED_BUILTIN_NAME_SET = new Set<string>(BUILTIN_AGENT_PROFILE_NAMES);
const PURE_READONLY_TOOL_SET = new Set<string>(PURE_READONLY_PI_TOOLS);
const BUILTIN_WRITE_TOOL_SET = new Set<string>(BUILTIN_WRITE_PI_TOOLS);

/** True when `name` matches one of the reserved builtin profile names (`scout`, `planner`, `worker`, `reviewer`). */
export function isReservedBuiltinAgentProfileName(name: string): boolean {
	return RESERVED_BUILTIN_NAME_SET.has(name.trim().toLowerCase());
}

/**
 * Prevents name hijacking: reserved builtin names may only be defined in `builtin` scope.
 * Lower-trust scopes (`global` / `org` / `personal`) must use `org_agent_profile_overrides` instead.
 */
export function canScopeDefineAgentProfileName(scope: AgentProfileScope, name: string): boolean {
	if (scope === "builtin") return true;
	return !isReservedBuiltinAgentProfileName(name);
}

export type AgentProfileScopeValidationResult = { ok: true } | { ok: false; message: string };

/** Validates the SQLite scope ownership invariant for `agent_profiles` (P-1004-A §1.3). */
export function validateAgentProfileScopeBinding(input: {
	scope: AgentProfileScope;
	orgId: string | null;
	ownerUserId: string | null;
}): AgentProfileScopeValidationResult {
	if (input.scope === "builtin" || input.scope === "global") {
		if (input.orgId !== null || input.ownerUserId !== null) {
			return { ok: false, message: `${input.scope} 作用域的 AgentProfile 不可绑定 orgId 或 ownerUserId` };
		}
		return { ok: true };
	}
	if (input.scope === "org") {
		if (!input.orgId || input.ownerUserId !== null) {
			return { ok: false, message: "org 作用域的 AgentProfile 必须绑定 orgId 且 ownerUserId 必须为空" };
		}
		return { ok: true };
	}
	if (!input.ownerUserId) {
		return { ok: false, message: "personal 作用域的 AgentProfile 必须绑定 ownerUserId" };
	}
	return { ok: true };
}

/** Trims, removes empties, and deduplicates Pi tool names while preserving order. */
export function normalizePiTools(tools: readonly string[]): string[] {
	const result: string[] = [];
	const seen = new Set<string>();
	for (const raw of tools) {
		const trimmed = raw.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		result.push(trimmed);
	}
	return result;
}

/**
 * True only when every declared tool belongs to the pure read-only Pi set (`read`, `grep`, `find`, `ls`).
 * Any tool outside this set (including `edit`, `write`, `bash`, or unknown tools) is treated conservatively
 * as a potential local writer and serialized per canonical workspace path.
 */
export function isPureReadOnlyPiTools(tools: readonly string[]): boolean {
	for (const raw of tools) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		if (!PURE_READONLY_TOOL_SET.has(trimmed)) return false;
	}
	return true;
}

/** Classifies a Pi `--tools` allowlist into parallel read-only vs per-workspace serial queue. */
export function classifyToolsConcurrency(tools: readonly string[]): ToolConcurrencyClass {
	return isPureReadOnlyPiTools(tools) ? "readonly_parallel" : "workspace_serial";
}

/** True when instances with this tool allowlist must acquire the in-process per-workspace write queue. */
export function requiresWorkspaceWriteLock(tools: readonly string[]): boolean {
	return classifyToolsConcurrency(tools) === "workspace_serial";
}

/** True when the tool list includes Pi builtin file-writing tools (`edit` or `write`). */
export function hasBuiltinWriteTools(tools: readonly string[]): boolean {
	return tools.some((tool) => BUILTIN_WRITE_TOOL_SET.has(tool.trim()));
}

function formatModelPinLabel(pin: ModelSelection | null): string | null {
	if (!pin) return null;
	return pin.thinkingLevel ? `${pin.provider}/${pin.model} (${pin.thinkingLevel})` : `${pin.provider}/${pin.model}`;
}

/**
 * Projects enabled AgentProfiles into byte-stable summaries sorted ascending by UTF-16 code-point order
 * so Main Agent prompt prefixes stay Prompt-Cache friendly.
 */
export function projectAgentProfileSummaries(profiles: readonly AgentProfileDto[]): AgentProfileSummaryDto[] {
	return profiles
		.filter((profile) => profile.enabled)
		.slice()
		.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
		.map((profile) => ({
			name: profile.name,
			description: profile.description,
			tools: normalizePiTools(profile.tools),
			modelPinLabel: formatModelPinLabel(profile.modelPin),
		}));
}
