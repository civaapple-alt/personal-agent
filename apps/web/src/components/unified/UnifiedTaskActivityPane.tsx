import type { BackgroundCommandDto, TaskRunArtifactDto, TaskRunStatus } from "@pa/contracts";
import type { SpaceDocumentMetaDto } from "@pa/contracts/space";
import { useMemo, useState } from "react";
import {
	fetchProjectBackgroundCommandOutput,
	type UnifiedBoardMemberDto,
	type UnifiedTaskRunDto,
} from "../../api/unified.ts";
import { Badge, Button } from "../../primitives/index.ts";
import { classifyToolBoundary, resolveSpaceDocForArtifact, triggerSourceLabel } from "./unified-links.ts";

interface UnifiedTaskActivityPaneProps {
	projectId: string;
	runs: UnifiedTaskRunDto[];
	boardMembers: UnifiedBoardMemberDto[];
	backgroundCommands: BackgroundCommandDto[];
	spaceDocs: SpaceDocumentMetaDto[];
	readOnly?: boolean;
	onSelectAgentTab: (instanceName: string) => void;
	onOpenSpaceDocTab: (doc: SpaceDocumentMetaDto) => void;
	onOpenSpacePane: () => void;
	onStopCommand?: (cmdId: string) => Promise<void> | void;
	onResumeInterruptedRun?: (runId: string) => Promise<void> | void;
}

interface StatusGroup {
	id: string;
	label: string;
	tone: "accent" | "info" | "success" | "danger";
	statuses: readonly TaskRunStatus[];
}

const STATUS_GROUPS: readonly StatusGroup[] = [
	{ id: "active", label: "进行中", tone: "accent", statuses: ["running", "waiting_human"] },
	{ id: "queued", label: "排队中", tone: "info", statuses: ["queued"] },
	{ id: "completed", label: "已完成", tone: "success", statuses: ["completed"] },
	{ id: "aborted", label: "异常 / 中断", tone: "danger", statuses: ["failed", "cancelled", "interrupted"] },
];

function summarizeRunTitle(run: UnifiedTaskRunDto): string {
	const explicit = run.title?.trim();
	if (explicit) return explicit;
	const firstLine = run.outputText
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	if (firstLine) return firstLine.length > 64 ? `${firstLine.slice(0, 64)}…` : firstLine;
	return run.instanceName === "main" ? "Main 对话回合" : `@${run.instanceName} 任务`;
}

/** Right-pane TaskRun activity feed grouped by status with @agent jump and clickable artifact chips (P-1010 S3). */
export function UnifiedTaskActivityPane({
	projectId,
	runs,
	boardMembers,
	backgroundCommands,
	spaceDocs,
	readOnly = false,
	onSelectAgentTab,
	onOpenSpaceDocTab,
	onOpenSpacePane,
	onStopCommand,
	onResumeInterruptedRun,
}: UnifiedTaskActivityPaneProps) {
	const runningBgCount = useMemo(
		() => backgroundCommands.filter((c) => c.status === "running").length,
		[backgroundCommands],
	);
	const [bgOpen, setBgOpen] = useState(true);
	const [expandedCmdId, setExpandedCmdId] = useState<string | null>(null);
	const [cmdOutputText, setCmdOutputText] = useState<string>("");
	const [cmdOutputLoading, setCmdOutputLoading] = useState(false);

	const handleToggleCmdOutput = async (cmdId: string) => {
		if (expandedCmdId === cmdId) {
			setExpandedCmdId(null);
			setCmdOutputText("");
			return;
		}
		setExpandedCmdId(cmdId);
		setCmdOutputLoading(true);
		try {
			const res = await fetchProjectBackgroundCommandOutput(projectId, cmdId, 8192);
			setCmdOutputText(res.output || "（暂无输出）");
		} catch (err: unknown) {
			setCmdOutputText(err instanceof Error ? err.message : String(err));
		} finally {
			setCmdOutputLoading(false);
		}
	};

	const groupedRuns = useMemo(() => {
		const sorted = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		return STATUS_GROUPS.map((group) => ({
			...group,
			items: sorted.filter((run) => group.statuses.includes(run.status)),
		})).filter((group) => group.items.length > 0);
	}, [runs]);

	const handleArtifactClick = (artifact: TaskRunArtifactDto) => {
		const matched = resolveSpaceDocForArtifact(artifact, spaceDocs);
		if (matched) {
			onOpenSpaceDocTab(matched);
			return;
		}
		if (artifact.kind === "space_doc") {
			onOpenSpacePane();
		}
	};

	return (
		<div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-4" data-testid="task-activity-pane">
			{backgroundCommands.length > 0 && (
				<section
					aria-label="后台长命令"
					className="rounded-md border border-line bg-stage p-2.5 flex flex-col gap-2"
				>
					<button
						type="button"
						aria-expanded={bgOpen}
						className="w-full border-0 bg-transparent p-0 flex items-center justify-between gap-1 text-xs font-semibold text-ink cursor-pointer"
						onClick={() => setBgOpen((v) => !v)}
					>
						<span className="inline-flex items-center gap-1">
							<span aria-hidden="true">{bgOpen ? "▾" : "▸"}</span>
							<span>后台长命令</span>
						</span>
						<Badge size="xs" tone={runningBgCount > 0 ? "accent" : "neutral"}>
							{runningBgCount > 0 ? `${runningBgCount} 运行中` : `${backgroundCommands.length}`}
						</Badge>
					</button>
					{bgOpen && (
						<div className="flex flex-col gap-1.5">
							<p className="text-micro text-ink-muted">后台命令不持有工作区写锁，可能与同仓任务并发写入。</p>
							{backgroundCommands.map((cmd) => (
								<div
									key={cmd.id}
									className="rounded-sm border border-line bg-surface px-2 py-1.5 flex flex-col gap-1"
								>
									<div className="flex items-center justify-between gap-1">
										<span className="text-micro font-mono text-ink truncate" title={cmd.command}>
											{cmd.command}
										</span>
										<Badge
											size="xs"
											tone={
												cmd.status === "running"
													? "accent"
													: cmd.status === "completed"
														? "success"
														: "danger"
											}
										>
											{cmd.status}
										</Badge>
									</div>
									<div className="flex items-center justify-between gap-1 text-micro text-ink-muted">
										<span>
											@{cmd.ownerInstanceName}
											{cmd.exitCode !== null ? ` · exit ${cmd.exitCode}` : ""}
											{cmd.outputTruncated ? " · 已截断" : ""}
										</span>
										<div className="flex items-center gap-1">
											<button
												type="button"
												className="border-0 bg-transparent p-0 text-micro text-accent hover:underline cursor-pointer"
												onClick={() => void handleToggleCmdOutput(cmd.id)}
											>
												{expandedCmdId === cmd.id ? "收起日志" : "日志"}
											</button>
											{cmd.status === "running" && !readOnly && onStopCommand && (
												<Button size="xs" variant="secondary" onClick={() => void onStopCommand(cmd.id)}>
													停止
												</Button>
											)}
										</div>
									</div>
									{expandedCmdId === cmd.id && (
										<pre className="m-0 max-h-[160px] overflow-auto rounded-sm bg-stage border border-line p-2 text-micro font-mono text-ink whitespace-pre-wrap break-words">
											{cmdOutputLoading ? "加载日志中…" : cmdOutputText}
										</pre>
									)}
								</div>
							))}
						</div>
					)}
				</section>
			)}
			<section className="flex flex-col gap-1.5" aria-label="子 Agent 实例">
				<div className="flex items-center justify-between">
					<h2 className="m-0 text-xs font-semibold text-ink">子 Agent 实例</h2>
					<Badge size="xs" tone="neutral">
						{boardMembers.length}
					</Badge>
				</div>
				{boardMembers.length === 0 ? (
					<p className="m-0 text-micro text-ink-muted">暂无子 Agent 实例</p>
				) : (
					boardMembers.map((member) => {
						const boundary = classifyToolBoundary(member.tools);
						return (
							<button
								key={member.instanceName}
								type="button"
								title={`tools: ${boundary.summary}`}
								className="w-full text-left rounded-md border border-line bg-stage px-2.5 py-2 flex flex-col gap-1 hover:border-accent-border cursor-pointer"
								onClick={() => onSelectAgentTab(member.instanceName)}
							>
								<div className="flex items-center justify-between gap-1">
									<strong className="text-xs text-ink">@{member.instanceName}</strong>
									<div className="flex items-center gap-1 shrink-0">
										<Badge size="xs" tone={boundary.writable ? "accent" : "info"}>
											{boundary.label}
										</Badge>
										<Badge size="xs" tone="neutral">
											{member.profileName}
										</Badge>
									</div>
								</div>
								<span className="text-micro text-ink-muted truncate font-mono">{boundary.summary}</span>
							</button>
						);
					})
				)}
			</section>

			<section className="flex flex-col gap-3" aria-label="任务动态">
				<div className="flex items-center justify-between">
					<h2 className="m-0 text-xs font-semibold text-ink">任务动态</h2>
					<Badge size="xs" tone="neutral">
						{runs.length}
					</Badge>
				</div>

				{groupedRuns.length === 0 ? (
					<p className="m-0 text-micro text-ink-muted">
						暂无任务动态。向 Main 下达任务或委派子 Agent 后，将在此按状态实时更新。
					</p>
				) : (
					groupedRuns.map((group) => (
						<div key={group.id} className="flex flex-col gap-1.5" data-testid={`task-group-${group.id}`}>
							<div className="flex items-center justify-between gap-1">
								<span className="text-micro font-semibold text-ink-secondary">{group.label}</span>
								<Badge size="xs" tone={group.tone}>
									{group.items.length}
								</Badge>
							</div>
							{group.items.map((run) => {
								const triggerLabel = triggerSourceLabel(run.triggerSource);
								const artifacts = run.artifacts ?? [];
								return (
									<div
										key={run.id}
										className="rounded-md border border-line bg-stage px-2.5 py-2 flex flex-col gap-1.5"
									>
										<div className="flex items-start justify-between gap-1.5">
											<div className="min-w-0 flex flex-col gap-0.5">
												<div className="flex items-center gap-1.5 flex-wrap">
													<button
														type="button"
														className="border-0 bg-transparent p-0 text-xs font-semibold text-accent hover:underline cursor-pointer"
														onClick={() => onSelectAgentTab(run.instanceName)}
													>
														{run.instanceName === "main" ? "Main" : `@${run.instanceName}`}
													</button>
													{triggerLabel && (
														<span className="text-micro text-ink-muted">{triggerLabel}</span>
													)}
												</div>
												<p className="m-0 text-xs text-ink break-words leading-snug">
													{summarizeRunTitle(run)}
												</p>
											</div>
											<div className="flex items-center gap-1 shrink-0">
												{run.status === "interrupted" && !readOnly && onResumeInterruptedRun && (
													<Button
														size="xs"
														variant="secondary"
														onClick={() => void onResumeInterruptedRun(run.id)}
													>
														带简报续接
													</Button>
												)}
												<Badge size="xs" tone={group.tone}>
													{run.status}
												</Badge>
											</div>
										</div>

										{artifacts.length > 0 && (
											<section className="flex items-center gap-1 flex-wrap pt-0.5" aria-label="任务成果">
												{artifacts.map((artifact, idx) => {
													const key = `${run.id}:art:${idx}:${artifact.label}`;
													if (artifact.kind === "url" && artifact.url) {
														return (
															<a
																key={key}
																href={artifact.url}
																target="_blank"
																rel="noopener noreferrer"
																className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2 py-0.5 text-micro text-accent hover:border-accent-border no-underline max-w-full truncate"
															>
																<span className="truncate">{artifact.label}</span>
															</a>
														);
													}
													const isSpace = artifact.kind === "space_doc" || Boolean(artifact.docId);
													if (isSpace) {
														return (
															<button
																key={key}
																type="button"
																title={artifact.path ?? artifact.label}
																className="inline-flex items-center gap-1 rounded-pill border border-accent-border bg-accent-soft px-2 py-0.5 text-micro text-accent hover:bg-hover cursor-pointer max-w-full truncate"
																onClick={() => handleArtifactClick(artifact)}
															>
																<span className="truncate">{artifact.label}</span>
															</button>
														);
													}
													return (
														<span
															key={key}
															title={artifact.path ?? artifact.label}
															className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2 py-0.5 text-micro text-ink-secondary font-mono max-w-full truncate"
														>
															<span className="truncate">{artifact.label}</span>
														</span>
													);
												})}
											</section>
										)}
									</div>
								);
							})}
						</div>
					))
				)}
			</section>
		</div>
	);
}
