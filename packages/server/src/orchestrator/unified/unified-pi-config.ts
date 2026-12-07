/** Cache-stable Unified system prompts and native Pi CLI spawn config (exact `--tools`, compact `PA_*` env). */

import { type AgentProfileDto, normalizePiTools, projectAgentProfileSummaries } from "@pa/contracts";
import type { BoardModelPoolSettings } from "@pa/contracts/organization";
import { SPEC_ALL_TOOLS, SPEC_READ_TOOLS } from "../../../../../pi-extensions/spec-graph/index.ts";

/** Pi lightweight context & env budgets. */
export const UNIFIED_MAIN_PROMPT_BUDGET_CHARS = 4_000;
export const UNIFIED_SUBAGENT_PROMPT_BUDGET_CHARS = 2_000;
export const UNIFIED_PA_ENV_BUDGET_BYTES = 4_096;

export interface UnifiedPiSpawnConfig {
	args: string[];
	env: Record<string, string>;
	systemPrompt: string;
	mcpServers: string[];
	extraExtensions: string[];
}

function formatStableModelPoolLines(pool: Pick<BoardModelPoolSettings, "models">): string[] {
	if (pool.models.length === 0) {
		return ["模型池：未限制（未指定模型时默认沿用 Main 模型）。"];
	}
	const sorted = pool.models
		.map((entry) => ({
			key: `${entry.provider}/${entry.model}/${entry.thinkingLevel ?? ""}`,
			label: entry.thinkingLevel
				? `${entry.provider}/${entry.model} (${entry.thinkingLevel})`
				: `${entry.provider}/${entry.model}`,
		}))
		.sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));

	const deduped: string[] = [];
	const seen = new Set<string>();
	for (const item of sorted) {
		if (seen.has(item.key)) continue;
		seen.add(item.key);
		deduped.push(item.label);
	}

	const shown = deduped.slice(0, 8);
	const hidden = deduped.length - shown.length;
	const suffix = hidden > 0 ? `；另有 ${hidden} 项` : "";
	return [`模型池（严格白名单）：${shown.join("，")}${suffix}`];
}

/**
 * Builds a cache-stable, byte-deterministic system prompt for Main Agent or a subagent.
 * Fixed inputs always yield identical bytes (Prompt-Cache friendly).
 */
export function buildUnifiedSystemPrompt(input: {
	role: "main" | "subagent";
	profiles?: readonly AgentProfileDto[];
	modelPool?: Pick<BoardModelPoolSettings, "models"> | null;
	subagentProfile?: AgentProfileDto;
	/** Plugin-agent body used when this run has no saved AgentProfile. */
	rolePrompt?: string;
	/** Names and one-line descriptions for the plugin that owns the selected skill. */
	skillLinkedAgents?: readonly { name: string; description: string; occupied?: boolean }[];
}): string {
	if (input.role === "main") {
		const summaries = projectAgentProfileSummaries(input.profiles ?? []);
		const lines = [
			"你是 Personal Agent 的全能通用主 Agent（Main Agent）。",
			"简单任务直接完成并回复用户；需要并行侦察、规划、实现或独立审验时，使用 invoke_subagent 异步派工（需要自定义角色时先调用 define_subagent）。",
			"技能要求 spawn 或派发某个名字时，若该名字不在已保存 Profile 中，仍调用 invoke_subagent：profile 用该名字，任务原文写入 task，本次 Pi 工具写入 tools；同名并行使用不同的 instanceName。解析不到时告诉用户。",
			"对用户沟通唯一归口于主对话。子代理有实质交付时应写入 Space；你被唤醒后优先 read_space：无问题则短收口并采用其文档（勿复述全文）；有问题或需合并多个子代理时，在 main/ 下 save_space_page 写新文档后再短收口。无 Space 时再依据短摘要收口。",
		];
		if (summaries.length > 0) {
			lines.push("", "可用子 Agent Profile（按名称排序）：");
			for (const summary of summaries) {
				const pinSuffix = summary.modelPinLabel ? ` [pin: ${summary.modelPinLabel}]` : "";
				lines.push(`- ${summary.name} (${summary.tools.join(",")}): ${summary.description}${pinSuffix}`);
			}
		}
		if (input.modelPool) {
			lines.push("", ...formatStableModelPoolLines(input.modelPool));
		}
		const linked = [...(input.skillLinkedAgents ?? [])].sort((a, b) => a.name.localeCompare(b.name));
		if (linked.length > 0) {
			lines.push(
				"",
				"本轮技能所在插件的可派发角色（不是已保存 Profile。直接 invoke_subagent，profile 用该名字，任务原文写入 task，本次 Pi 工具写入 tools；不要 define_subagent。正文在派发时读取）：",
			);
			for (const agent of linked) {
				const desc = agent.description ? `：${agent.description}` : "";
				const occupied = agent.occupied ? "（已被已保存 Profile 占用，以 Profile 为准，不要覆盖）" : "";
				lines.push(`- ${agent.name}${desc}${occupied}`);
			}
		}
		return lines.join("\n");
	}

	const profile = input.subagentProfile;
	const basePrompt = profile?.systemPrompt?.trim() || input.rolePrompt?.trim() || "你是受控协作子 Agent。";
	return [
		basePrompt,
		"Collaboration: focus on your assigned task and any user steering. For substantive deliverables (reports, plans, reviews, handoffs), save a complete page with save_space_page in your own Space ownerDir and declare it via report_artifacts; keep the chat reply as short status, not the full body. Quick one-line checks may stay chat-only. Results notify Main automatically. Reply in the language appropriate to the user and task.",
	].join("\n\n");
}

/**
 * Builds native Pi CLI spawn config for `unified/` runs.
 * Enforces exact `--tools` allowlist (never `--tools *`) and compact `PA_*` env (< 4 KiB).
 */
export function buildUnifiedPiSpawnConfig(input: {
	role: "main" | "subagent";
	tools: readonly string[];
	sessionFile: string;
	inheritLocalPiResources?: boolean;
	approveProjectResources?: boolean;
	extraToolExtensions?: Array<{ path: string; tools: readonly string[] }>;
	unifiedBoardExtensionPath?: string;
	spaceExtensionPath?: string;
	canSaveSpace?: boolean;
	specGraphExtensionPath?: string;
	specGraphSkillDir?: string;
	canWriteSpecs?: boolean;
	workflowExtensionPath?: string;
	askUserQuestionExtensionPath?: string;
	bridgeUrl?: string;
	bridgeToken?: string;
	projectId?: string | null;
	instanceName: string;
	profiles?: readonly AgentProfileDto[];
	subagentProfile?: AgentProfileDto;
	rolePrompt?: string;
	skillDirs?: readonly string[];
}): UnifiedPiSpawnConfig {
	const spaceTools = input.spaceExtensionPath
		? input.canSaveSpace === false
			? ["read_space"]
			: ["read_space", "save_space_page"]
		: [];
	const specTools = input.specGraphExtensionPath
		? input.role === "main" && input.canWriteSpecs !== false
			? [...SPEC_ALL_TOOLS]
			: [...SPEC_READ_TOOLS]
		: [];
	const hasBash = input.tools.includes("bash");
	const normalizedTools = normalizePiTools([
		...input.tools,
		...(input.extraToolExtensions ?? []).flatMap((item) => item.tools),
		...(input.unifiedBoardExtensionPath
			? input.role === "main"
				? ["define_subagent", "invoke_subagent"]
				: ["report_artifacts"]
			: []),
		...(input.unifiedBoardExtensionPath && hasBash ? ["background_command"] : []),
		...(input.role === "main" && input.askUserQuestionExtensionPath ? ["ask_user_question"] : []),
		...spaceTools,
		...specTools,
	]);
	const args: string[] = ["--mode", "rpc", "--no-extensions", "--session", input.sessionFile];
	if (!input.inheritLocalPiResources) args.push("--no-skills", "--no-prompt-templates", "--no-context-files");
	args.push(input.approveProjectResources ? "--approve" : "--no-approve");

	if (normalizedTools.length > 0) {
		args.push("--tools", normalizedTools.join(","));
	} else {
		args.push("--no-tools");
	}

	const extraExtensions: string[] = [];
	for (const entry of input.extraToolExtensions ?? []) {
		args.push("--extension", entry.path);
		extraExtensions.push(entry.path);
	}
	if (input.unifiedBoardExtensionPath) {
		args.push("--extension", input.unifiedBoardExtensionPath);
		extraExtensions.push(input.unifiedBoardExtensionPath);
	}
	if (input.spaceExtensionPath) {
		args.push("--extension", input.spaceExtensionPath);
		extraExtensions.push(input.spaceExtensionPath);
	}
	if (input.specGraphExtensionPath) {
		args.push("--extension", input.specGraphExtensionPath);
		extraExtensions.push(input.specGraphExtensionPath);
	}
	if (input.role === "main" && input.workflowExtensionPath) {
		args.push("--extension", input.workflowExtensionPath);
		extraExtensions.push(input.workflowExtensionPath);
	}
	if (input.role === "main" && input.askUserQuestionExtensionPath) {
		args.push("--extension", input.askUserQuestionExtensionPath);
		extraExtensions.push(input.askUserQuestionExtensionPath);
	}

	const allSkillDirs = [...(input.skillDirs ?? []), ...(input.specGraphSkillDir ? [input.specGraphSkillDir] : [])];
	for (const skillDir of allSkillDirs) {
		if (skillDir.trim()) {
			args.push("--skill", skillDir.trim());
		}
	}

	const env: Record<string, string> = {
		PA_UNIFIED_ROLE: input.role,
		PA_UNIFIED_INSTANCE: input.instanceName,
	};
	if (input.projectId) env.PA_UNIFIED_PROJECT_ID = input.projectId;
	if (input.bridgeUrl) env.PA_TEAM_BRIDGE_URL = input.bridgeUrl;
	if (input.bridgeToken) env.PA_TEAM_BRIDGE_TOKEN = input.bridgeToken;
	if (input.unifiedBoardExtensionPath && hasBash) {
		env.PA_UNIFIED_HAS_BASH = "1";
	}
	if (input.spaceExtensionPath && input.canSaveSpace === false) {
		env.PA_CAN_SAVE_SPACE = "false";
	}
	if (input.specGraphExtensionPath && (input.role !== "main" || input.canWriteSpecs === false)) {
		env.PA_CAN_WRITE_SPECS = "false";
	}

	const systemPrompt = buildUnifiedSystemPrompt({
		role: input.role,
		profiles: input.profiles,
		subagentProfile: input.subagentProfile,
		rolePrompt: input.rolePrompt,
	});

	return {
		args,
		env,
		systemPrompt,
		mcpServers: [],
		extraExtensions,
	};
}

/** Measures total UTF-8 byte size of `PA_*` environment variables. */
export function measurePaEnvBytes(env: Record<string, string>): number {
	let total = 0;
	for (const [key, value] of Object.entries(env)) {
		if (key.startsWith("PA_")) {
			total += Buffer.byteLength(`${key}=${value}\n`, "utf8");
		}
	}
	return total;
}
