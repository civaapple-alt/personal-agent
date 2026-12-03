import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchRuntimeOverview, type RuntimeExtensionDto } from "../api/runtime.ts";
import {
	type AgentProfileWithOverrideDto,
	createAgentProfile,
	deleteAgentProfile,
	fetchAgentProfiles,
	fetchPiCommands,
	type PiNativeCommandDto,
} from "../api/unified.ts";
import { copyTextToClipboard } from "../clipboard.ts";
import { describeCommandOrigin } from "../components/skillsTrustUtils.ts";
import { Badge, Button, Input } from "../primitives/index.ts";

export interface CustomizationsViewProps {
	orgId?: string | null;
	onOpenSkillsTrust?: () => void;
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
}

type SectionKey = "agents" | "piPackages" | "cmdSkill" | "cmdExtension" | "cmdPrompt" | "cmdOther";

const KNOWN_COMMAND_SOURCES = new Set(["skill", "extension", "prompt"]);

const COMMAND_SECTIONS: Array<{
	key: Exclude<SectionKey, "agents" | "piPackages">;
	title: string;
	select: (cmd: PiNativeCommandDto) => boolean;
}> = [
	{ key: "cmdSkill", title: "Composer / · skill（/skill:…）", select: (cmd) => cmd.source === "skill" },
	{ key: "cmdExtension", title: "Composer / · extension", select: (cmd) => cmd.source === "extension" },
	{ key: "cmdPrompt", title: "Composer / · prompt", select: (cmd) => cmd.source === "prompt" },
	{
		key: "cmdOther",
		title: "Composer / · other",
		select: (cmd) => !KNOWN_COMMAND_SOURCES.has(cmd.source),
	},
];
/**
 * Customizations hub: Agent Profiles, `pi install` packages, and Composer `/` commands
 * (full `get_commands` surface, sectioned by source). Skills browsing stays a jump to Settings.
 */
export function CustomizationsView({ orgId, onOpenSkillsTrust, onNotice, onError }: CustomizationsViewProps) {
	const [agents, setAgents] = useState<AgentProfileWithOverrideDto[]>([]);
	const [piPackages, setPiPackages] = useState<RuntimeExtensionDto[]>([]);
	const [commands, setCommands] = useState<PiNativeCommandDto[]>([]);
	const [loading, setLoading] = useState(true);
	const [query, setQuery] = useState("");
	const [collapsed, setCollapsed] = useState<Record<SectionKey, boolean>>({
		agents: false,
		piPackages: false,
		cmdSkill: false,
		cmdExtension: false,
		cmdPrompt: false,
		cmdOther: true,
	});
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
			setPiPackages(overview.extensions.filter((ext) => ext.sourceKind === "pi_package"));
			setCommands(commandsResult.commands);
		} catch (error) {
			onError?.(error instanceof Error ? error.message : String(error));
		} finally {
			setLoading(false);
		}
	}, [orgId, onError]);

	useEffect(() => {
		void load();
	}, [load]);

	const q = query.trim().toLowerCase();

	const filteredAgents = useMemo(() => {
		if (!q) return agents;
		return agents.filter(
			(agent) =>
				agent.name.toLowerCase().includes(q) ||
				agent.description.toLowerCase().includes(q) ||
				agent.tools.some((t) => t.toLowerCase().includes(q)),
		);
	}, [agents, q]);

	const filteredPackages = useMemo(() => {
		if (!q) return piPackages;
		return piPackages.filter(
			(ext) =>
				ext.name.toLowerCase().includes(q) ||
				ext.description.toLowerCase().includes(q) ||
				ext.id.toLowerCase().includes(q) ||
				ext.registeredTools.some((t) => t.toLowerCase().includes(q)),
		);
	}, [piPackages, q]);

	const filteredCommands = useMemo(() => {
		if (!q) return commands;
		return commands.filter(
			(cmd) =>
				cmd.name.toLowerCase().includes(q) ||
				cmd.description.toLowerCase().includes(q) ||
				cmd.source.toLowerCase().includes(q),
		);
	}, [commands, q]);

	const toggleSection = (key: SectionKey) => {
		setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
	};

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

	return (
		<div className="flex-1 min-h-0 overflow-y-auto px-6 py-6 bg-stage">
			<div className="max-w-4xl mx-auto flex flex-col gap-5">
				<div className="flex items-start justify-between gap-4 flex-wrap">
					<div>
						<h1 className="m-0 text-lg font-semibold text-ink">Customizations</h1>
						<p className="m-0 mt-1 text-xs text-ink-muted">
							子 Agent Profiles、`pi install` 插件，以及与 Composer `/` 一致的斜杠命令；技能请用「技能浏览」。
						</p>
					</div>
					<div className="flex items-center gap-2">
						{onOpenSkillsTrust && (
							<Button variant="secondary" size="sm" onClick={onOpenSkillsTrust}>
								技能浏览
							</Button>
						)}
						<Button variant="primary" size="sm" onClick={() => setCreateOpen((open) => !open)}>
							{createOpen ? "收起新建" : "+ 新建 Agent"}
						</Button>
					</div>
				</div>

				<Input
					size="sm"
					placeholder="搜索 Agent、pi install 插件或 / 命令…"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
				/>

				{createOpen && (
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

				{loading && agents.length === 0 && piPackages.length === 0 && commands.length === 0 ? (
					<div className="text-xs text-ink-muted py-6">正在加载自定义能力清单…</div>
				) : (
					<div className="flex flex-col gap-3">
						<section className="rounded-lg border border-line bg-stage overflow-hidden">
							<button
								type="button"
								className="w-full border-0 bg-subtle px-4 py-2.5 flex items-center justify-between text-left cursor-pointer"
								aria-expanded={!collapsed.agents}
								onClick={() => toggleSection("agents")}
							>
								<span className="text-sm font-semibold text-ink">Custom Agents（子 Agent Profiles）</span>
								<Badge tone="accent" size="xs">
									{filteredAgents.length}
								</Badge>
							</button>
							{!collapsed.agents && (
								<div className="divide-y divide-line">
									{filteredAgents.length === 0 ? (
										<div className="px-4 py-3 text-xs text-ink-muted">暂无匹配的 Agent Profile。</div>
									) : (
										filteredAgents.map((agent) => (
											<div key={agent.id} className="px-4 py-3 flex items-start justify-between gap-3">
												<div className="min-w-0 flex-1">
													<div className="flex items-center gap-2 flex-wrap">
														<span className="text-sm font-semibold text-ink">{agent.name}</span>
														<Badge tone={agent.scope === "builtin" ? "neutral" : "accent"} size="xs">
															{agent.scope}
														</Badge>
														<Badge tone="neutral" size="xs">
															{agent.tools.join(",")}
														</Badge>
														{agent.inheritProjectContext && (
															<Badge tone="success" size="xs">
																inheritProjectContext
															</Badge>
														)}
													</div>
													<p className="m-0 mt-1 text-xs text-ink-secondary">{agent.description}</p>
												</div>
												{agent.scope !== "builtin" && (
													<Button
														variant="secondary"
														size="sm"
														onClick={() => void handleDeleteAgent(agent)}
													>
														删除
													</Button>
												)}
											</div>
										))
									)}
								</div>
							)}
						</section>

						<section className="rounded-lg border border-line bg-stage overflow-hidden">
							<button
								type="button"
								className="w-full border-0 bg-subtle px-4 py-2.5 flex items-center justify-between text-left cursor-pointer"
								aria-expanded={!collapsed.piPackages}
								onClick={() => toggleSection("piPackages")}
							>
								<span className="text-sm font-semibold text-ink">pi install 插件</span>
								<Badge tone="neutral" size="xs">
									{filteredPackages.length}
								</Badge>
							</button>
							{!collapsed.piPackages && (
								<div className="divide-y divide-line">
									{filteredPackages.length === 0 ? (
										<div className="px-4 py-3 text-xs text-ink-muted">
											当前未探测到 `pi install` 安装包（sourceKind=pi_package）。
										</div>
									) : (
										filteredPackages.map((ext) => (
											<div key={ext.id} className="px-4 py-2.5">
												<div className="flex items-center gap-2 flex-wrap">
													<span className="text-sm font-medium text-ink">{ext.name}</span>
													<Badge tone="neutral" size="xs">
														pi_package
													</Badge>
													<Badge tone="neutral" size="xs">
														{ext.status}
													</Badge>
												</div>
												{ext.description && (
													<p className="m-0 mt-0.5 text-xs text-ink-muted">{ext.description}</p>
												)}
												{ext.registeredTools.length > 0 && (
													<p className="m-0 mt-0.5 font-mono text-micro text-ink-muted break-all">
														{ext.registeredTools.join(" · ")}
													</p>
												)}
											</div>
										))
									)}
								</div>
							)}
						</section>

						{COMMAND_SECTIONS.map((section) => {
							const list = filteredCommands.filter(section.select);
							if (section.key === "cmdOther" && list.length === 0) return null;
							return (
								<section key={section.key} className="rounded-lg border border-line bg-stage overflow-hidden">
									<button
										type="button"
										className="w-full border-0 bg-subtle px-4 py-2.5 flex items-center justify-between text-left cursor-pointer"
										aria-expanded={!collapsed[section.key]}
										onClick={() => toggleSection(section.key)}
									>
										<span className="text-sm font-semibold text-ink">{section.title}</span>
										<Badge tone="neutral" size="xs">
											{list.length}
										</Badge>
									</button>
									{!collapsed[section.key] && (
										<div className="divide-y divide-line">
											{list.length === 0 ? (
												<div className="px-4 py-3 text-xs text-ink-muted">暂无匹配的命令。</div>
											) : (
												list.map((cmd) => {
													const slash = `/${cmd.name}`;
													const origin = describeCommandOrigin(cmd);
													return (
														<div
															key={`${cmd.source}:${cmd.name}`}
															className="px-4 py-2.5 flex items-start justify-between gap-3"
														>
															<div className="min-w-0 flex-1">
																<div className="flex items-center gap-2 flex-wrap">
																	<span className="text-sm font-medium font-mono text-ink">
																		{slash}
																	</span>
																	<Badge tone="neutral" size="xs" title={origin.title}>
																		{origin.label}
																	</Badge>
																</div>
																{cmd.description && (
																	<p className="m-0 mt-0.5 text-xs text-ink-muted">
																		{cmd.description}
																	</p>
																)}
															</div>
															<Button
																variant="secondary"
																size="sm"
																aria-label={`复制 ${slash}`}
																title={`复制 ${slash}`}
																onClick={() =>
																	void copyTextToClipboard(
																		slash,
																		` ${slash}`,
																		onNotice ?? (() => undefined),
																	)
																}
															>
																复制
															</Button>
														</div>
													);
												})
											)}
										</div>
									)}
								</section>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
}
