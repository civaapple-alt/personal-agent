import type { ManagedSkillEntryDto, PiNativeSkillDto } from "@pa/contracts/skill-trust";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchManagedSkills, type OrganizationDto, type WorkspaceDto } from "../api.ts";
import { Badge, Banner, Button, Card, EmptyState, Input, SplitPane } from "../primitives/index.ts";
import { ManagedSkillCard } from "./ManagedSkillCard.tsx";
import { SkillPreviewDialog, useSkillPreview } from "./SkillPreviewDialog.tsx";
import { SkillsTrustNav } from "./SkillsTrustNav.tsx";
import {
	buildSkillsSourceCatalog,
	derivePiPackageRef,
	formatPiSourceLabel,
	getActiveHeading,
	isSelectionInCatalog,
	nativeSkillsForRepo,
	normalizeSkillPath,
	pickDefaultSelection,
	type SkillsNavSelection,
	selectionItemCount,
	skillKey,
} from "./skillsTrustUtils.ts";

interface SkillsTrustPanelProps {
	organizations?: OrganizationDto[];
	workspaces?: WorkspaceDto[];
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
}

/** Browse skills by origin: platform, workspace repos, PA bundled, Pi packages, host-user. */
export function SkillsTrustPanel({ organizations = [], workspaces = [] }: SkillsTrustPanelProps) {
	const [skills, setSkills] = useState<ManagedSkillEntryDto[]>([]);
	const [piNativeSkills, setPiNativeSkills] = useState<PiNativeSkillDto[]>([]);
	const [piNativeSkillsError, setPiNativeSkillsError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [selection, setSelection] = useState<SkillsNavSelection>({ kind: "platform_scope", scope: "personal" });
	const [searchQuery, setSearchQuery] = useState("");
	const preview = useSkillPreview();

	const load = useCallback(async (refresh = false) => {
		setLoading(true);
		setError(null);
		try {
			const res = await fetchManagedSkills({ refresh });
			setSkills(res.skills);
			setPiNativeSkills(res.piNativeSkills ?? []);
			setPiNativeSkillsError(res.piNativeSkillsError ?? null);
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load(false);
	}, [load]);

	const catalog = useMemo(
		() =>
			buildSkillsSourceCatalog({
				managed: skills,
				piNative: piNativeSkills,
				organizations,
				workspaces,
			}),
		[skills, piNativeSkills, organizations, workspaces],
	);

	useEffect(() => {
		setSelection((current) => {
			if (isSelectionInCatalog(current, catalog) && selectionItemCount(current, catalog) > 0) {
				return current;
			}
			return pickDefaultSelection(catalog);
		});
	}, [catalog]);

	const managedPathSet = useMemo(() => {
		const set = new Set<string>();
		for (const item of skills) set.add(normalizeSkillPath(item.filePath));
		return set;
	}, [skills]);

	const isNativeView =
		selection.kind === "pa_builtin" ||
		selection.kind === "pi_package" ||
		selection.kind === "host_user" ||
		selection.kind === "workspace_repo";

	const visibleManagedSkills = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		let pool: ManagedSkillEntryDto[] = [];
		if (selection.kind === "platform_scope") {
			pool = catalog.platformSkills.filter((item) => {
				if (item.scope !== selection.scope) return false;
				if (selection.scopeId !== undefined && item.scopeId !== selection.scopeId) return false;
				return true;
			});
		} else if (selection.kind === "workspace_repo") {
			pool = catalog.repoSkills.filter((item) => {
				const path = normalizeSkillPath(item.filePath);
				return path === selection.repoKey || path.startsWith(`${selection.repoKey}/`);
			});
		} else {
			return [];
		}
		if (!q) return pool;
		return pool.filter(
			(item) =>
				item.name.toLowerCase().includes(q) ||
				item.description.toLowerCase().includes(q) ||
				item.scopeLabel.toLowerCase().includes(q) ||
				item.scripts.some((s) => s.toLowerCase().includes(q)),
		);
	}, [catalog.platformSkills, catalog.repoSkills, selection, searchQuery]);

	const visibleNativeSkills = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		let pool: PiNativeSkillDto[] = [];
		if (selection.kind === "pa_builtin") {
			pool = catalog.builtinSkills.filter((item) => item.source === selection.source);
		} else if (selection.kind === "pi_package") {
			pool = catalog.packageSkills.filter((item) => derivePiPackageRef(item.filePath)?.id === selection.packageId);
		} else if (selection.kind === "host_user") {
			pool = selection.root === "agents" ? catalog.hostAgentsSkills : catalog.hostPiAgentSkills;
		} else if (selection.kind === "workspace_repo") {
			pool = nativeSkillsForRepo(piNativeSkills, selection.repoKey, managedPathSet);
		} else {
			return [];
		}
		if (!q) return pool;
		return pool.filter(
			(item) =>
				item.name.toLowerCase().includes(q) ||
				item.description.toLowerCase().includes(q) ||
				item.source.toLowerCase().includes(q),
		);
	}, [catalog, selection, searchQuery, piNativeSkills, managedPathSet]);

	const activeHeading = useMemo(() => getActiveHeading(selection, catalog), [selection, catalog]);

	const showMixedRepo =
		selection.kind === "workspace_repo" && (visibleManagedSkills.length > 0 || visibleNativeSkills.length > 0);

	return (
		<section className="flex flex-col gap-3">
			<div className="flex items-start justify-between gap-3 flex-wrap">
				<div className="min-w-0 flex-1">
					<h2 className="m-0 text-md font-semibold text-ink">技能浏览</h2>
					<p className="mt-1 mb-0 text-xs text-ink-muted leading-normal">
						按来源浏览：PA 平台托管、工作区仓库、PA 随包、本机 Pi 包与宿主机用户目录。点击技能可预览{" "}
						<code className="font-mono text-xs bg-subtle px-1 py-0.5 rounded-xs">SKILL.md</code>。
					</p>
				</div>
				<Button variant="secondary" size="xs" onClick={() => void load(true)} disabled={loading}>
					{loading ? "扫描中…" : "重新扫描"}
				</Button>
			</div>

			{error && <Banner tone="danger">读取 Skill 列表失败：{error}</Banner>}

			<SplitPane
				sidebar={<SkillsTrustNav selection={selection} onSelect={setSelection} catalog={catalog} />}
				sidebarWidth="240px"
			>
				<div className="flex flex-col gap-3 min-w-0">
					<div className="flex flex-col gap-2.5 pb-2.5 border-b border-line">
						<div>
							<h3 className="m-0 text-md font-semibold text-ink">{activeHeading.title}</h3>
							<p className="mt-0.5 mb-0 text-micro text-ink-muted leading-normal">{activeHeading.subtitle}</p>
						</div>
						<div className="flex items-center gap-2.5 flex-wrap">
							<Input
								type="search"
								size="sm"
								className="flex-1 min-w-[200px] max-w-[280px]"
								placeholder="搜索技能名称或描述…"
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
							/>
						</div>
					</div>

					{selection.kind === "workspace_repo" ? (
						<>
							{piNativeSkillsError && <Banner tone="danger">查询 Pi 原生技能失败：{piNativeSkillsError}</Banner>}
							{!loading && !showMixedRepo ? (
								<EmptyState compact title="该仓库下暂无 Skill" />
							) : (
								<div className="flex flex-col gap-2">
									{visibleManagedSkills.map((skill) => {
										const key = skillKey(skill);
										return (
											<ManagedSkillCard
												key={key}
												skill={skill}
												onOpenPreview={(target) => void preview.openManaged(target)}
											/>
										);
									})}
									{visibleNativeSkills.map((item) => (
										<NativeSkillCard
											key={`native:${item.source}:${item.name}:${item.filePath ?? ""}`}
											item={item}
											badgeLabel={derivePiPackageRef(item.filePath)?.shortLabel}
											onPreview={() => void preview.openNative(item)}
										/>
									))}
								</div>
							)}
						</>
					) : isNativeView ? (
						<>
							{piNativeSkillsError && <Banner tone="danger">查询 Pi 原生技能失败：{piNativeSkillsError}</Banner>}
							{!loading && !piNativeSkillsError && visibleNativeSkills.length === 0 ? (
								<EmptyState
									compact
									title={
										piNativeSkills.length === 0
											? "当前 Pi 运行环境未回报原生 Skill"
											: "没有匹配搜索条件的技能"
									}
									description={
										piNativeSkills.length === 0
											? "团队模式需设置 PA_LOCAL_PI_RESOURCES=1 才会加载宿主机 Pi 安装包。"
											: undefined
									}
								/>
							) : (
								<div className="flex flex-col gap-2">
									{visibleNativeSkills.map((item) => {
										const pkg = derivePiPackageRef(item.filePath);
										return (
											<NativeSkillCard
												key={`${item.source}:${item.name}:${item.filePath ?? ""}`}
												item={item}
												badgeLabel={
													selection.kind === "pi_package"
														? (pkg?.shortLabel ?? item.source)
														: selection.kind === "pa_builtin"
															? formatPiSourceLabel(item.source)
															: (pkg?.shortLabel ?? formatPiSourceLabel(item.source))
												}
												badgeTitle={pkg?.id ?? item.source}
												originLabel={
													item.source.startsWith("pa-builtin:")
														? "PA 随包"
														: item.origin === "package"
															? "Pi 包"
															: "用户级"
												}
												onPreview={() => void preview.openNative(item)}
											/>
										);
									})}
								</div>
							)}
						</>
					) : !loading && visibleManagedSkills.length === 0 ? (
						<EmptyState
							compact
							title="当前作用域暂无平台托管 Skill"
							description="完成可复用流程后，可请 Agent 提出创建或更新方案并沉淀到 .data/skills。"
						/>
					) : (
						<div className="flex flex-col gap-2">
							{visibleManagedSkills.map((skill) => {
								const key = skillKey(skill);
								return (
									<ManagedSkillCard
										key={key}
										skill={skill}
										onOpenPreview={(target) => void preview.openManaged(target)}
									/>
								);
							})}
						</div>
					)}
				</div>
			</SplitPane>

			<SkillPreviewDialog preview={preview} />
		</section>
	);
}

function NativeSkillCard({
	item,
	badgeLabel,
	badgeTitle,
	originLabel,
	onPreview,
}: {
	item: PiNativeSkillDto;
	badgeLabel?: string;
	badgeTitle?: string;
	originLabel?: string;
	onPreview: () => void;
}) {
	const label =
		badgeLabel ??
		(item.source.startsWith("pa-builtin:") ? undefined : item.source === "skill" ? undefined : item.source);
	const right =
		originLabel ??
		(item.source.startsWith("pa-builtin:") ? "PA 随包" : item.origin === "package" ? "Pi 包" : "用户级");

	return (
		<Card padding="sm" className="flex flex-col gap-1.5">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2 flex-wrap min-w-0">
					<strong className="text-sm font-semibold text-ink">{item.name}</strong>
					{label && (
						<Badge tone="neutral" title={badgeTitle}>
							{label}
						</Badge>
					)}
				</div>
				<span className="text-micro text-ink-muted">{right}</span>
			</div>
			{item.description && (
				<p className="m-0 text-xs text-ink-secondary line-clamp-2 leading-normal">{item.description}</p>
			)}
			<div className="flex items-center justify-between gap-3 mt-0.5">
				<span className="flex-1 min-w-0 font-mono text-micro text-ink-muted truncate" title={item.filePath ?? ""}>
					{item.filePath ?? ""}
				</span>
				{item.filePath && (
					<Button variant="secondary" size="xs" onClick={onPreview}>
						查看内容
					</Button>
				)}
			</div>
		</Card>
	);
}
