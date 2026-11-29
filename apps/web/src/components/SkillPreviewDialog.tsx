import {
	type ManagedSkillEntryDto,
	type PiNativeSkillDto,
	SKILL_TRUST_LEVEL_LABELS,
	type SkillTrustLevel,
} from "@pa/contracts/skill-trust";
import { useMemo, useState } from "react";
import { fetchManagedSkillDetail, fetchPiNativeSkillDetail } from "../api.ts";
import { MarkdownView } from "../MarkdownView.tsx";
import { Badge, Banner, Button, ModalDialog, Tabs } from "../primitives/index.ts";
import { cn } from "../utils/cn.ts";
import {
	formatPiSourceLabel,
	groupSkillPreviewFiles,
	type PreviewTarget,
	skillKey,
	splitFrontmatterForMarkdown,
	TRUST_BADGE_TONES,
	type UnifiedSkillPreviewDetail,
} from "./skillsTrustUtils.ts";

/** Owns the preview modal state (target, detail cache, file tab, markdown mode) for the Skills & Trust panel. */
export function useSkillPreview() {
	const [target, setTarget] = useState<PreviewTarget | null>(null);
	const [fileTab, setFileTab] = useState<string>("SKILL.md");
	const [mdMode, setMdMode] = useState<"rendered" | "raw">("rendered");
	const [detailsByKey, setDetailsByKey] = useState<Record<string, UnifiedSkillPreviewDetail>>({});
	const [loadingDetailKey, setLoadingDetailKey] = useState<string | null>(null);
	const [detailError, setDetailError] = useState<string | null>(null);

	const openManaged = async (skill: ManagedSkillEntryDto) => {
		const key = `managed:${skillKey(skill)}`;
		setTarget({ kind: "managed", key, skill });
		setFileTab("SKILL.md");
		setMdMode("rendered");
		setDetailError(null);
		if (detailsByKey[key]) return;
		setLoadingDetailKey(key);
		try {
			const { detail } = await fetchManagedSkillDetail({
				scope: skill.scope,
				scopeId: skill.scopeId,
				skillName: skill.name,
			});
			setDetailsByKey((prev) => ({
				...prev,
				[key]: {
					filePath: detail.filePath,
					content: detail.content,
					truncated: detail.truncated,
					files: detail.files ?? detail.scripts,
				},
			}));
		} catch (err: unknown) {
			setDetailError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoadingDetailKey(null);
		}
	};

	const openNative = async (skill: PiNativeSkillDto) => {
		const key = `native:${skill.source}:${skill.name}`;
		setTarget({ kind: "native", key, skill });
		setFileTab("SKILL.md");
		setMdMode("rendered");
		setDetailError(null);
		if (detailsByKey[key]) return;
		setLoadingDetailKey(key);
		try {
			const { detail } = await fetchPiNativeSkillDetail({
				name: skill.name,
				source: skill.source,
			});
			setDetailsByKey((prev) => ({
				...prev,
				[key]: {
					filePath: detail.filePath,
					content: detail.content,
					truncated: detail.truncated,
					files: detail.files,
				},
			}));
		} catch (err: unknown) {
			setDetailError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoadingDetailKey(null);
		}
	};

	const close = () => setTarget(null);

	// Keeps the open dialog's trustLevel in sync when the host updates trust from the list or the dialog footer.
	const syncTrustLevel = (key: string, trustLevel: SkillTrustLevel) => {
		setTarget((prev) =>
			prev?.kind === "managed" && skillKey(prev.skill) === key
				? { ...prev, skill: { ...prev.skill, trustLevel } }
				: prev,
		);
	};

	return {
		target,
		fileTab,
		mdMode,
		detail: target ? (detailsByKey[target.key] ?? null) : null,
		loading: target !== null && loadingDetailKey === target.key,
		error: detailError,
		openManaged,
		openNative,
		close,
		setFileTab,
		setMdMode,
		syncTrustLevel,
	};
}

export type SkillPreviewController = ReturnType<typeof useSkillPreview>;

interface SkillPreviewDialogProps {
	preview: SkillPreviewController;
	trustBusy: boolean;
	onSetTrust: (skill: ManagedSkillEntryDto, trustLevel: SkillTrustLevel) => void;
}

/** Floating preview modal for a managed or Pi-native skill: file tree + Markdown/raw content + trust actions. */
export function SkillPreviewDialog({ preview, trustBusy, onSetTrust }: SkillPreviewDialogProps) {
	const { target, detail } = preview;
	const activePreviewManaged = target?.kind === "managed" ? target.skill : null;
	const activePreviewFileGroups = useMemo(() => (detail ? groupSkillPreviewFiles(detail.files) : []), [detail]);
	const activeFileEntry = useMemo(() => {
		if (!detail) return null;
		if (preview.fileTab === "SKILL.md") {
			return {
				path: "SKILL.md",
				content: detail.content,
				truncated: detail.truncated,
			};
		}
		return detail.files.find((file) => file.path === preview.fileTab) ?? null;
	}, [detail, preview.fileTab]);
	const activeFileIsMarkdown = Boolean(activeFileEntry && /\.md$/i.test(activeFileEntry.path));

	return (
		<ModalDialog
			open={Boolean(target)}
			title={target ? target.skill.name : ""}
			subtitle={
				target
					? target.kind === "managed"
						? `${target.skill.scopeLabel} · ${target.skill.filePath}`
						: `${formatPiSourceLabel(target.skill.source)}${target.skill.filePath ? ` · ${target.skill.filePath}` : ""}`
					: undefined
			}
			size="lg"
			headerExtra={
				activePreviewManaged ? (
					<Badge tone={TRUST_BADGE_TONES[activePreviewManaged.trustLevel]} dot>
						{SKILL_TRUST_LEVEL_LABELS[activePreviewManaged.trustLevel]}
					</Badge>
				) : target?.kind === "native" ? (
					<Badge tone="neutral">只读预览</Badge>
				) : null
			}
			onClose={preview.close}
			footer={
				target ? (
					<>
						{activePreviewManaged?.canManage && activePreviewManaged.trustLevel !== "autonomous" && (
							<Button
								variant="primary"
								size="xs"
								disabled={trustBusy}
								onClick={() => onSetTrust(activePreviewManaged, "autonomous")}
							>
								升级为自主执行
							</Button>
						)}
						{activePreviewManaged?.canManage && activePreviewManaged.trustLevel !== "confirm" && (
							<Button
								variant="secondary"
								size="xs"
								disabled={trustBusy}
								onClick={() => onSetTrust(activePreviewManaged, "confirm")}
							>
								设为执行前确认
							</Button>
						)}
						{activePreviewManaged?.canManage && activePreviewManaged.trustLevel !== "disabled" && (
							<Button
								variant="inline"
								size="xs"
								disabled={trustBusy}
								onClick={() => onSetTrust(activePreviewManaged, "disabled")}
							>
								停用脚本
							</Button>
						)}
						<Button variant="secondary" size="xs" onClick={preview.close}>
							关闭
						</Button>
					</>
				) : undefined
			}
		>
			{preview.loading ? (
				<p className="m-0 text-xs text-ink-muted">正在读取 Skill 目录与文件内容…</p>
			) : preview.error ? (
				<Banner tone="danger">读取失败：{preview.error}</Banner>
			) : detail ? (
				<div className="grid grid-cols-1 md:grid-cols-[204px_minmax(0,1fr)] gap-3.5 items-start min-h-[360px]">
					<aside
						aria-label="Skill 目录文件"
						className="flex flex-col gap-2.5 pb-2.5 md:pb-0 md:pr-3 border-b md:border-b-0 md:border-r border-line max-h-[180px] md:max-h-[62vh] overflow-y-auto"
					>
						<div className="flex flex-col gap-0.5">
							<span className="text-micro font-semibold text-ink-muted px-1.5 py-0.5">入口定义</span>
							<button
								type="button"
								className={cn(
									"border-0 text-left px-2 py-1.5 rounded-sm text-xs cursor-pointer flex items-center min-w-0 transition-colors",
									preview.fileTab === "SKILL.md"
										? "bg-accent-soft text-accent font-semibold"
										: "bg-transparent text-ink-secondary hover:bg-subtle hover:text-ink",
								)}
								onClick={() => preview.setFileTab("SKILL.md")}
								title="SKILL.md"
							>
								<span className="truncate">SKILL.md</span>
							</button>
						</div>
						{activePreviewFileGroups.map(({ group, items }) => (
							<div key={group} className="flex flex-col gap-0.5">
								<span className="text-micro font-semibold text-ink-muted px-1.5 py-0.5">
									{group} ({items.length})
								</span>
								{items.map((file) => {
									const displayName = file.path.includes("/")
										? file.path.slice(file.path.indexOf("/") + 1)
										: file.path;
									return (
										<button
											key={file.path}
											type="button"
											className={cn(
												"border-0 text-left px-2 py-1.5 rounded-sm text-xs cursor-pointer flex items-center min-w-0 transition-colors",
												preview.fileTab === file.path
													? "bg-accent-soft text-accent font-semibold"
													: "bg-transparent text-ink-secondary hover:bg-subtle hover:text-ink",
											)}
											onClick={() => preview.setFileTab(file.path)}
											title={file.path}
										>
											<span className="truncate">{displayName}</span>
										</button>
									);
								})}
							</div>
						))}
					</aside>
					<div className="flex flex-col gap-2 min-w-0">
						<div className="flex items-center justify-between gap-2 flex-wrap pb-2 border-b border-line">
							<div className="flex items-center gap-2 flex-wrap">
								<code className="font-mono text-xs text-ink bg-subtle px-2 py-0.5 rounded-sm">
									{activeFileEntry?.path ?? preview.fileTab}
								</code>
								{activeFileEntry?.truncated && <Badge tone="warn">已截断至 64KB</Badge>}
							</div>
							{activeFileIsMarkdown && (
								<Tabs
									variant="pill"
									size="sm"
									ariaLabel="查看模式"
									value={preview.mdMode}
									onChange={(id) => preview.setMdMode(id as "rendered" | "raw")}
									items={[
										{ id: "rendered", label: "渲染" },
										{ id: "raw", label: "源码" },
									]}
								/>
							)}
						</div>
						<div className="max-h-[58vh] overflow-y-auto min-w-0">
							{activeFileIsMarkdown && preview.mdMode === "rendered" ? (
								(() => {
									const split = splitFrontmatterForMarkdown(activeFileEntry?.content ?? "");
									return (
										<div className="px-1.5 pb-3 text-sm leading-relaxed text-ink">
											{split.frontmatter && (
												<pre className="bg-sidebar border border-line rounded-md p-3 font-mono text-xs text-ink leading-relaxed max-h-[58vh] overflow-auto m-0 mb-3.5 whitespace-pre-wrap break-words">
													<code>{split.frontmatter}</code>
												</pre>
											)}
											<MarkdownView content={split.body} />
										</div>
									);
								})()
							) : (
								<pre className="bg-sidebar border border-line rounded-md p-3 font-mono text-xs text-ink leading-relaxed max-h-[58vh] overflow-auto m-0 whitespace-pre-wrap break-words">
									<code>{activeFileEntry?.content ?? ""}</code>
								</pre>
							)}
						</div>
					</div>
				</div>
			) : null}
		</ModalDialog>
	);
}
