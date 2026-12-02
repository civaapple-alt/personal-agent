import type { TaskRunArtifactDto } from "@pa/contracts";
import type { SpaceDocumentMetaDto } from "@pa/contracts/space";
import { type ReactNode, useMemo } from "react";
import type { UnifiedTaskRunDto } from "../../api/unified.ts";
import { Badge } from "../../primitives/index.ts";
import { resolveSpaceDocByRef, resolveSpaceDocForArtifact, triggerSourceLabel } from "./unified-links.ts";

export interface UnifiedReviewEvidenceSummary {
	id: string;
	taskRunId: string;
	reviewerInstanceName: string;
	independenceStatus: "confirmed" | "unconfirmed";
	freshnessStatus: "fresh" | "stale";
	nonSandboxNotice: string;
	createdAt: string;
}

interface UnifiedTaskRunCardProps {
	run: UnifiedTaskRunDto;
	review?: UnifiedReviewEvidenceSummary;
	knownAgentNames: ReadonlySet<string>;
	spaceDocs: readonly SpaceDocumentMetaDto[];
	sharedSpaceId?: string | null;
	canExecute?: boolean;
	onSelectAgentTab: (instanceName: string) => void;
	onOpenSpaceDocTab: (doc: SpaceDocumentMetaDto) => void;
	onOpenSpacePane: () => void;
	onOpenSpace: (spaceId?: string) => void;
	onResumeInterruptedRun?: (runId: string) => Promise<void> | void;
}

const INLINE_TOKEN_RE =
	/(`(?:main|agents\/[a-zA-Z0-9._-]+)\/(?:docs|artifacts)\/[^`\s]+`|(?:main|agents\/[a-zA-Z0-9._-]+)\/(?:docs|artifacts)\/[a-zA-Z0-9._/-]+|@[a-zA-Z0-9][a-zA-Z0-9._-]*)/g;

/** Middle-pane TaskRun card with inline @agent & Space doc live links, self-reported artifact summary, and ReviewEvidence (P-1010 S3). */
export function UnifiedTaskRunCard({
	run,
	review,
	knownAgentNames,
	spaceDocs,
	sharedSpaceId,
	canExecute = false,
	onSelectAgentTab,
	onOpenSpaceDocTab,
	onOpenSpacePane,
	onOpenSpace,
	onResumeInterruptedRun,
}: UnifiedTaskRunCardProps) {
	const triggerLabel = triggerSourceLabel(run.triggerSource);
	const artifacts = run.artifacts ?? [];

	const renderedOutput = useMemo(() => {
		const text = run.outputText;
		if (!text) {
			return run.status === "running" ? "正在执行中…" : "（无正文输出）";
		}
		const nodes: ReactNode[] = [];
		let lastIndex = 0;
		let tokenSeq = 0;
		INLINE_TOKEN_RE.lastIndex = 0;
		for (const match of text.matchAll(INLINE_TOKEN_RE)) {
			const raw = match[0];
			const start = match.index ?? 0;
			if (start > lastIndex) {
				nodes.push(text.slice(lastIndex, start));
			}
			tokenSeq += 1;
			if (raw.startsWith("@")) {
				const agentName = raw.slice(1);
				if (knownAgentNames.has(agentName) && agentName !== "main") {
					nodes.push(
						<button
							key={`tok-${tokenSeq}`}
							type="button"
							className="inline-flex items-center rounded-pill border border-accent-border bg-accent-soft px-1.5 py-0 text-xs font-semibold text-accent hover:bg-hover cursor-pointer align-baseline mx-0.5"
							onClick={() => onSelectAgentTab(agentName)}
						>
							@{agentName}
						</button>,
					);
				} else {
					nodes.push(raw);
				}
			} else {
				const cleanedPath = raw.replace(/^`|`$/g, "");
				const matchedDoc = resolveSpaceDocByRef({ path: cleanedPath }, spaceDocs);
				if (matchedDoc) {
					nodes.push(
						<button
							key={`tok-${tokenSeq}`}
							type="button"
							title={`在右栏打开资料空间文档：${cleanedPath}`}
							className="inline-flex items-center rounded-pill border border-accent-border bg-accent-soft px-1.5 py-0 text-xs font-medium text-accent hover:bg-hover cursor-pointer align-baseline mx-0.5"
							onClick={() => onOpenSpaceDocTab(matchedDoc)}
						>
							{matchedDoc.title}
						</button>,
					);
				} else {
					nodes.push(raw);
				}
			}
			lastIndex = start + raw.length;
		}
		if (lastIndex < text.length) {
			nodes.push(text.slice(lastIndex));
		}
		return nodes;
	}, [run.outputText, run.status, knownAgentNames, spaceDocs, onSelectAgentTab, onOpenSpaceDocTab]);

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
		<article className="rounded-lg border border-line bg-surface p-3.5 flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5 flex-wrap min-w-0">
					<strong className="text-xs text-ink">
						{run.instanceName === "main" ? "Main Agent" : `@${run.instanceName}`}
					</strong>
					<Badge
						size="xs"
						tone={
							run.status === "completed"
								? "success"
								: run.status === "failed"
									? "danger"
									: run.status === "running"
										? "accent"
										: "neutral"
						}
					>
						{run.status}
					</Badge>
					{triggerLabel && (
						<Badge size="xs" tone="neutral">
							{triggerLabel}
						</Badge>
					)}
					{run.actualModel && (
						<Badge size="xs" tone="neutral">
							{run.actualModel.provider}/{run.actualModel.model}
							{run.actualModel.thinkingLevel ? ` (${run.actualModel.thinkingLevel})` : ""}
						</Badge>
					)}
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					{run.status === "interrupted" && canExecute && onResumeInterruptedRun && (
						<button
							type="button"
							className="border border-accent-border rounded-sm bg-accent-soft px-2 py-0.5 text-micro font-medium text-accent hover:bg-hover cursor-pointer"
							onClick={() => void onResumeInterruptedRun(run.id)}
						>
							带简报续接
						</button>
					)}
					{sharedSpaceId && (
						<button
							type="button"
							className="border border-line rounded-sm bg-stage px-1.5 py-0.5 text-micro text-accent hover:bg-accent-soft cursor-pointer"
							onClick={() => onOpenSpace(sharedSpaceId)}
						>
							Spaces
						</button>
					)}
					{run.instanceName !== "main" && (
						<button
							type="button"
							className="border border-line rounded-sm bg-stage px-1.5 py-0.5 text-micro text-ink-secondary hover:text-ink cursor-pointer"
							onClick={() => onSelectAgentTab(run.instanceName)}
						>
							@{run.instanceName}
						</button>
					)}
				</div>
			</div>

			{run.title && <p className="m-0 text-xs font-medium text-ink-secondary">{run.title}</p>}

			{run.errorMessage && <p className="m-0 text-xs text-danger-text">{run.errorMessage}</p>}

			<pre className="m-0 whitespace-pre-wrap break-words font-sans text-sm text-ink leading-relaxed">
				{renderedOutput}
			</pre>

			{artifacts.length > 0 && (
				<section
					aria-label="自报成果汇总"
					className="rounded-md border border-line bg-stage px-2.5 py-2 flex flex-col gap-1.5"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-micro font-semibold text-ink-secondary">自报成果汇总</span>
						<Badge size="xs" tone="neutral">
							{artifacts.length}
						</Badge>
					</div>
					<div className="flex items-center gap-1.5 flex-wrap">
						{artifacts.map((artifact, idx) => {
							const key = `${run.id}:card-art:${idx}:${artifact.label}`;
							if (artifact.kind === "url" && artifact.url) {
								return (
									<a
										key={key}
										href={artifact.url}
										target="_blank"
										rel="noopener noreferrer"
										className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2 py-0.5 text-micro text-accent hover:border-accent-border no-underline"
									>
										<span>{artifact.label}</span>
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
										className="inline-flex items-center gap-1 rounded-pill border border-accent-border bg-accent-soft px-2 py-0.5 text-micro text-accent hover:bg-hover cursor-pointer"
										onClick={() => handleArtifactClick(artifact)}
									>
										<span>{artifact.label}</span>
									</button>
								);
							}
							return (
								<span
									key={key}
									title={artifact.path ?? artifact.label}
									className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2 py-0.5 text-micro text-ink-secondary font-mono"
								>
									<span>{artifact.label}</span>
								</span>
							);
						})}
					</div>
				</section>
			)}

			{review && (
				<div className="text-micro text-ink-secondary bg-subtle rounded-sm px-2 py-1 flex items-center gap-2 flex-wrap">
					<span>独立审验：{review.independenceStatus}</span>
					<span>新鲜度：{review.freshnessStatus}</span>
					<span className="text-ink-muted">{review.nonSandboxNotice}</span>
				</div>
			)}
		</article>
	);
}
