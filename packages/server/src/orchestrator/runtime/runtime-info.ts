import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";
import {
	builtinExtensionPaths,
	resolveBuiltinExtensionPath,
	resolveRepoAssetPath,
} from "../../extensions/builtin-paths.ts";
import {
	listManagedEnvStatus,
	type ManagedEnvStatus,
	readWebAccessEnvFromDotEnv,
	resolveEnvFilePath,
} from "../../extensions/env-credentials.ts";
import { findInstalledPiWebAccess } from "../../extensions/web-access/package.ts";
import {
	PI_WEB_SEARCH_TOOLS,
	type ResolvedWebSearchProvider,
	resolveEffectiveWebSearchProvider,
	type WebSearchProviderPreference,
} from "../../extensions/web-access/runtime.ts";
import { listPiPackages, parsePiUserPackages, piPackageShortName } from "../../rpc/pi-packages.ts";

const ASK_USER_QUESTION_TOOL = "ask_user_question";

const execFileAsync = promisify(execFile);

export interface OrchestratorRuntimeConfig {
	defaultCwd: string;
	sessionDir: string | null;
	noSession: boolean;
	extensions: string[];
	webSearchProvider?: WebSearchProviderPreference;
	systemOneEnabled?: boolean;
}

export type LocalPiResourcesPolicy = "auto" | "always" | "off";

/** Parse `PA_LOCAL_PI_RESOURCES` or programmatic option into tri-state policy (`auto` | `always` | `off`). */
export function normalizeLocalPiResourcesPolicy(
	raw: boolean | LocalPiResourcesPolicy | string | undefined,
): LocalPiResourcesPolicy {
	if (raw === false) return "off";
	if (raw === true || raw === undefined) return "auto";
	const normalized = raw.trim().toLowerCase();
	if (normalized === "1" || normalized === "true" || normalized === "always" || normalized === "on") {
		return "always";
	}
	if (normalized === "0" || normalized === "false" || normalized === "off" || normalized === "never") {
		return "off";
	}
	return "auto";
}

export interface ServerRuntimeConfig {
	host?: string;
	port?: number;
	dbPath?: string;
	builtinRolesDir?: string;
	rolesDir?: string;
	uploadsDir?: string;
	webDistDir?: string;
	requireAuth?: boolean;
	inheritLocalPiResources?: boolean;
	localPiResourcesPolicy?: LocalPiResourcesPolicy;
}

export interface PiCliProbeResult {
	available: boolean;
	executable: string;
	version: string | null;
	error: string | null;
}

export type RuntimeExtensionSourceKind =
	| "builtin"
	| "builtin_conditional"
	| "pi_builtin"
	| "operator_env"
	| "pi_package";
export type RuntimeExtensionStatus = "active" | "conditional" | "inactive" | "error";
export type RuntimeExtensionFileStatus = "present" | "missing" | "builtin" | "unknown";

export interface RuntimeExtensionItem {
	id: string;
	name: string;
	sourceKind: RuntimeExtensionSourceKind;
	status: RuntimeExtensionStatus;
	entryPath: string | null;
	fileStatus: RuntimeExtensionFileStatus;
	scopeSummary: string;
	description: string;
	registeredTools: string[];
	hooks: string[];
	declaredByRoles: string[];
	mcpServers: string[];
	error?: string | null;
}

export interface RuntimeIsolationMode {
	id: "personal" | "team" | "worker" | "decision" | "architect-aux";
	label: string;
	usage: string;
	sessionStrategy: string;
	extensionsPolicy: string;
	toolsPolicy: string;
}

export interface RuntimeConfigItem {
	key: string;
	label: string;
	value: string;
	defaultValue?: string;
	overridden?: boolean;
}

export interface RuntimeConfigSection {
	id: "env" | "paths" | "rpc" | "orchestrator";
	title: string;
	items: RuntimeConfigItem[];
}

export interface RuntimeBaseInfo {
	name: string;
	executable: string;
	transport: string;
	available: boolean;
	version: string | null;
	probeError: string | null;
	nodeVersion: string;
	platform: string;
	pathsRedacted: boolean;
	sessionMode: "persisted" | "no_session";
	sessionDir: string | null;
	defaultCwd: string | null;
	webAccess: {
		installedVersion: string | null;
		roles: Array<{ id: string; name: string; enabled: boolean }>;
		provider: WebSearchProviderPreference;
		effectiveProvider: ResolvedWebSearchProvider | null;
	};
	systemOne?: {
		enabled: boolean;
	};
	isolationModes: RuntimeIsolationMode[];
	envFlags: {
		turnTimeoutMs: number;
		promptTimeoutMs: number;
		idleTimeoutMs: number;
		customExtensionsEnvConfigured: boolean;
	};
}

export interface PiUserPackageInfo {
	id: string;
	name: string;
	description: string;
	path: string | null;
}

export interface RuntimeOverviewPayload {
	base: RuntimeBaseInfo;
	extensions: RuntimeExtensionItem[];
	piUserPackages: PiUserPackageInfo[];
	configSections: RuntimeConfigSection[];
	envCredentials?: ManagedEnvStatus[];
	summary: {
		activeCount: number;
		conditionalCount: number;
		operatorCount: number;
		inactiveCount: number;
		errorCount: number;
	};
	checkedAt: string;
}

function parseNonNegativeTimeoutMs(raw: string | undefined, fallback: number): number {
	if (raw === undefined || raw.trim() === "") return fallback;
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function formatMs(ms: number, zeroText: string): string {
	if (ms === 0) return zeroText;
	if (ms >= 60_000 && ms % 60_000 === 0) return `${ms / 60_000} 分钟 (${ms} ms)`;
	if (ms >= 1000 && ms % 1000 === 0) return `${ms / 1000} 秒 (${ms} ms)`;
	return `${ms} ms`;
}

function formatDisplayPath(raw: string | null | undefined, isOwner: boolean, fallbackLabel: string): string {
	if (!raw) return fallbackLabel;
	if (raw === ":memory:") return ":memory:";
	return isOwner ? raw : basename(raw) || fallbackLabel;
}

async function checkFileOrDir(targetPath: string): Promise<"present" | "missing"> {
	try {
		const info = await stat(targetPath);
		return info.isFile() || info.isDirectory() ? "present" : "missing";
	} catch {
		return "missing";
	}
}

/** Probe local Pi CLI availability and version without starting an interactive session or calling any model. */
export async function probePiCli(executable = "pi"): Promise<PiCliProbeResult> {
	const tryProbe = async (bin: string) =>
		execFileAsync(bin, ["--version"], {
			timeout: 2500,
			windowsHide: true,
			encoding: "utf8",
		});

	try {
		let stdout = "";
		let resolvedBin = executable;
		try {
			const res = await tryProbe(executable);
			stdout = res.stdout;
		} catch (firstErr: unknown) {
			const code =
				firstErr && typeof firstErr === "object" && "code" in firstErr
					? String((firstErr as { code?: unknown }).code)
					: "";
			if (process.platform === "win32" && executable === "pi" && code === "ENOENT") {
				resolvedBin = "pi.cmd";
				const res = await tryProbe(resolvedBin);
				stdout = res.stdout;
			} else {
				throw firstErr;
			}
		}
		const versionLine =
			stdout
				.split(/\r?\n/)
				.map((line) => line.trim())
				.find(Boolean)
				?.slice(0, 120) ?? "";
		if (!versionLine) {
			return {
				available: false,
				executable: resolvedBin,
				version: null,
				error: "Pi CLI 未返回版本号输出",
			};
		}
		return {
			available: true,
			executable: resolvedBin,
			version: versionLine,
			error: null,
		};
	} catch (error: unknown) {
		const code =
			error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
		const message = error instanceof Error ? error.message : String(error);
		return {
			available: false,
			executable,
			version: null,
			error: code === "ENOENT" ? `未在 PATH 中找到 ${executable} 命令` : message,
		};
	}
}

function buildEditionIsolationModes(input: {
	isTeamEdition: boolean;
	localPiResourcesPolicy: LocalPiResourcesPolicy;
	noSession: boolean;
}): RuntimeIsolationMode[] {
	const sessionLine = input.noSession
		? "当前未启用持久会话"
		: "Project 下是 Main + 子代理协作；每个对话保留自己的上下文，可中断后续接";
	const toolsLine =
		"Main 负责主对话；子代理来自内置或自动发现的 Agent Profile（如 agents/*.md），工具按 Profile 边界裁剪；后台命令不会锁住整个仓库写入";
	const personalResources =
		input.localPiResourcesPolicy === "off"
			? "已关闭本机个人 Skills 自动发现（运行配置 · Pi 用户资源策略 = off）"
			: "默认可发现本机已安装的 Skills；需要时也可在运行配置关闭";
	const teamResources =
		input.localPiResourcesPolicy === "always"
			? "已允许继承本机个人 Skills（运行配置 · Pi 用户资源策略 = always）"
			: "默认不自动带入宿主机个人 Skills，只用 PA 与已信任工作区提供的能力";
	return [
		{
			id: "personal",
			label: "个人版",
			usage: input.isTeamEdition ? "对照" : "当前实例",
			sessionStrategy: sessionLine,
			extensionsPolicy: personalResources,
			toolsPolicy: toolsLine,
		},
		{
			id: "team",
			label: "团队版",
			usage: input.isTeamEdition ? "当前实例" : "对照",
			sessionStrategy: sessionLine,
			extensionsPolicy: teamResources,
			toolsPolicy:
				"多人按组织 / 工作区权限协作；Project 内同样是 Main + 子代理（内置或自动发现的 Agent Profile）；后台命令不会锁住整个仓库写入",
		},
	];
}

async function readPackageDescription(dir: string): Promise<string> {
	if (!dir || !isAbsolute(dir)) return "";
	try {
		const raw = await readFile(resolve(dir, "package.json"), "utf8");
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || !("description" in parsed)) return "";
		const description = parsed.description;
		return typeof description === "string" ? description.trim().slice(0, 280) : "";
	} catch {
		return "";
	}
}

function isWebAccessPackageId(id: string): boolean {
	return /^npm:pi-web-access(?:@|$)/.test(id);
}

/** Owner sees every User package. Collaborators only see pi-web-access, without its install path. */
async function collectPiUserPackages(
	listing: string,
	isOwner: boolean,
	webAccessDescription: string,
): Promise<PiUserPackageInfo[]> {
	const parsed = parsePiUserPackages(listing).filter((pkg) => isOwner || isWebAccessPackageId(pkg.id));
	return Promise.all(
		parsed.map(async (pkg) => {
			const fromManifest = isOwner ? await readPackageDescription(pkg.path) : "";
			const description = isWebAccessPackageId(pkg.id) && webAccessDescription ? webAccessDescription : fromManifest;
			return {
				id: pkg.id,
				name: piPackageShortName(pkg.id),
				description,
				path: isOwner && pkg.path ? pkg.path : null,
			};
		}),
	);
}

/** Assemble read-only overview of the Pi agent runtime base, loaded extensions, and configuration sections. */
export async function buildRuntimeOverview(options: {
	config: OrchestratorRuntimeConfig;
	serverConfig?: ServerRuntimeConfig;
	activeProfileNames?: string[];
	isOwner: boolean;
	probePiCli?: () => Promise<PiCliProbeResult>;
	listPiPackages?: typeof listPiPackages;
}): Promise<RuntimeOverviewPayload> {
	const { config, serverConfig, activeProfileNames = [], isOwner } = options;
	const probePromise = (options.probePiCli ?? (() => probePiCli()))();
	const unifiedBoardPath = resolveBuiltinExtensionPath("unified-board");
	const spacePath = resolveBuiltinExtensionPath("space");
	const humanQuestionPath = resolveBuiltinExtensionPath("ask-user-question");
	const workflowPath = resolveBuiltinExtensionPath("workflow");
	const visualizePath = resolveBuiltinExtensionPath("visualize");

	const [
		piProbe,
		unifiedBoardFileStatus,
		spaceFileStatus,
		humanQuestionFileStatus,
		workflowFileStatus,
		visualizeFileStatus,
	] = await Promise.all([
		probePromise,
		checkFileOrDir(unifiedBoardPath),
		checkFileOrDir(spacePath),
		checkFileOrDir(humanQuestionPath),
		checkFileOrDir(workflowPath),
		checkFileOrDir(visualizePath),
	]);

	let packageListing: Promise<string> | undefined;
	const readPackages = (executable: string) => {
		packageListing ??= (options.listPiPackages ?? listPiPackages)(executable);
		return packageListing;
	};
	let packageListingText = "";
	if (piProbe.available) {
		try {
			packageListingText = await readPackages(piProbe.executable);
		} catch {
			packageListingText = "";
		}
	}
	const webAccessPackage = piProbe.available ? await findInstalledPiWebAccess(piProbe.executable, readPackages) : null;

	const webAccessEnv = await readWebAccessEnvFromDotEnv(resolveEnvFilePath(config.defaultCwd));
	const webProvider = resolveEffectiveWebSearchProvider(config.webSearchProvider ?? "auto", webAccessEnv);
	const webKey = webProvider
		? { exa: "EXA_API_KEY", deepseek: "DEEPSEEK_API_KEY", kimi: "MOONSHOT_API_KEY" }[webProvider]
		: null;
	const webConfigured = Boolean(webKey && (process.env[webKey]?.trim() || webAccessEnv[webKey]?.trim()));
	const webAccessRoles = activeProfileNames.map((name, idx) => ({
		id: `profile-${idx + 1}`,
		name,
		enabled: Boolean(webAccessPackage && webConfigured),
	}));
	const webAccessExtensionItem: RuntimeExtensionItem = {
		id: "pi-web-access",
		name: "pi-web-access",
		sourceKind: "pi_package",
		status: webAccessPackage && webConfigured ? "conditional" : "inactive",
		entryPath: webAccessPackage ? (isOwner ? webAccessPackage.entry : "pi-web-access") : null,
		fileStatus: webAccessPackage ? "present" : "unknown",
		scopeSummary: "Main 与子代理；安装并配置有效供应商密钥后装配",
		description: !webAccessPackage
			? "请先主动安装 pi-web-access。"
			: !webConfigured
				? "已安装；请为选定供应商配置搜索密钥。"
				: "搜索公开网页并读取搜索结果。",
		registeredTools: [...PI_WEB_SEARCH_TOOLS],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: null,
	};

	const unifiedBoardItem: RuntimeExtensionItem = {
		id: "builtin-unified-board",
		name: "unified-board",
		sourceKind: "builtin",
		status: unifiedBoardFileStatus === "present" ? "conditional" : "error",
		entryPath: isOwner ? unifiedBoardPath : builtinExtensionPaths["unified-board"],
		fileStatus: unifiedBoardFileStatus,
		scopeSummary: "仅项目会话；后台命令还要求 bash 权限",
		description: "Main 可委派，子代理可报告成果；background_command 不持有工作区写锁，可能与同仓任务并发。",
		registeredTools: ["define_subagent", "invoke_subagent", "report_artifacts", "background_command"],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: unifiedBoardFileStatus === "missing" ? "未找到扩展入口文件" : null,
	};

	const spaceExtensionItem: RuntimeExtensionItem = {
		id: "builtin-space",
		name: "space",
		sourceKind: "builtin",
		status: spaceFileStatus === "present" ? "conditional" : "error",
		entryPath: isOwner ? spacePath : builtinExtensionPaths.space,
		fileStatus: spaceFileStatus,
		scopeSummary: "具备资料空间工具的会话；写入受权限约束",
		description: "通过本机桥接读写目录式资料空间，不提供 Git 历史。",
		registeredTools: ["read_space", "save_space_page"],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: spaceFileStatus === "missing" ? "未找到扩展入口文件" : null,
	};

	const workflowItem: RuntimeExtensionItem = {
		id: "builtin-workflow",
		name: "workflow",
		sourceKind: "builtin",
		status: workflowFileStatus === "present" ? "conditional" : "error",
		entryPath: isOwner ? workflowPath : builtinExtensionPaths.workflow,
		fileStatus: workflowFileStatus,
		scopeSummary: "Main 会话工作流 hook；Skills 通过目录发现",
		description: "提供结构化步骤流转与可复用工作流 Skills。",
		registeredTools: [],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: workflowFileStatus === "missing" ? "未找到扩展入口文件" : null,
	};

	const visualizeItem: RuntimeExtensionItem = {
		id: "builtin-visualize",
		name: "visualize",
		sourceKind: "builtin",
		status: visualizeFileStatus === "present" ? "conditional" : "error",
		entryPath: isOwner ? visualizePath : builtinExtensionPaths.visualize,
		fileStatus: visualizeFileStatus,
		scopeSummary: "Main 与子代理；支持图表和对比",
		description: "工作台呈现图表与方案对比，不开放文件预览。",
		registeredTools: ["visualize"],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: visualizeFileStatus === "missing" ? "未找到扩展入口文件" : null,
	};

	const nextStepsItem: RuntimeExtensionItem = {
		id: "builtin-next-steps",
		name: "next-steps",
		sourceKind: "builtin",
		status: "conditional",
		entryPath: isOwner ? resolveBuiltinExtensionPath("next-steps") : builtinExtensionPaths["next-steps"],
		fileStatus: await checkFileOrDir(resolveBuiltinExtensionPath("next-steps")),
		scopeSummary: "Main 与项目子代理（仓库对话轻量子代理不装配）",
		description: "在运行记录中展示可选建议；点击填入输入框。",
		registeredTools: ["suggest_next_steps"],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: null,
	};
	const specGraphItem: RuntimeExtensionItem = {
		id: "builtin-spec-graph",
		name: "spec-graph",
		sourceKind: "builtin_conditional",
		status: "conditional",
		entryPath: isOwner
			? resolveRepoAssetPath("pi-extensions/spec-graph/index.ts")
			: "pi-extensions/spec-graph/index.ts",
		fileStatus: await checkFileOrDir(resolveRepoAssetPath("pi-extensions/spec-graph/index.ts")),
		scopeSummary: "仅绑定代码工作区的会话；写工具受角色与权限约束",
		description: "按代码工作区和会话角色装配只读或读写 spec 工具。",
		registeredTools: [],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: null,
	};
	const selfInspectItem: RuntimeExtensionItem = {
		id: "builtin-self-inspect",
		name: "self-inspect",
		sourceKind: "builtin_conditional",
		status: "conditional",
		entryPath: null,
		fileStatus: "unknown",
		scopeSummary: "作为 Skill 目录装配，不声明工具",
		description: "运行时传入自检 Skill 目录；是否在具体会话被调用取决于 Pi。",
		registeredTools: [],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: null,
	};

	const humanQuestionItem: RuntimeExtensionItem = {
		id: "builtin-ask-user-question",
		name: "ask-user-question",
		sourceKind: "builtin_conditional",
		status: humanQuestionFileStatus === "present" ? "conditional" : "error",
		entryPath: isOwner ? humanQuestionPath : builtinExtensionPaths["ask-user-question"],
		fileStatus: humanQuestionFileStatus,
		scopeSummary: "有对话处理器的 Main 会话；子代理不装配",
		description: "通过 Pi RPC 与 DialogBroker 向用户提出结构化问题。",
		registeredTools: [ASK_USER_QUESTION_TOOL],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
		error: humanQuestionFileStatus === "missing" ? "未找到扩展入口文件" : null,
	};

	const mcpExtensionItem: RuntimeExtensionItem = {
		id: "pi-builtin-mcp",
		name: "builtin:mcp",
		sourceKind: "pi_builtin",
		status: "inactive",
		entryPath: "builtin:mcp",
		fileStatus: "builtin",
		scopeSummary: "统一运行时未显式装配 MCP 扩展",
		description: "已配置的 MCP 服务不代表本会话已连接。",
		registeredTools: [],
		hooks: ["session_start 工具握手"],
		declaredByRoles: [],
		mcpServers: [],
		error: null,
	};

	const operatorExtensionItems: RuntimeExtensionItem[] = await Promise.all(
		config.extensions.map(async (rawEntry, index) => {
			const trimmed = rawEntry.trim();
			const isBuiltinSpec = trimmed.startsWith("builtin:");
			if (isBuiltinSpec) {
				return {
					id: `operator-ext-${index + 1}`,
					name: trimmed,
					sourceKind: "operator_env",
					status: "inactive",
					entryPath: trimmed,
					fileStatus: "builtin",
					scopeSummary: "已配置；统一运行时未显式装配",
					description: "PA_PI_EXTENSIONS 指定的 Pi 内置扩展。",
					registeredTools: [],
					hooks: [],
					declaredByRoles: [],
					mcpServers: [],
					error: null,
				};
			}
			const resolved = resolve(config.defaultCwd, trimmed);
			const fileStatus = await checkFileOrDir(resolved);
			return {
				id: `operator-ext-${index + 1}`,
				name: basename(resolved) || trimmed,
				sourceKind: "operator_env",
				status: fileStatus === "present" ? "inactive" : "error",
				entryPath: isOwner ? resolved : basename(resolved) || trimmed,
				fileStatus,
				scopeSummary: "已配置；统一运行时未显式装配",
				description: "PA_PI_EXTENSIONS 批准加载的外部扩展。",
				registeredTools: [],
				hooks: [],
				declaredByRoles: [],
				mcpServers: [],
				error: fileStatus === "missing" ? "路径不存在或不可访问" : null,
			};
		}),
	);

	const extensions: RuntimeExtensionItem[] = [
		unifiedBoardItem,
		spaceExtensionItem,
		workflowItem,
		visualizeItem,
		nextStepsItem,
		specGraphItem,
		selfInspectItem,
		humanQuestionItem,
		mcpExtensionItem,
		webAccessExtensionItem,
		...operatorExtensionItems,
	];

	const summary = {
		activeCount: extensions.filter((item) => item.status === "active").length,
		conditionalCount: extensions.filter((item) => item.status === "conditional").length,
		operatorCount: operatorExtensionItems.length,
		inactiveCount: extensions.filter((item) => item.status === "inactive").length,
		errorCount: extensions.filter((item) => item.status === "error").length,
	};

	const turnTimeoutMs = parseNonNegativeTimeoutMs(process.env.PA_TURN_TIMEOUT_MS, 0);
	const promptTimeoutMs = parseNonNegativeTimeoutMs(process.env.PA_PROMPT_TIMEOUT_MS, 0);
	const idleTimeoutMs = parseNonNegativeTimeoutMs(process.env.PA_IDLE_TIMEOUT_MS, 900_000);
	const effectiveHost = serverConfig?.host ?? (process.env.PA_HOST?.trim() || "127.0.0.1");
	const envPort = process.env.PORT ? Number(process.env.PORT) : undefined;
	const effectivePort = serverConfig?.port ?? (envPort !== undefined && Number.isFinite(envPort) ? envPort : 4310);
	const rawDbPath = serverConfig?.dbPath ?? process.env.PA_DB_PATH?.trim() ?? null;
	const dbDisplay = rawDbPath
		? formatDisplayPath(rawDbPath, isOwner, ".data/personal-agent.db")
		: isOwner
			? resolve(config.defaultCwd, ".data/personal-agent.db")
			: "personal-agent.db";

	const configSections: RuntimeConfigSection[] = [
		{
			id: "env",
			title: "环境变量与服务",
			items: [
				{
					key: "PORT",
					label: "监听端口",
					value: String(effectivePort),
					defaultValue: "4310",
					overridden: effectivePort !== 4310,
				},
				{
					key: "PA_HOST",
					label: "绑定地址",
					value: effectiveHost,
					defaultValue: "127.0.0.1",
					overridden: effectiveHost !== "127.0.0.1",
				},
				{
					key: "PA_DB_PATH",
					label: "SQLite 路径",
					value: dbDisplay,
					defaultValue: ".data/personal-agent.db",
					overridden: Boolean(process.env.PA_DB_PATH?.trim() || rawDbPath === ":memory:"),
				},
				{
					key: "PA_PI_EXTENSIONS",
					label: "外部扩展",
					value:
						config.extensions.length > 0
							? `已配置 ${config.extensions.length} 项；统一运行时未显式装配`
							: "未设置",
					defaultValue: "空",
					overridden: config.extensions.length > 0,
				},
				{
					key: "PA_LOCAL_PI_RESOURCES",
					label: "Pi 用户资源策略",
					value:
						serverConfig?.localPiResourcesPolicy === "always"
							? "always（允许用户级 Skill 自动发现，包括团队模式）"
							: serverConfig?.localPiResourcesPolicy === "off"
								? "off（关闭自动 Skill / 提示模板 / 上下文发现）"
								: serverConfig?.inheritLocalPiResources
									? "auto（本机个人模式允许用户级 Skill 自动发现）"
									: "auto（团队模式关闭自动 Skill / 提示模板 / 上下文发现）",
					defaultValue: "auto（支持 1/always 或 0/off）",
					overridden:
						serverConfig?.localPiResourcesPolicy !== undefined
							? serverConfig.localPiResourcesPolicy !== "auto"
							: normalizeLocalPiResourcesPolicy(process.env.PA_LOCAL_PI_RESOURCES) !== "auto",
				},
				{
					key: "PA_TURN_TIMEOUT_MS",
					label: "整轮总上限",
					value: formatMs(turnTimeoutMs, "0（不限总时长）"),
					defaultValue: "0",
					overridden: turnTimeoutMs !== 0,
				},
				{
					key: "PA_PROMPT_TIMEOUT_MS",
					label: "单次 Prompt 上限",
					value: formatMs(promptTimeoutMs, "0（不限）"),
					defaultValue: "0",
					overridden: promptTimeoutMs !== 0,
				},
				{
					key: "PA_IDLE_TIMEOUT_MS",
					label: "空闲看门狗",
					value: formatMs(idleTimeoutMs, "0（已关闭）"),
					defaultValue: "900000 ms",
					overridden: idleTimeoutMs !== 900_000,
				},
			],
		},
		{
			id: "paths",
			title: "目录与存储位置",
			items: [
				{
					key: "roles/",
					label: "内置角色模板",
					value: formatDisplayPath(
						serverConfig?.builtinRolesDir ?? resolve(config.defaultCwd, "roles"),
						isOwner,
						"roles",
					),
				},
				{
					key: ".data/roles/",
					label: "自建角色目录",
					value: formatDisplayPath(serverConfig?.rolesDir, isOwner, "未配置（仅内存或临时目录）"),
				},
				{
					key: ".data/pi-sessions",
					label: "Pi 会话目录",
					value: config.noSession
						? "已禁用（noSession）"
						: formatDisplayPath(config.sessionDir, isOwner, "未指定"),
				},
				{
					key: ".data/uploads",
					label: "图片上传目录",
					value: formatDisplayPath(serverConfig?.uploadsDir, isOwner, "内存缓存"),
				},
				{
					key: "apps/web/dist/",
					label: "前端静态资源",
					value: formatDisplayPath(serverConfig?.webDistDir, isOwner, "未提供"),
				},
			],
		},
		{
			id: "rpc",
			title: "Pi RPC 与桥接参数",
			items: [
				{ key: "executable", label: "CLI 命令", value: piProbe.executable },
				{ key: "commandTimeoutMs", label: "单条 RPC 超时", value: "30 秒 (30000 ms)" },
				{ key: "shutdownGraceMs", label: "退出宽限", value: "2 秒 (2000 ms)" },
				{ key: "toolReadyWait", label: "工具清单 / 握手", value: "10 秒 / 30 秒" },
				{ key: "bridgeTimeout", label: "桥接传输超时", value: "0（禁用 300s 限制）" },
				{ key: "bridgePayloadLimit", label: "单次载荷上限", value: "256 KiB（task ≤ 16000）" },
				{ key: "abortWaitMs", label: "停止响应上限", value: "1 秒 (1000 ms)" },
			],
		},
		{
			id: "orchestrator",
			title: "编排与工作台边界",
			items: [
				{
					key: "writeQueue",
					label: "同仓写队列",
					value: "只协调当前 PA 进程中参与排队的运行；后台命令不持锁，可能与同仓任务并发",
				},
				{ key: "sseHeartbeat", label: "SSE 保活心跳", value: "15 秒 (15000 ms)" },
				{ key: "previewManager", label: "本地预览管理", value: "启动 5s · 日志 200 行 · 停止 1.5s" },
				{
					key: "authMode",
					label: "访问模式",
					value: serverConfig?.requireAuth ? "强制账号认证" : "本机回环默认所有者 / 非回环账号认证",
				},
			],
		},
	];

	const envFilePath = resolveEnvFilePath(config.defaultCwd);
	const envCredentials = isOwner ? await listManagedEnvStatus(envFilePath) : undefined;
	const dotEnvWebAccess = await readWebAccessEnvFromDotEnv(envFilePath);
	const webSearchProvider: WebSearchProviderPreference = config.webSearchProvider ?? "auto";
	const effectiveWebSearchProvider = resolveEffectiveWebSearchProvider(webSearchProvider, dotEnvWebAccess) ?? null;

	const piUserPackages = await collectPiUserPackages(packageListingText, isOwner, webAccessExtensionItem.description);

	return {
		base: {
			name: "Pi CLI",
			executable: piProbe.executable,
			transport: "pi --mode rpc (JSONL)",
			available: piProbe.available,
			version: piProbe.version,
			probeError: piProbe.error,
			nodeVersion: process.version,
			platform: `${process.platform}/${process.arch}`,
			pathsRedacted: !isOwner,
			sessionMode: config.noSession ? "no_session" : "persisted",
			sessionDir: config.sessionDir
				? isOwner
					? config.sessionDir
					: basename(config.sessionDir) || "pi-sessions"
				: null,
			defaultCwd: isOwner ? config.defaultCwd : basename(config.defaultCwd) || ".",
			webAccess: {
				installedVersion: webAccessPackage?.version ?? null,
				roles: webAccessRoles,
				provider: webSearchProvider,
				effectiveProvider: effectiveWebSearchProvider,
			},
			systemOne: {
				enabled: Boolean(config.systemOneEnabled),
			},
			isolationModes: buildEditionIsolationModes({
				isTeamEdition: Boolean(serverConfig?.requireAuth),
				localPiResourcesPolicy: serverConfig?.localPiResourcesPolicy ?? "auto",
				noSession: Boolean(config.noSession),
			}),
			envFlags: {
				turnTimeoutMs,
				promptTimeoutMs,
				idleTimeoutMs,
				customExtensionsEnvConfigured: Boolean(process.env.PA_PI_EXTENSIONS?.trim()),
			},
		},
		extensions,
		piUserPackages,
		configSections,
		...(envCredentials ? { envCredentials } : {}),
		summary,
		checkedAt: new Date().toISOString(),
	};
}
