import { useCallback, useEffect, useMemo, useState } from "react";
import {
	type AgentProfileWithOverrideDto,
	type CustomizationsPayload,
	createAgentProfile,
	deleteAgentProfile,
	fetchCustomizations,
} from "../api/unified.ts";
import { Badge, Button, Input } from "../primitives/index.ts";

export interface CustomizationsViewProps {
	orgId?: string | null;
	onOpenSkillsTrust?: () => void;
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
}

type SectionKey = "extensions" | "skills" | "agents" | "mcpServers";

/**
 * 0.10.0 unified Customizations page (P-1004-E §1.1):
 * Global search + 4 collapsible counted sections (Pi Extensions / Plugins, Skills & Rules, Custom Agents, MCP Servers).
 */
export function CustomizationsView({ orgId, onOpenSkillsTrust, onNotice, onError }: CustomizationsViewProps) {
	const [data, setData] = useState<CustomizationsPayload | null>(null);
	const [loading, setLoading] = useState(true);
	const [query, setQuery] = useState("");
	const [collapsed, setCollapsed] = useState<Record<SectionKey, boolean>>({
		extensions: false,
		skills: false,
		agents: false,
		mcpServers: false,
	});
	const [createOpen, setCreateOpen] = useState(false);
	const [newName, setNewName] = useState("");
	const [newDescription, setNewDescription] = useState("");
	const [newTools, setNewTools] = useState("read,grep,find,ls");
	const [newPrompt, setNewPrompt] = useState("");
	const [saving, setSaving] = useState(false);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const payload = await fetchCustomizations(orgId);
			setData(payload);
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

	const filteredExtensions = useMemo(() => {
		const list = data?.extensions ?? [];
		if (!q) return list;
		return list.filter(
			(ext) =>
				ext.name.toLowerCase().includes(q) ||
				ext.title.toLowerCase().includes(q) ||
				ext.description.toLowerCase().includes(q),
		);
	}, [data?.extensions, q]);

	const filteredSkills = useMemo(() => {
		const list = data?.skills ?? [];
		if (!q) return list;
		return list.filter(
			(skill) =>
				skill.name.toLowerCase().includes(q) ||
				(skill.description ?? "").toLowerCase().includes(q) ||
				(skill.source ?? "").toLowerCase().includes(q),
		);
	}, [data?.skills, q]);

	const filteredAgents = useMemo(() => {
		const list = data?.agents ?? [];
		if (!q) return list;
		return list.filter(
			(agent) =>
				agent.name.toLowerCase().includes(q) ||
				agent.description.toLowerCase().includes(q) ||
				agent.tools.some((t) => t.toLowerCase().includes(q)),
		);
	}, [data?.agents, q]);

	const filteredMcp = useMemo(() => {
		const list = data?.mcpServers ?? [];
		if (!q) return list;
		return list.filter((srv) => srv.name.toLowerCase().includes(q) || srv.status.toLowerCase().includes(q));
	}, [data?.mcpServers, q]);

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
			await load();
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
			await load();
		} catch (error) {
			onError?.(error instanceof Error ? error.message : String(error));
		}
	};

	return (
		<div className="flex-1 min-h-0 overflow-y-auto px-6 py-6 bg-stage">
			<div className="max-w-4xl mx-auto flex flex-col gap-5">
				<div className="flex items-start justify-between gap-4 flex-wrap">
					<div>
						<h1 className="m-0 text-lg font-semibold text-ink">自定义（Customizations）</h1>
						<p className="m-0 mt-1 text-xs text-ink-muted">
							统一管理 Pi Extensions、Skills &amp; Rules、子 Agent Profiles 与 MCP Servers。
						</p>
					</div>
					<div className="flex items-center gap-2">
						{onOpenSkillsTrust && (
							<Button variant="secondary" size="sm" onClick={onOpenSkillsTrust}>
								技能信任四步
							</Button>
						)}
						<Button variant="primary" size="sm" onClick={() => setCreateOpen((open) => !open)}>
							{createOpen ? "收起新建" : "+ 新建 Agent"}
						</Button>
					</div>
				</div>

				<Input
					size="sm"
					placeholder="搜索扩展、Skill、子 Agent Profile 或 MCP Server…"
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

				{loading && !data ? (
					<div className="text-xs text-ink-muted py-6">正在加载自定义能力清单…</div>
				) : (
					<div className="flex flex-col gap-3">
						{/* 1. Custom Agents */}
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

						{/* 2. Skills & Rules */}
						<section className="rounded-lg border border-line bg-stage overflow-hidden">
							<button
								type="button"
								className="w-full border-0 bg-subtle px-4 py-2.5 flex items-center justify-between text-left cursor-pointer"
								aria-expanded={!collapsed.skills}
								onClick={() => toggleSection("skills")}
							>
								<span className="text-sm font-semibold text-ink">Skills &amp; Rules</span>
								<Badge tone="neutral" size="xs">
									{filteredSkills.length}
								</Badge>
							</button>
							{!collapsed.skills && (
								<div className="divide-y divide-line">
									{filteredSkills.length === 0 ? (
										<div className="px-4 py-3 text-xs text-ink-muted">暂无匹配的 Skill。</div>
									) : (
										filteredSkills.map((skill) => (
											<div key={`${skill.source ?? "pi"}:${skill.name}`} className="px-4 py-2.5">
												<div className="flex items-center gap-2 flex-wrap">
													<span className="text-sm font-medium text-ink">{skill.name}</span>
													{skill.source && (
														<Badge tone="neutral" size="xs">
															{skill.source}
														</Badge>
													)}
												</div>
												{skill.description && (
													<p className="m-0 mt-0.5 text-xs text-ink-muted">{skill.description}</p>
												)}
											</div>
										))
									)}
								</div>
							)}
						</section>

						{/* 3. Pi Extensions / Plugins */}
						<section className="rounded-lg border border-line bg-stage overflow-hidden">
							<button
								type="button"
								className="w-full border-0 bg-subtle px-4 py-2.5 flex items-center justify-between text-left cursor-pointer"
								aria-expanded={!collapsed.extensions}
								onClick={() => toggleSection("extensions")}
							>
								<span className="text-sm font-semibold text-ink">Pi Extensions / Plugins</span>
								<Badge tone="neutral" size="xs">
									{filteredExtensions.length}
								</Badge>
							</button>
							{!collapsed.extensions && (
								<div className="divide-y divide-line">
									{filteredExtensions.length === 0 ? (
										<div className="px-4 py-3 text-xs text-ink-muted">暂无已注册扩展。</div>
									) : (
										filteredExtensions.map((ext) => (
											<div key={ext.name} className="px-4 py-2.5">
												<div className="flex items-center gap-2">
													<span className="text-sm font-medium text-ink">{ext.title}</span>
													<Badge tone="neutral" size="xs">
														{ext.name}
													</Badge>
													<Badge tone="neutral" size="xs">
														{ext.kind}
													</Badge>
												</div>
												{ext.description && (
													<p className="m-0 mt-0.5 text-xs text-ink-muted">{ext.description}</p>
												)}
											</div>
										))
									)}
								</div>
							)}
						</section>

						{/* 4. MCP Servers */}
						<section className="rounded-lg border border-line bg-stage overflow-hidden">
							<button
								type="button"
								className="w-full border-0 bg-subtle px-4 py-2.5 flex items-center justify-between text-left cursor-pointer"
								aria-expanded={!collapsed.mcpServers}
								onClick={() => toggleSection("mcpServers")}
							>
								<span className="text-sm font-semibold text-ink">MCP Servers</span>
								<Badge tone="neutral" size="xs">
									{filteredMcp.length}
								</Badge>
							</button>
							{!collapsed.mcpServers && (
								<div className="px-4 py-3 text-xs text-ink-muted">
									{filteredMcp.length === 0
										? "当前未配置外部 MCP Server（子 Agent 默认零 MCP 轻量运行）。"
										: filteredMcp.map((srv) => `${srv.name} (${srv.status})`).join(" · ")}
								</div>
							)}
						</section>
					</div>
				)}
			</div>
		</div>
	);
}
