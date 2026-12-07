import type { TaskRunArtifactDto } from "@pa/contracts";
import type { SpaceDocumentMetaDto } from "@pa/contracts/space";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { UnifiedTaskRunDto } from "../../api/unified.ts";
import { writeTextToClipboard } from "../../clipboard.ts";
import { MarkdownView } from "../../MarkdownView.tsx";
import { Badge, CompactAge } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { formatRunDuration } from "../../utils/formatters.ts";
import { AskUserQuestionRecord } from "./AskUserQuestionRecord.tsx";
import { RunToolCards } from "./RunToolCards.tsx";
import { splitPromptSpaceDocs } from "./space-doc-refs.ts";
import { resolveSpaceDocForArtifact, triggerSourceLabel } from "./unified-links.ts";
import {
	copyableAgentReply,
	shouldShowUserPromptBubble,
	splitByAskCards,
	subagentAssignment,
} from "./unified-task-run-card.ts";

export { MAIN_AGGREGATION_TITLE, shouldShowUserPromptBubble } from "./unified-task-run-card.ts";

interface UserPromptBubbleProps {
	text: string;
	note?: string;
	/** Send time, revealed below the bubble on hover. */
	sentAt?: string;
	/** Resolves referenced Space docs to open them; unresolved references render inert. */
	spaceDocs?: readonly SpaceDocumentMetaDto[];
	onOpenSpaceDoc?: (doc: SpaceDocumentMetaDto) => void;
}

export function UserPromptBubble({ text, note, sentAt, spaceDocs = [], onOpenSpaceDoc }: UserPromptBubbleProps) {
	const { body, refs } = splitPromptSpaceDocs(text);
	return (
		<div className="group flex flex-col items-end gap-1">
			<div className="max-w-[min(100%,36rem)] rounded-2xl bg-subtle px-3.5 py-2.5 text-sm text-ink leading-relaxed whitespace-pre-wrap break-words flex flex-col gap-2">
				{body && <span>{body}</span>}
				{refs.length > 0 && (
					<fieldset
						className="border-0 p-0 m-0 min-w-0 flex flex-wrap gap-1 whitespace-normal"
						aria-label="引用的 Space 文档"
					>
						{refs.map((ref) => {
							const doc = spaceDocs.find((d) => d.id === ref.id);
							return doc && onOpenSpaceDoc ? (
								<button
									key={ref.id}
									type="button"
									title={ref.filePath}
									className="inline-flex items-center gap-1 rounded-pill border border-accent-border bg-accent-soft px-2 py-0.5 text-micro text-accent hover:bg-hover cursor-pointer"
									onClick={() => onOpenSpaceDoc(doc)}
								>
									{ref.title}
								</button>
							) : (
								<span
									key={ref.id}
									title={ref.filePath}
									className="inline-flex items-center gap-1 rounded-pill border border-line bg-stage px-2 py-0.5 text-micro text-ink-secondary"
								>
									{ref.title}
								</span>
							);
						})}
					</fieldset>
				)}
			</div>
			{note && <span className="text-micro text-ink-muted">{note}</span>}
			{sentAt && (
				<CompactAge
					iso={sentAt}
					suffix="前"
					className="text-micro text-ink-muted opacity-0 transition-opacity group-hover:opacity-100"
				/>
			)}
		</div>
	);
}

function CopyIcon() {
	return (
		<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
			<rect x="5.25" y="5.25" width="7.5" height="7.5" rx="1.25" stroke="currentColor" strokeWidth="1.4" />
			<path
				d="M10.75 5.25V3.9c0-.5-.4-.9-.9-.9H3.9c-.5 0-.9.4-.9.9v5.95c0 .5.4.9.9.9h1.35"
				stroke="currentColor"
				strokeWidth="1.4"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

function CheckIcon() {
	return (
		<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
			<path
				d="M3.5 8.25 6.4 11.2 12.5 4.8"
				stroke="currentColor"
				strokeWidth="1.6"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** Copies one finished reply. Confirms inline so a long body is not echoed into a banner. */
function CopyReplyButton({ text }: { text: string }) {
	const [phase, setPhase] = useState<"idle" | "copied" | "failed">("idle");
	const timerRef = useRef<number | null>(null);

	useEffect(
		() => () => {
			if (timerRef.current !== null) window.clearTimeout(timerRef.current);
		},
		[],
	);

	const label = phase === "copied" ? "已复制" : phase === "failed" ? "无法复制" : "复制回复";

	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			aria-live="polite"
			className={cn(
				"self-start inline-flex items-center gap-1 h-6 px-1 rounded-xs border-0 bg-transparent text-micro cursor-pointer",
				"hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
				phase === "copied"
					? "text-success-text"
					: phase === "failed"
						? "text-danger-text"
						: "text-ink-muted hover:text-ink",
			)}
			onClick={() => {
				void (async () => {
					const ok = await writeTextToClipboard(text);
					setPhase(ok ? "copied" : "failed");
					if (timerRef.current !== null) window.clearTimeout(timerRef.current);
					timerRef.current = window.setTimeout(() => {
						setPhase("idle");
						timerRef.current = null;
					}, 1800);
				})();
			}}
		>
			{phase === "copied" ? <CheckIcon /> : <CopyIcon />}
			{phase !== "idle" && <span>{label}</span>}
		</button>
	);
}

/** Three lines by default. The toggle appears only when the text is taller than that. */
function ClampedAssignment({ label, children }: { label: string; children: ReactNode }) {
	const bodyRef = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [overflows, setOverflows] = useState(false);

	useLayoutEffect(() => {
		const el = bodyRef.current;
		if (!el || open) return;
		setOverflows(el.scrollHeight > el.clientHeight + 1);
	}, [open, children]);

	return (
		<div>
			<span className="block text-micro text-ink-muted">{label}</span>
			<div ref={bodyRef} className={cn("text-sm text-ink leading-relaxed break-words", !open && "line-clamp-3")}>
				{children}
			</div>
			{overflows && (
				<button
					type="button"
					className="mt-0.5 border-0 bg-transparent p-0 text-micro text-accent hover:underline cursor-pointer"
					aria-expanded={open}
					onClick={() => setOpen((value) => !value)}
				>
					{open ? "收起" : "展开"}
				</button>
			)}
		</div>
	);
}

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
	/** Subagent tab: show the role line and the full assignment above the reply. */
	showAssignment?: boolean;
}

/** Middle-pane chat turn: user prompt right bubble + assistant left Markdown body with Space chips. */
export function UnifiedTaskRunCard({
	run,
	onUseSuggestion,
	knownAgentNames: _knownAgentNames,
	spaceDocs,
	canExecute = false,
	onSelectAgentTab,
	onOpenSpaceDocTab,
	onOpenSpacePane,
	onResumeInterruptedRun,
	showAssignment = false,
}: UnifiedTaskRunCardProps) {
	void _knownAgentNames;
	const triggerLabel = triggerSourceLabel(run.triggerSource);
	const artifacts = run.artifacts ?? [];
	const showUserBubble = shouldShowUserPromptBubble(run);
	const agentLabel = run.instanceName === "main" ? "Main" : `@${run.instanceName}`;
	const duration = run.status === "running" ? null : formatRunDuration(run.startedAt, run.endedAt);
	const outputText = run.outputText.trim();
	const replyToCopy = copyableAgentReply({ status: run.status, outputText, toolCards: run.toolCards });
	const assignment = showAssignment ? subagentAssignment(run) : null;
	const askCards = (run.toolCards ?? []).filter((card) => card.toolName === "ask_user_question");
	const otherCards = (run.toolCards ?? []).filter((card) => card.toolName !== "ask_user_question");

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
				<UserPromptBubble
					text={run.promptText || run.title || ""}
					sentAt={run.createdAt}
					spaceDocs={spaceDocs}
					onOpenSpaceDoc={onOpenSpaceDocTab}
				/>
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
						{duration && (
							<span className="tabular-nums" title="运行用时">
								用时 {duration}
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

					{assignment && (assignment.description || assignment.task) && (
						<div className="rounded-lg border border-line bg-surface px-3 py-2 flex flex-col gap-2">
							{assignment.description && (
								<ClampedAssignment label="角色">{assignment.description}</ClampedAssignment>
							)}
							{assignment.task && (
								<ClampedAssignment label="任务">
									<span className="whitespace-pre-wrap">{assignment.task}</span>
								</ClampedAssignment>
							)}
						</div>
					)}

					{run.errorMessage && <p className="m-0 text-xs text-danger-text">{run.errorMessage}</p>}

					{outputText || askCards.length > 0 ? (
						splitByAskCards(run.outputText, askCards).map((segment) =>
							segment.kind === "text" ? (
								<div key={`text:${segment.start}`} className="text-sm text-ink leading-relaxed">
									<MarkdownView content={segment.text} />
								</div>
							) : (
								<AskUserQuestionRecord key={segment.card.toolCallId} card={segment.card} />
							),
						)
					) : (
						<p className="m-0 text-sm text-ink-muted">
							{run.status === "running" ? "正在执行中…" : "（无正文输出）"}
						</p>
					)}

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
					<RunToolCards cards={otherCards} canExecute={canExecute} onUseSuggestion={onUseSuggestion} />
					{replyToCopy && <CopyReplyButton text={replyToCopy} />}
				</div>
			</div>
		</div>
	);
}
