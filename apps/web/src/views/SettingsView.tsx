import { useMemo, useState } from "react";
import type {
	CollaboratorDto,
	OrganizationDto,
	RuntimeConfigItemDto,
	RuntimeExtensionDto,
	RuntimeExtensionSourceKind,
	RuntimeExtensionStatus,
	RuntimeOverviewDto,
	WorkspaceDto,
} from "../api.ts";
import { ArchivedItemsPanel } from "../components/ArchivedItemsPanel.tsx";
import { SessionInsightsPanel } from "../components/SessionInsightsPanel.tsx";
import { SkillsTrustPanel } from "../components/SkillsTrustPanel.tsx";
import { WebAccessSettings } from "../components/WebAccessSettings.tsx";
import type { SettingsSection } from "../hashRouter.ts";
import {
	Badge,
	type BadgeTone,
	Banner,
	Button,
	Card,
	EmptyState,
	PageShell,
	PaneHeader,
	SettingsDisclosure,
	Tabs,
} from "../primitives/index.ts";
import { cn } from "../utils/cn.ts";

interface SettingsViewProps {
	currentUser?: CollaboratorDto | null;
	isSuperAdmin?: boolean;
	organizations?: OrganizationDto[];
	workspaces?: WorkspaceDto[];
	activeSection: SettingsSection;
	overview: RuntimeOverviewDto | null;
	loading: boolean;
	error: string | null;
	onRefresh: () => Promise<void>;
	onOverviewChange?: (overview: RuntimeOverviewDto) => void;
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
	onOpenTeam: () => void;
	onOpenMatter?: (matterId: string) => void;
	onOpenChat?: (chatId: string) => void;
	onStartMatterWithPrompt?: (prompt: string) => void;
}

type ExtensionFilter = "all" | "active" | "operator";

/** Everyday-useful runtime keys; overridden items from any section are always included. */
const RUNTIME_CONFIG_KEEP_KEYS = new Set([
	"PORT",
	"PA_HOST",
	"PA_DB_PATH",
	"PA_LOCAL_PI_RESOURCES",
	"authMode",
	".data/pi-sessions",
]);

function isExternalExtension(item: RuntimeExtensionDto): boolean {
	return item.sourceKind === "operator_env" || item.sourceKind === "pi_package";
}

function isVisibleRuntimeConfigItem(item: RuntimeConfigItemDto): boolean {
	return RUNTIME_CONFIG_KEEP_KEYS.has(item.key) || Boolean(item.overridden);
}

const SECTION_META: Record<SettingsSection, { title: string; subtitle: string }> = {
	base: { title: "Agent 底座", subtitle: "Pi CLI 状态与当前实例的运行边界" },
	extensions: { title: "扩展插件", subtitle: "当前宿主探测到的 Pi Extensions 与装配状态" },
	config: { title: "运行配置", subtitle: "与本机实例相关的常用配置（已裁剪）" },
	skills: {
		title: "技能",
		subtitle: "按来源浏览：平台托管、工作区仓库、PA 随包、本机 Pi 包与宿主机用户目录",
	},
	insights: { title: "运行洞察", subtitle: "会话扫描与可执行改进线索" },
	archived: { title: "已归档", subtitle: "恢复已归档的 Project 与个人对话" },
};

const SOURCE_LABELS: Record<RuntimeExtensionSourceKind, string> = {
	builtin: "内置",
	builtin_conditional: "内置按需",
	pi_builtin: "Pi 内置",
	operator_env: "PA_PI_EXTENSIONS",
	pi_package: "Pi 安装包",
};

const STATUS_LABELS: Record<RuntimeExtensionStatus, string> = {
	active: "已启用",
	conditional: "按条件",
	inactive: "未启用",
	error: "异常",
};

const STATUS_BADGE_TONES: Record<RuntimeExtensionStatus, BadgeTone> = {
	active: "success",
	conditional: "warn",
	inactive: "neutral",
	error: "danger",
};

export function SettingsView({
	isSuperAdmin = false,
	organizations = [],
	workspaces = [],
	activeSection,
	overview,
	loading,
	error,
	onRefresh,
	onOverviewChange,
	onNotice,
	onError,
	onOpenTeam,
	onOpenMatter,
	onOpenChat,
	onStartMatterWithPrompt,
}: SettingsViewProps) {
	const [extFilter, setExtFilter] = useState<ExtensionFilter>("all");

	const filteredExtensions: RuntimeExtensionDto[] = useMemo(() => {
		const list = overview?.extensions ?? [];
		if (extFilter === "active") {
			return list.filter((item) => item.status === "active" || item.status === "conditional");
		}
		if (extFilter === "operator") {
			return list.filter(isExternalExtension);
		}
		return list;
	}, [overview, extFilter]);

	const visibleRuntimeConfigItems: RuntimeConfigItemDto[] = useMemo(() => {
		const seen = new Set<string>();
		const items: RuntimeConfigItemDto[] = [];
		for (const section of overview?.configSections ?? []) {
			for (const item of section.items) {
				if (!isVisibleRuntimeConfigItem(item) || seen.has(item.key)) continue;
				seen.add(item.key);
				items.push(item);
			}
		}
		return items;
	}, [overview]);

	const base = overview?.base ?? null;
	const summary = overview?.summary ?? null;
	const showBase = activeSection === "base";
	const showExtensions = activeSection === "extensions";
	const showConfig = activeSection === "config";
	const showSkills = activeSection === "skills";
	const showInsights = activeSection === "insights";
	const showArchived = activeSection === "archived";
	const sectionMeta = SECTION_META[activeSection];
	const showRuntimeChrome = showBase || showExtensions || showConfig;

	return (
		<PageShell maxWidth="wide">
			<PaneHeader
				title={sectionMeta.title}
				subtitle={sectionMeta.subtitle}
				actions={
					showRuntimeChrome ? (
						<Button variant="secondary" size="sm" onClick={() => void onRefresh()} disabled={loading}>
							{loading ? "检测中…" : "刷新"}
						</Button>
					) : undefined
				}
			/>

			{error && showRuntimeChrome && (
				<Banner
					tone="danger"
					className="mt-3"
					actions={
						<Button variant="inline" size="xs" onClick={() => void onRefresh()} disabled={loading}>
							重试
						</Button>
					}
				>
					<strong>读取运行状态失败：</strong> {error}
				</Banner>
			)}

			{!overview && loading ? (
				<Card padding="md" className="mt-4">
					<p className="m-0 text-xs text-ink-muted">正在读取底座与配置状态...</p>
				</Card>
			) : base ? (
				<div className="mt-4 flex flex-col gap-5">
					{base.pathsRedacted && (
						<Banner tone="info">
							<span aria-live="polite">协同成员视角已隐藏本机绝对路径。</span>
						</Banner>
					)}

					{showBase && (
						<section className="flex flex-col gap-2.5" aria-label="Agent 底座">
							<div className="flex items-center gap-2 flex-wrap">
								<h2 className="m-0 text-md font-semibold text-ink">Agent 底座</h2>
								<Badge tone={base.available ? "success" : "danger"} dot>
									{base.available ? `Pi v${base.version}` : "Pi 未就绪"}
								</Badge>
							</div>

							<Card padding="sm" className="flex flex-col gap-2.5">
								{!base.available && (
									<Banner tone="warn">
										{base.probeError ?? "未检测到 Pi CLI"} · 安装指引：
										<a
											href="https://pi.dev/"
											target="_blank"
											rel="noreferrer noopener"
											className="text-accent hover:underline ml-1"
										>
											pi.dev
										</a>
									</Banner>
								)}

								<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
									<div className="bg-sidebar border border-line rounded-md px-3 py-2 flex flex-col gap-0.5 min-w-0">
										<span className="text-micro font-semibold text-ink-muted">执行底座</span>
										<strong className="text-xs text-ink leading-snug break-words">{base.transport}</strong>
									</div>
									<div className="bg-sidebar border border-line rounded-md px-3 py-2 flex flex-col gap-0.5 min-w-0">
										<span className="text-micro font-semibold text-ink-muted">CLI / 宿主</span>
										<strong className="text-xs text-ink leading-snug break-words">
											{base.available ? `Pi ${base.version}` : "未就绪"} · Node {base.nodeVersion} (
											{base.platform})
										</strong>
									</div>
									<div className="bg-sidebar border border-line rounded-md px-3 py-2 flex flex-col gap-0.5 min-w-0">
										<span className="text-micro font-semibold text-ink-muted">会话模式</span>
										<strong className="text-xs text-ink leading-snug break-words">
											{base.sessionMode === "persisted" ? "v2 作用域（可续接）" : "--no-session"}
										</strong>
									</div>
									<div className="bg-sidebar border border-line rounded-md px-3 py-2 flex flex-col gap-0.5 min-w-0">
										<span className="text-micro font-semibold text-ink-muted">默认 cwd</span>
										<strong className="text-xs text-ink font-mono leading-snug break-all">
											{base.defaultCwd ?? "-"}
										</strong>
									</div>
									<div className="bg-sidebar border border-line rounded-md px-3 py-2 flex flex-col gap-0.5 min-w-0">
										<span className="text-micro font-semibold text-ink-muted">空闲看门狗</span>
										<strong className="text-xs text-ink leading-snug break-words">
											{base.envFlags.idleTimeoutMs === 0
												? "已关闭 (0)"
												: `${Math.round(base.envFlags.idleTimeoutMs / 1000)}s`}
										</strong>
									</div>
								</div>

								<SettingsDisclosure summary="运行边界">
									<p className="mt-0 mb-2 text-xs text-ink-muted leading-normal">
										对话在服务账号权限下运行，不是操作系统沙箱。个人版与团队版边界不同，当前实例已标注。
									</p>
									<div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
										{base.isolationModes.map((mode) => {
											const isCurrent = mode.usage === "当前实例";
											return (
												<div
													key={mode.id}
													className={cn(
														"px-2.5 py-2 rounded-sm border flex flex-col gap-1",
														isCurrent
															? "bg-accent-soft/40 border-accent-border"
															: "bg-sidebar border-line",
													)}
												>
													<div className="flex items-center gap-1.5 flex-wrap text-xs">
														<strong className="text-ink">{mode.label}</strong>
														{isCurrent ? (
															<Badge tone="accent" size="xs">
																当前
															</Badge>
														) : (
															<span className="text-ink-muted">对照</span>
														)}
													</div>
													<ul className="m-0 pl-4 text-xs text-ink-secondary leading-normal flex flex-col gap-0.5">
														<li>{mode.sessionStrategy}</li>
														<li>{mode.extensionsPolicy}</li>
														<li>{mode.toolsPolicy}</li>
													</ul>
												</div>
											);
										})}
									</div>
								</SettingsDisclosure>
							</Card>
						</section>
					)}

					{showExtensions && (
						<section className="flex flex-col gap-2.5" aria-label="扩展插件">
							<div className="flex items-center justify-between gap-3 flex-wrap">
								<p className="m-0 text-xs text-ink-muted">
									会话是否装配取决于 Main / 子代理与权限；以当前会话实际工具为准。
								</p>
								<Tabs
									variant="pill"
									size="sm"
									ariaLabel="扩展筛选"
									value={extFilter}
									onChange={(id) => setExtFilter(id as ExtensionFilter)}
									items={[
										{ id: "all", label: `全部 ${overview?.extensions.length ?? 0}` },
										{
											id: "active",
											label: `活跃 ${(summary?.activeCount ?? 0) + (summary?.conditionalCount ?? 0)}`,
										},
										{
											id: "operator",
											label: `外部 ${overview?.extensions.filter(isExternalExtension).length ?? 0}`,
										},
									]}
								/>
							</div>

							<div className="flex flex-col border border-line rounded-lg overflow-hidden bg-card">
								{filteredExtensions.length === 0 ? (
									<div className="px-3 py-6">
										<EmptyState
											compact
											title={
												extFilter === "operator" ? "没有可显示的外部扩展。" : "当前筛选条件下无扩展项。"
											}
										/>
									</div>
								) : (
									filteredExtensions.map((ext) => {
										const toolCount = ext.registeredTools.length;
										const hasDetail =
											Boolean(ext.entryPath) ||
											Boolean(ext.scopeSummary) ||
											Boolean(ext.error) ||
											(ext.id === "pi-builtin-mcp" && ext.declaredByRoles.length > 0) ||
											(ext.id === "pi-web-access" && isSuperAdmin);
										return (
											<details
												key={ext.id}
												className="group border-b border-line last:border-b-0 open:bg-subtle/40"
											>
												<summary className="list-none cursor-pointer select-none px-3 py-2.5 flex items-start gap-2 min-w-0">
													<span
														aria-hidden="true"
														className="mt-0.5 text-micro text-ink-muted shrink-0 group-open:rotate-90 transition-transform"
													>
														▸
													</span>
													<div className="min-w-0 flex-1 flex flex-col gap-1">
														<div className="flex items-center gap-1.5 flex-wrap min-w-0">
															<strong className="text-sm font-semibold text-ink truncate">
																{ext.name}
															</strong>
															<Badge tone={STATUS_BADGE_TONES[ext.status]} dot>
																{STATUS_LABELS[ext.status]}
															</Badge>
															{ext.fileStatus === "missing" && <Badge tone="danger">文件缺失</Badge>}
															<span className="text-micro text-ink-muted">
																{SOURCE_LABELS[ext.sourceKind]}
															</span>
														</div>
														<p className="m-0 text-xs text-ink-secondary truncate">{ext.description}</p>
														{toolCount > 0 && (
															<p className="m-0 font-mono text-micro text-ink-muted break-all">
																{ext.registeredTools.join(" · ")}
															</p>
														)}
													</div>
												</summary>
												{hasDetail && (
													<div className="px-3 pb-2.5 pl-7 flex flex-col gap-1.5 text-xs text-ink-secondary">
														{ext.scopeSummary && <p className="m-0 text-ink-muted">{ext.scopeSummary}</p>}
														{ext.entryPath && (
															<code
																className="font-mono text-micro text-ink-muted bg-subtle px-1.5 py-0.5 rounded-xs break-all w-fit max-w-full"
																title={ext.entryPath}
															>
																{ext.entryPath}
															</code>
														)}
														{ext.error && <div className="text-danger-text">{ext.error}</div>}
														{ext.id === "pi-builtin-mcp" && ext.declaredByRoles.length > 0 && (
															<span className="text-ink-muted">
																声明角色：{ext.declaredByRoles.join("、")}（仅声明，需运行期核查 ·{" "}
																<Button variant="inline" size="xs" onClick={onOpenTeam}>
																	查看团队
																</Button>
																）
															</span>
														)}
														{ext.id === "pi-web-access" && isSuperAdmin && (
															<WebAccessSettings
																base={base}
																envItems={(overview?.envCredentials ?? []).filter(
																	(item) => item.scope === "web_access",
																)}
																onRefresh={onRefresh}
																onOverviewChange={onOverviewChange}
																onNotice={onNotice}
																onError={onError}
															/>
														)}
													</div>
												)}
											</details>
										);
									})
								)}
							</div>
						</section>
					)}

					{showConfig && (
						<section className="flex flex-col gap-2.5" aria-label="运行配置">
							<p className="m-0 text-xs text-ink-muted">仅展示与本机实例相关的常用项；非默认覆写会额外出现。</p>
							{visibleRuntimeConfigItems.length === 0 ? (
								<EmptyState compact title="当前没有可展示的运行配置项。" />
							) : (
								<div className="border border-line rounded-lg overflow-hidden bg-card">
									{visibleRuntimeConfigItems.map((item) => (
										<div
											key={item.key}
											className="flex items-start justify-between gap-3 px-3 py-2.5 border-b border-line last:border-b-0 min-w-0"
										>
											<div className="flex flex-col gap-0.5 min-w-0">
												<span className="text-sm font-medium text-ink">{item.label}</span>
												<code className="font-mono text-micro text-ink-muted">{item.key}</code>
											</div>
											<div className="flex items-start justify-end gap-1.5 flex-wrap text-right text-xs text-ink flex-1 min-w-0">
												<strong className="min-w-0 max-w-full font-mono break-all font-medium">
													{item.value}
												</strong>
												{item.overridden && <Badge tone="accent">已覆写</Badge>}
											</div>
										</div>
									))}
								</div>
							)}
						</section>
					)}
					{showSkills && (
						<SkillsTrustPanel
							organizations={organizations}
							workspaces={workspaces}
							onNotice={onNotice}
							onError={onError}
						/>
					)}
					{showInsights && (
						<SessionInsightsPanel
							onOpenMatter={onOpenMatter}
							onOpenChat={onOpenChat}
							onStartMatterWithPrompt={onStartMatterWithPrompt}
						/>
					)}
					{showArchived && (
						<section className="flex flex-col gap-2.5" aria-label="已归档">
							<p className="m-0 text-xs text-ink-secondary">
								侧栏只显示进行中的 Project 与个人对话；在此恢复已归档项。
							</p>
							<ArchivedItemsPanel onNotice={onNotice} onError={onError} />
						</section>
					)}
				</div>
			) : showSkills ? (
				<div className="mt-4">
					<SkillsTrustPanel
						organizations={organizations}
						workspaces={workspaces}
						onNotice={onNotice}
						onError={onError}
					/>
				</div>
			) : showInsights ? (
				<div className="mt-4">
					<SessionInsightsPanel
						onOpenMatter={onOpenMatter}
						onOpenChat={onOpenChat}
						onStartMatterWithPrompt={onStartMatterWithPrompt}
					/>
				</div>
			) : showArchived ? (
				<div className="mt-4 flex flex-col gap-2.5">
					<p className="m-0 text-xs text-ink-secondary">
						侧栏只显示进行中的 Project 与个人对话；在此恢复已归档项。
					</p>
					<ArchivedItemsPanel onNotice={onNotice} onError={onError} />
				</div>
			) : null}
		</PageShell>
	);
}
