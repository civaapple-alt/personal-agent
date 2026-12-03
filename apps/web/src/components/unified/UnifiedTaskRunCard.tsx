import type { TaskRunArtifactDto } from "@pa/contracts";
import type { SpaceDocumentMetaDto } from "@pa/contracts/space";
import { type ReactNode, useMemo } from "react";
import type { UnifiedTaskRunDto } from "../../api/unified.ts";
import { Badge } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { RunToolCards } from "./RunToolCards.tsx";
import { resolveSpaceDocByRef, resolveSpaceDocForArtifact, triggerSourceLabel } from "./unified-links.ts";

interface UnifiedTaskRunCardProps {
	run: UnifiedTaskRunDto;
	onUseSuggestion: (value: string) => void;
	knownAgentNames: ReadonlySet<string>;
	spaceDocs: readonly SpaceDocumentMetaDto[];
	canExecute?: boolean;
	onSelectAgentTab: (instanceName: string) => void;
	onOpenSpaceDocTab: (doc: SpaceDocumentMetaDto) => void;
	onOpenSpacePane: () => void;
	onResumeInterruptedRun?: (runId: string) => Promise<void> | void;
}

/** Fixed Main aggregation title — not a user prompt bubble. */
export const MAIN_AGGREGATION_TITLE = "汇总子代理结果";

const INLINE_TOKEN_RE =
	/(`(?:main|agents\/[a-zA-Z0-9._-]+)\/(?:docs|artifacts)\/[^`\s]+`|(?:main|agents\/[a-zA-Z0-9._-]+)\/(?:docs|artifacts)\/[a-zA-Z0-9._/-]+|@[a-zA-Z0-9][a-zA-Z0-9._-]*)/g;

export function shouldShowUserPromptBubble(run: Pick<UnifiedTaskRunDto, "triggerSource" | "title">): boolean {
	if (run.triggerSource !== "user_main" && run.triggerSource !== "user_direct_subagent") return false;
	const title = run.title?.trim();
	if (!title || title === MAIN_AGGREGATION_TITLE) return false;
	return true;
}

/** Middle-pane chat turn: user prompt right bubble + assistant left body with Space chips. */
export function UnifiedTaskRunCard({
	run,
	onUseSuggestion,
	knownAgentNames,
	spaceDocs,
	canExecute = false,
	onSelectAgentTab,
	onOpenSpaceDocTab,
	onOpenSpacePane,
	onResumeInterruptedRun,
}: UnifiedTaskRunCardProps) {
	const triggerLabel = triggerSourceLabel(run.triggerSource);
	const artifacts = run.artifacts ?? [];
	const showUserBubble = shouldShowUserPromptBubble(run);
	const agentLabel = run.instanceName === "main" ? "Main" : `@${run.instanceName}`;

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
			const token = raw.startsWith("`") && raw.endsWith("`") ? raw.slice(1, -1) : raw;
			if (token.startsWith("@")) {
				const name = token.slice(1);
				if (knownAgentNames.has(name)) {
					nodes.push(
						<button
							key={`tok-${tokenSeq++}`}
							type="button"
							className="border-0 bg-transparent p-0 underline text-accent cursor-pointer font-inherit"
							onClick={() => onSelectAgentTab(name)}
						>
							{token}
						</button>,
					);
				} else {
					nodes.push(raw);
				}
			} else {
				const matched = resolveSpaceDocByRef(token, spaceDocs);
				if (matched) {
					nodes.push(
						<button
							key={`tok-${tokenSeq++}`}
							type="button"
							className="border-0 bg-transparent p-0 underline text-accent cursor-pointer font-inherit"
							onClick={() => onOpenSpaceDocTab(matched)}
						>
							{token}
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
		return nodes.length > 0 ? nodes : text;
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
		<div className="flex flex-col gap-2 w-full max-w-3xl mx-auto">
			{showUserBubble && (
				<div className="flex justify-end">
					<div className="max-w-[min(100%,36rem)] rounded-2xl bg-subtle px-3.5 py-2.5 text-sm text-ink leading-relaxed whitespace-pre-wrap break-words">
						{run.title}
					</div>
				</div>
			)}

			<div className="flex justify-start">
				<div className="max-w-[min(100%,42rem)] w-full flex flex-col gap-1.5 min-w-0">
					<div className="flex items-center gap-1.5 flex-wrap text-micro text-ink-muted">
						<span className="font-medium text-ink-secondary">{agentLabel}</span>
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
						{!showUserBubble && run.title && (
							<span className="truncate text-ink-muted" title={run.title}>
								{run.title}
							</span>
						)}
						{run.actualModel && (
							<span className="font-mono truncate">
								{run.actualModel.provider}/{run.actualModel.model}
								{run.actualModel.thinkingLevel ? ` (${run.actualModel.thinkingLevel})` : ""}
							</span>
						)}
						<div className="flex items-center gap-1 ml-auto shrink-0">
							{run.status === "interrupted" && canExecute && onResumeInterruptedRun && (
								<button
									type="button"
									className="border border-accent-border rounded-sm bg-accent-soft px-2 py-0.5 text-micro font-medium text-accent hover:bg-hover cursor-pointer"
									onClick={() => void onResumeInterruptedRun(run.id)}
								>
									带简报续接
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

					{run.errorMessage && <p className="m-0 text-xs text-danger-text">{run.errorMessage}</p>}

					<pre
						className={cn(
							"m-0 whitespace-pre-wrap break-words font-sans text-sm text-ink leading-relaxed",
							run.status === "running" && !run.outputText && "text-ink-muted",
						)}
					>
						{renderedOutput}
					</pre>

					{artifacts.length > 0 && (
						<section
							aria-label="自报成果汇总"
							className="rounded-md border border-line bg-surface px-2.5 py-2 flex flex-col gap-1.5"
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
												className="inline-flex items-center gap-1 rounded-pill border border-line bg-stage px-2 py-0.5 text-micro text-accent hover:border-accent-border no-underline"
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
											className="inline-flex items-center gap-1 rounded-pill border border-line bg-stage px-2 py-0.5 text-micro text-ink-secondary font-mono"
										>
											<span>{artifact.label}</span>
										</span>
									);
								})}
							</div>
						</section>
					)}

					{run.profileId === "builtin:reviewer" && (
						<p className="m-0 text-micro text-ink-muted">
							reviewer 可使用 bash，不具备操作系统级只读隔离；请结合审查报告判断。
						</p>
					)}
					<RunToolCards cards={run.toolCards ?? []} canExecute={canExecute} onUseSuggestion={onUseSuggestion} />
				</div>
			</div>
		</div>
	);
}
