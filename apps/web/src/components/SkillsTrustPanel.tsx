import type { ManagedSkillEntryDto, PiNativeSkillDto } from "@pa/contracts/skill-trust";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchManagedSkills, type OrganizationDto, type WorkspaceDto } from "../api.ts";
import { Badge, Banner, Button, Card, EmptyState, Input, SplitPane } from "../primitives/index.ts";
import { ManagedSkillCard } from "./ManagedSkillCard.tsx";
import { SkillPreviewDialog, useSkillPreview } from "./SkillPreviewDialog.tsx";
import { SkillsTrustNav } from "./SkillsTrustNav.tsx";
import {
	formatPiSourceLabel,
	type GroupedManagedSkills,
	getActiveHeading,
	type SkillsNavSelection,
	skillKey,
	stripScopePrefix,
} from "./skillsTrustUtils.ts";

interface SkillsTrustPanelProps {
	organizations?: OrganizationDto[];
	workspaces?: WorkspaceDto[];
	onNotice?: (message: string) => void;
	onError?: (message: string) => void;
}

/** Browse PA-scoped and Pi-discovered Skills. */
export function SkillsTrustPanel({ organizations = [], workspaces = [] }: SkillsTrustPanelProps) {
	const [skills, setSkills] = useState<ManagedSkillEntryDto[]>([]);
	const [piNativeSkills, setPiNativeSkills] = useState<PiNativeSkillDto[]>([]);
	const [piNativeSkillsError, setPiNativeSkillsError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [selection, setSelection] = useState<SkillsNavSelection>({ kind: "managed_all" });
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

	const groupedManaged = useMemo<GroupedManagedSkills>(() => {
		const wsMap = new Map<string, { scopeId: string; label: string; count: number }>();
		const orgMap = new Map<string, { scopeId: string; label: string; count: number }>();
		for (const ws of workspaces) {
			wsMap.set(ws.id, { scopeId: ws.id, label: ws.name, count: 0 });
		}
		for (const org of organizations) {
			orgMap.set(org.id, { scopeId: org.id, label: org.name, count: 0 });
		}
		let personalCount = 0;
		let globalCount = 0;
		for (const item of skills) {
			if (item.scope === "workspace") {
				const existing = wsMap.get(item.scopeId);
				if (existing) existing.count += 1;
				else
					wsMap.set(item.scopeId, {
						scopeId: item.scopeId,
						label: stripScopePrefix(item.scopeLabel),
						count: 1,
					});
			} else if (item.scope === "org") {
				const existing = orgMap.get(item.scopeId);
				if (existing) existing.count += 1;
				else
					orgMap.set(item.scopeId, { scopeId: item.scopeId, label: stripScopePrefix(item.scopeLabel), count: 1 });
			} else if (item.scope === "personal") {
				personalCount += 1;
			} else if (item.scope === "global") {
				globalCount += 1;
			}
		}
		return {
			workspaces: Array.from(wsMap.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
			orgs: Array.from(orgMap.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
			personalCount,
			globalCount,
		};
	}, [skills, organizations, workspaces]);

	const { builtinSkills, hostPiSkills } = useMemo(() => {
		const builtin: PiNativeSkillDto[] = [];
		const host: PiNativeSkillDto[] = [];
		for (const item of piNativeSkills) {
			if (item.source.startsWith("pa-builtin:")) builtin.push(item);
			else host.push(item);
		}
		return { builtinSkills: builtin, hostPiSkills: host };
	}, [piNativeSkills]);

	const builtinSources = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of builtinSkills) {
			counts.set(item.source, (counts.get(item.source) ?? 0) + 1);
		}
		return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
	}, [builtinSkills]);

	const piSources = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of hostPiSkills) {
			counts.set(item.source, (counts.get(item.source) ?? 0) + 1);
		}
		return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
	}, [hostPiSkills]);

	const isReadOnlyPiView =
		selection.kind === "builtin_all" ||
		selection.kind === "builtin_source" ||
		selection.kind === "pi_all" ||
		selection.kind === "pi_source";

	const visibleManagedSkills = useMemo(() => {
		if (isReadOnlyPiView) return [];
		const q = searchQuery.trim().toLowerCase();
		return skills.filter((item) => {
			if (selection.kind === "managed_scope") {
				if (item.scope !== selection.scope) return false;
				if (selection.scopeId !== undefined && item.scopeId !== selection.scopeId) return false;
			}
			if (!q) return true;
			return (
				item.name.toLowerCase().includes(q) ||
				item.description.toLowerCase().includes(q) ||
				item.scopeLabel.toLowerCase().includes(q) ||
				item.scripts.some((s) => s.toLowerCase().includes(q))
			);
		});
	}, [skills, selection, isReadOnlyPiView, searchQuery]);

	const visiblePiSkills = useMemo(() => {
		if (!isReadOnlyPiView) return [];
		const pool =
			selection.kind === "builtin_all" || selection.kind === "builtin_source" ? builtinSkills : hostPiSkills;
		const q = searchQuery.trim().toLowerCase();
		return pool.filter((item) => {
			if (selection.kind === "builtin_source" && item.source !== selection.source) return false;
			if (selection.kind === "pi_source" && item.source !== selection.source) return false;
			if (!q) return true;
			return (
				item.name.toLowerCase().includes(q) ||
				item.description.toLowerCase().includes(q) ||
				item.source.toLowerCase().includes(q)
			);
		});
	}, [builtinSkills, hostPiSkills, selection, isReadOnlyPiView, searchQuery]);

	const activeHeading = useMemo(() => getActiveHeading(selection, groupedManaged), [selection, groupedManaged]);

	return (
		<section className="flex flex-col gap-3">
			<div className="flex items-start justify-between gap-3 flex-wrap">
				<div className="min-w-0 flex-1">
					<h2 className="m-0 text-md font-semibold text-ink">技能浏览</h2>
					<p className="mt-1 mb-0 text-xs text-ink-muted leading-normal">
						左栏按 PA 作用域与 Pi 原生来源分栏浏览；所有 Skill 本体保存在磁盘，点击任意 PA 托管技能可浮窗预览{" "}
						<code className="font-mono text-xs bg-subtle px-1 py-0.5 rounded-xs">SKILL.md</code> 与脚本。
					</p>
				</div>
				<Button variant="secondary" size="xs" onClick={() => void load(true)} disabled={loading}>
					{loading ? "扫描中…" : "重新扫描"}
				</Button>
			</div>

			{error && <Banner tone="danger">读取 Skill 列表失败：{error}</Banner>}

			<SplitPane
				sidebar={
					<SkillsTrustNav
						selection={selection}
						onSelect={setSelection}
						managedCount={skills.length}
						groupedManaged={groupedManaged}
						builtinCount={builtinSkills.length}
						builtinSources={builtinSources}
						piNativeCount={hostPiSkills.length}
						piSources={piSources}
					/>
				}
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

					{isReadOnlyPiView ? (
						<>
							{piNativeSkillsError && <Banner tone="danger">查询 Pi 原生技能失败：{piNativeSkillsError}</Banner>}
							{!loading && !piNativeSkillsError && visiblePiSkills.length === 0 ? (
								<EmptyState
									compact
									title={
										piNativeSkills.length === 0
											? "当前 Pi 运行环境未回报原生 Skill"
											: "没有匹配搜索条件的 Pi 原生技能"
									}
									description={
										piNativeSkills.length === 0
											? "团队模式需设置 PA_LOCAL_PI_RESOURCES=1 才会加载宿主机 Pi 安装包。"
											: undefined
									}
								/>
							) : (
								<div className="flex flex-col gap-2">
									{visiblePiSkills.map((item) => (
										<Card key={`${item.source}:${item.name}`} padding="sm" className="flex flex-col gap-1.5">
											<div className="flex items-center justify-between gap-2 flex-wrap">
												<div className="flex items-center gap-2 flex-wrap min-w-0">
													<strong className="text-sm font-semibold text-ink">{item.name}</strong>
													<Badge tone="neutral">{formatPiSourceLabel(item.source)}</Badge>
												</div>
												<span className="text-micro text-ink-muted">
													{item.source.startsWith("pa-builtin:")
														? "PA 内置"
														: item.origin === "package"
															? "Pi 包"
															: "用户级"}
												</span>
											</div>
											{item.description && (
												<p className="m-0 text-xs text-ink-secondary line-clamp-2 leading-normal">
													{item.description}
												</p>
											)}
											<div className="flex items-center justify-between gap-3 mt-0.5">
												<span
													className="flex-1 min-w-0 font-mono text-micro text-ink-muted truncate"
													title={item.filePath ?? ""}
												>
													{item.filePath ?? ""}
												</span>
												{item.filePath && (
													<Button
														variant="secondary"
														size="xs"
														onClick={() => void preview.openNative(item)}
													>
														查看内容
													</Button>
												)}
											</div>
										</Card>
									))}
								</div>
							)}
						</>
					) : !loading && visibleManagedSkills.length === 0 ? (
						<EmptyState
							compact
							title="当前筛选条件下暂无已沉淀的 PA 托管 Skill"
							description={`完成可复用流程后，可请 Agent 提出创建或更新 Skill 的方案；也可以点击左栏「Pi 原生发现（只读）」查看宿主机 Pi 已发现的 ${piNativeSkills.length} 个技能。`}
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
