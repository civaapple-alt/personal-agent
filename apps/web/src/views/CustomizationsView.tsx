import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { fetchRuntimeOverview } from "../api/runtime.ts";
import { fetchManagedSkills, type ManagedSkillEntryDto, type PiNativeSkillDto } from "../api/skillTrust.ts";
import {
	type AgentProfileWithOverrideDto,
	createAgentProfile,
	deleteAgentProfile,
	fetchAgentProfiles,
	fetchPiCommands,
	type PiNativeCommandDto,
} from "../api/unified.ts";
import { copyTextToClipboard } from "../clipboard.ts";
import { Button, Input } from "../primitives/index.ts";
import { cn } from "../utils/cn.ts";
import {
	agentCatalogRows,
	type CatalogGroup,
	type CatalogRow,
	commandCatalogRows,
	filterCatalogRows,
	groupCatalogRows,
	pluginCatalogRows,
	previewCatalogItems,
	skillCatalogRows,
} from "./customization-catalog.ts";

export interface CustomizationsViewProps {
	orgId?: string | null;
	onOpenSkillsTrust?: () => void;
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
}

type CategoryId = "plugins" | "mcp" | "skills" | "agents" | "rules" | "commands" | "hooks";

const CATEGORIES: Array<{ id: CategoryId; label: string }> = [
	{ id: "plugins", label: "插件" },
	{ id: "mcp", label: "MCP" },
	{ id: "skills", label: "技能" },
	{ id: "agents", label: "子智能体" },
	{ id: "rules", label: "规则" },
	{ id: "commands", label: "命令" },
	{ id: "hooks", label: "钩子" },
];

const STATIC_EMPTY: Partial<Record<CategoryId, string>> = {
	mcp: "没有可管理的 MCP 服务。统一运行时未装配 MCP，这里不会列出需要登录的外部账号。",
	rules: "规则写在各个工作区根目录（如 AGENTS.md），不在这个页面汇总。",
	hooks: "没有单独安装的钩子。运行时门禁在 Pi 扩展里，不在这个清单。",
};

/**
 * Installed-catalog hub. Plugins come from `pi list` User packages; skills, agents, and
 * slash commands are grouped by source. MCP, rules, and hooks have no install catalog here.
 */
export function CustomizationsView({ orgId, onOpenSkillsTrust, onNotice, onError }: CustomizationsViewProps) {
	const [agents, setAgents] = useState<AgentProfileWithOverrideDto[]>([]);
	const [pluginRows, setPluginRows] = useState<CatalogRow[]>([]);
	const [commands, setCommands] = useState<PiNativeCommandDto[]>([]);
	const [managedSkills, setManagedSkills] = useState<ManagedSkillEntryDto[]>([]);
	const [piNativeSkills, setPiNativeSkills] = useState<PiNativeSkillDto[]>([]);
	const [skillsError, setSkillsError] = useState<string | null>(null);
	const [probeError, setProbeError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [category, setCategory] = useState<CategoryId>("plugins");
	const [query, setQuery] = useState("");
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});
	const [createOpen, setCreateOpen] = useState(false);
	const [newName, setNewName] = useState("");
	const [newDescription, setNewDescription] = useState("");
	const [newTools, setNewTools] = useState("read,grep,find,ls");
	const [newPrompt, setNewPrompt] = useState("");
	const [saving, setSaving] = useState(false);

	const loadAgents = useCallback(async () => {
		const { profiles } = await fetchAgentProfiles(orgId);
		setAgents(profiles);
	}, [orgId]);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const [profilesResult, overview, commandsResult] = await Promise.all([
				fetchAgentProfiles(orgId),
				fetchRuntimeOverview(),
				fetchPiCommands(false),
			]);
			setAgents(profilesResult.profiles);
			setPluginRows(
				pluginCatalogRows({
					piUserPackages: overview.piUserPackages,
					extensions: overview.extensions,
				}),
			);
			setProbeError(overview.base.probeError);
			setCommands(commandsResult.commands);
		} catch (error) {
			onError?.(error instanceof Error ? error.message : String(error));
		}
		try {
			const skills = await fetchManagedSkills();
			setManagedSkills(skills.skills);
			setPiNativeSkills(skills.piNativeSkills ?? []);
			setSkillsError(skills.piNativeSkillsError ?? null);
		} catch (error) {
			setManagedSkills([]);
			setPiNativeSkills([]);
			setSkillsError(error instanceof Error ? error.message : String(error));
		} finally {
			setLoading(false);
		}
	}, [orgId, onError]);

	useEffect(() => {
		void load();
	}, [load]);

	const skillRows = useMemo(
		() => skillCatalogRows({ managed: managedSkills, piNative: piNativeSkills }),
		[managedSkills, piNativeSkills],
	);
	const agentRows = useMemo(() => agentCatalogRows(agents), [agents]);
	const commandRows = useMemo(() => commandCatalogRows(commands), [commands]);

	const activeRows = useMemo(() => {
		if (category === "plugins") return pluginRows;
		if (category === "skills") return skillRows;
		if (category === "agents") return agentRows;
		if (category === "commands") return commandRows;
		return [];
	}, [category, pluginRows, skillRows, agentRows, commandRows]);

	const groups = useMemo(() => groupCatalogRows(filterCatalogRows(activeRows, query)), [activeRows, query]);
	const staticEmpty = STATIC_EMPTY[category];

	const handleCreateAgent = async () => {
		if (!newName.trim()) {
			onError?.("请输入子 Agent 名称");
			return;
		}
		setSaving(true);
		try {
			const tools = newTools
				.split(",")
				.map((t) => t.trim())
				.filter(Boolean);
			await createAgentProfile({
				name: newName.trim(),
				description: newDescription.trim(),
				scope: "personal",
				tools,
				systemPrompt: newPrompt.trim(),
			});
			setNewName("");
			setNewDescription("");
			setNewTools("read,grep,find,ls");
			setNewPrompt("");
			setCreateOpen(false);
			onNotice?.("已创建自定义 Agent Profile");
			await loadAgents();
		} catch (error) {
			onError?.(error instanceof Error ? error.message : String(error));
		} finally {
			setSaving(false);
		}
	};

	const handleDeleteAgent = async (agent: AgentProfileWithOverrideDto) => {
		try {
			await deleteAgentProfile(agent.id);
			onNotice?.(`已删除 Agent Profile：${agent.name}`);
			await loadAgents();
		} catch (error) {
			onError?.(error instanceof Error ? error.message : String(error));
		}
	};

	const emptyMessage = () => {
		if (staticEmpty) return staticEmpty;
		if (query.trim()) return "没有匹配的条目。";
		if (category === "plugins" && probeError) return probeError;
		if (category === "plugins") return "pi list 没有 User packages。";
		if (category === "skills") return "没有可显示的技能。";
		if (category === "agents") return "没有子 Agent Profile。";
		return "没有斜杠命令。";
	};

	return (
		<div className="flex-1 min-h-0 overflow-y-auto px-6 py-6 bg-stage">
			<div className="max-w-4xl mx-auto flex flex-col gap-4">
				<div>
					<h1 className="m-0 text-lg font-semibold text-ink">Customizations</h1>
					<p className="m-0 mt-1 text-xs text-ink-muted">
						本机已安装的插件、技能、子 Agent 与斜杠命令，按来源分组。
					</p>
				</div>

				<div className="flex items-center gap-2">
					<div className="relative flex-1 min-w-0">
						<SearchGlyph />
						<Input
							size="md"
							className="pl-9"
							placeholder="搜索插件、技能、MCP…"
							aria-label="搜索当前分类"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
						/>
					</div>
					{onOpenSkillsTrust && (
						<Button variant="primary" onClick={onOpenSkillsTrust}>
							技能浏览
						</Button>
					)}
				</div>

				<div role="tablist" aria-label="自定义分类" className="flex items-center gap-1.5 flex-wrap">
					{CATEGORIES.map((item) => {
						const selected = category === item.id;
						return (
							<button
								key={item.id}
								type="button"
								role="tab"
								id={`custom-tab-${item.id}`}
								aria-selected={selected}
								aria-controls="custom-catalog-panel"
								className={cn(
									"h-7 px-3 rounded-full border text-xs cursor-pointer",
									selected
										? "bg-hover border-line-strong text-ink font-medium"
										: "bg-stage border-line text-ink-secondary hover:bg-hover",
								)}
								onClick={() => setCategory(item.id)}
							>
								{item.label}
							</button>
						);
					})}
				</div>

				{category === "agents" && createOpen && (
					<div className="rounded-lg border border-line bg-subtle p-4 flex flex-col gap-3">
						<div className="text-sm font-semibold text-ink">新建个人子 Agent Profile</div>
						<div className="grid grid-cols-2 gap-3 max-[640px]:grid-cols-1">
							<Input
								size="sm"
								placeholder="名称 slug（如 flash-worker）"
								value={newName}
								onChange={(e) => setNewName(e.target.value)}
							/>
							<Input
								size="sm"
								placeholder="Pi --tools（逗号分隔，如 read,grep,find,ls）"
								value={newTools}
								onChange={(e) => setNewTools(e.target.value)}
							/>
						</div>
						<Input
							size="sm"
							placeholder="一句话职责与触发时机"
							value={newDescription}
							onChange={(e) => setNewDescription(e.target.value)}
						/>
						<textarea
							className="w-full min-h-[84px] rounded-md border border-line bg-stage px-3 py-2 text-xs text-ink resize-y"
							placeholder="System Prompt 正文…"
							value={newPrompt}
							onChange={(e) => setNewPrompt(e.target.value)}
						/>
						<div className="flex items-center justify-end gap-2">
							<Button variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
								取消
							</Button>
							<Button variant="primary" size="sm" disabled={saving} onClick={() => void handleCreateAgent()}>
								{saving ? "保存中…" : "创建"}
							</Button>
						</div>
					</div>
				)}

				<div role="tabpanel" id="custom-catalog-panel" aria-labelledby={`custom-tab-${category}`}>
					{loading && activeRows.length === 0 && !staticEmpty ? (
						<div className="text-xs text-ink-muted py-6">正在加载自定义能力清单…</div>
					) : (
						<div className="flex flex-col gap-4">
							{category === "skills" && skillsError && (
								<p className="m-0 text-xs text-danger-text">查询技能失败：{skillsError}</p>
							)}
							{category === "agents" && (
								<div className="flex justify-end">
									<Button
										variant="secondary"
										size="sm"
										aria-label="新建子 Agent"
										onClick={() => setCreateOpen((open) => !open)}
									>
										{createOpen ? "收起新建" : "+ 新建"}
									</Button>
								</div>
							)}
							{staticEmpty ? (
								<p className="m-0 text-xs text-ink-muted py-4">{staticEmpty}</p>
							) : groups.length === 0 ? (
								<p className="m-0 text-xs text-ink-muted py-4">{emptyMessage()}</p>
							) : (
								groups.map((group) => (
									<CatalogGroupSection
										key={group.title}
										group={group}
										expanded={Boolean(expanded[`${category}:${group.title}`])}
										onToggle={() =>
											setExpanded((prev) => ({
												...prev,
												[`${category}:${group.title}`]: !prev[`${category}:${group.title}`],
											}))
										}
										renderAction={(row) => {
											if (category === "agents") {
												const agent = agents.find((item) => item.id === row.id);
												if (!agent || agent.scope === "builtin") return null;
												return (
													<Button
														variant="secondary"
														size="sm"
														onClick={() => void handleDeleteAgent(agent)}
													>
														删除
													</Button>
												);
											}
											if (category === "commands") {
												return (
													<Button
														variant="secondary"
														size="sm"
														aria-label={`复制 ${row.name}`}
														title={`复制 ${row.name}`}
														onClick={() =>
															void copyTextToClipboard(
																row.name,
																` ${row.name}`,
																onNotice ?? (() => undefined),
															)
														}
													>
														复制
													</Button>
												);
											}
											return null;
										}}
									/>
								))
							)}
						</div>
					)}
				</div>
			</div>
		</div>
	);
}

function CatalogGroupSection({
	group,
	expanded,
	onToggle,
	renderAction,
}: {
	group: CatalogGroup;
	expanded: boolean;
	onToggle: () => void;
	renderAction: (row: CatalogRow) => ReactNode;
}) {
	const { visible, hidden } = previewCatalogItems(group.items, expanded);
	return (
		<section>
			<h2 className="m-0 mb-2 text-sm font-semibold text-ink">
				{group.title} <span className="font-normal text-ink-muted">{group.items.length}</span>
			</h2>
			<div className="rounded-lg bg-subtle overflow-hidden">
				{visible.map((row) => (
					<div key={row.id} className="flex items-start gap-3 px-3 py-2.5 border-t border-line first:border-t-0">
						<RowGlyph />
						<div className="min-w-0 flex-1">
							<div className="text-sm font-medium text-ink truncate">{row.name}</div>
							{row.description && (
								<p className="m-0 mt-0.5 text-xs text-ink-muted truncate">{row.description}</p>
							)}
						</div>
						{renderAction(row)}
					</div>
				))}
			</div>
			{hidden > 0 && (
				<button
					type="button"
					className="mt-2 border-0 bg-transparent p-0 text-xs text-ink-secondary cursor-pointer hover:text-ink"
					onClick={onToggle}
				>
					再显示 {hidden} 个
				</button>
			)}
			{expanded && group.items.length > 5 && (
				<button
					type="button"
					className="mt-2 border-0 bg-transparent p-0 text-xs text-ink-secondary cursor-pointer hover:text-ink"
					onClick={onToggle}
				>
					收起
				</button>
			)}
		</section>
	);
}

function SearchGlyph() {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 16 16"
			className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
		>
			<circle cx="7" cy="7" r="4.25" />
			<path d="M10.5 10.5 13 13" strokeLinecap="round" />
		</svg>
	);
}

function RowGlyph() {
	return (
		<span
			aria-hidden="true"
			className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-stage text-ink-muted"
		>
			<svg
				aria-hidden="true"
				viewBox="0 0 16 16"
				className="size-3.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.5"
			>
				<path d="M8 2.5 13 5.5v5L8 13.5 3 10.5v-5L8 2.5Z" strokeLinejoin="round" />
				<path d="M8 8 13 5.5M8 8v5.5M8 8 3 5.5" />
			</svg>
		</span>
	);
}
