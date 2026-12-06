import { isScratchWorkspace, type ModelSelection, type WorkspaceDto } from "@pa/contracts";
import { type RefObject, useEffect, useRef } from "react";
import type { ComposerFileAttachment, ComposerImageAttachment, PiNativeCommandDto } from "../../api/unified.ts";
import { shouldFoldPastedText } from "../../imageAttachments.ts";
import { Button } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { MatterModelControl } from "../ModelPicker.tsx";
import { describeCommandOrigin } from "../skillsTrustUtils.ts";
import type { SpaceDocRef } from "./space-doc-refs.ts";

interface SlashState {
	start: number;
	end: number;
	query: string;
}

interface UnifiedComposerDockProps {
	composerRef: RefObject<HTMLTextAreaElement | null>;
	fileInputRef: RefObject<HTMLInputElement | null>;
	canExecute: boolean;
	/** Non-Project specialist tab: view-only, no follow-up (overrides subagent steer copy). */
	lightweightViewOnly?: boolean;
	activeAgentTab: string;
	promptText: string;
	pendingImages: ComposerImageAttachment[];
	pendingFiles: ComposerFileAttachment[];
	/** Space docs referenced on send (pointers for `read_space`, not inlined content). */
	pendingSpaceDocs?: SpaceDocRef[];
	onRemoveSpaceDoc?: (id: string) => void;
	slashState: SlashState | null;
	slashIdx: number;
	slashLoading: boolean;
	filteredCommands: PiNativeCommandDto[];
	boundWorkspaces: WorkspaceDto[];
	/** Landing New Chat only: full workspace list for the anchor picker (includes scratch). */
	workspaceChoices?: WorkspaceDto[];
	/** Landing New Chat only: currently selected workspace id for the draft chat. */
	selectedWorkspaceId?: string | null;
	/** Landing New Chat only: change draft workspace before first send. */
	onChangeWorkspaceId?: (workspaceId: string) => void;
	isRunning: boolean;
	sending: boolean;
	/** Session-level Main model override; only rendered when Main tab is active. */
	modelSelection?: ModelSelection | null;
	platformDefaultModel?: ModelSelection | null;
	onChangeModelSelection?: (value: ModelSelection | null) => void | Promise<void>;
	onChangePromptText: (text: string) => void;
	onSyncSlashFromCursor: (text: string, cursor: number) => void;
	onSetSlashIdx: (updater: (prev: number) => number) => void;
	onCloseSlash: () => void;
	onInsertSlashCommand: (cmd: PiNativeCommandDto) => void;
	onAddAttachments: (files: FileList | File[]) => Promise<void> | void;
	onAddPastedText: (text: string) => void;
	onRemoveImage: (id: string) => void;
	onRemoveFile: (id: string) => void;
	onPreviewImage: (img: { src: string; alt: string }) => void;
	onPreviewFile: (file: {
		id: string;
		kind: "file" | "pasted_text";
		name: string;
		content: string;
		sizeBytes: number;
		lineCount: number;
		charCount: number;
	}) => void;
	onSend: () => Promise<void> | void;
	onAbort: () => Promise<void> | void;
}

/** Unified composer dock with `/` Pi native command menu, attachments, and WorkspaceFolder/branch anchor (P-1010 S3). */
export function UnifiedComposerDock({
	composerRef,
	fileInputRef,
	canExecute,
	lightweightViewOnly = false,
	activeAgentTab,
	promptText,
	pendingImages,
	pendingFiles,
	pendingSpaceDocs = [],
	onRemoveSpaceDoc,
	slashState,
	slashIdx,
	slashLoading,
	filteredCommands,
	boundWorkspaces,
	workspaceChoices,
	selectedWorkspaceId = null,
	onChangeWorkspaceId,
	isRunning,
	sending,
	modelSelection = null,
	platformDefaultModel = null,
	onChangeModelSelection,
	onChangePromptText,
	onSyncSlashFromCursor,
	onSetSlashIdx,
	onCloseSlash,
	onInsertSlashCommand,
	onAddAttachments,
	onAddPastedText,
	onRemoveImage,
	onRemoveFile,
	onPreviewImage,
	onPreviewFile,
	onSend,
	onAbort,
}: UnifiedComposerDockProps) {
	const workspaceSelectable = Boolean(workspaceChoices && onChangeWorkspaceId);
	const activeWorkspace =
		(workspaceSelectable ? workspaceChoices?.find((ws) => ws.id === selectedWorkspaceId) : null) ??
		boundWorkspaces[0] ??
		null;
	const activeSlashOptionRef = useRef<HTMLButtonElement | null>(null);

	useEffect(() => {
		if (!slashState) return;
		activeSlashOptionRef.current?.scrollIntoView({ block: "nearest" });
	}, [slashState, slashIdx, filteredCommands.length]);

	return (
		<div className="px-4 pb-3 pt-1 shrink-0">
			<section
				aria-label="统一对话输入区"
				className="relative rounded-xl border border-line bg-stage p-3 flex flex-col gap-2 shadow-sm"
				onDragOver={(e) => {
					if (canExecute && e.dataTransfer.types.includes("Files")) e.preventDefault();
				}}
				onDrop={(e) => {
					if (canExecute && e.dataTransfer.files?.length) {
						e.preventDefault();
						void onAddAttachments(e.dataTransfer.files);
					}
				}}
			>
				{!canExecute && (
					<output className="block m-0 text-xs text-ink-muted">
						当前为只读观察者（viewer），仅可浏览对话、资料空间与 Specs，无法发送指令或审批操作。
					</output>
				)}
				<input
					ref={fileInputRef}
					type="file"
					multiple
					aria-label="上传图片或文本附件"
					className="hidden"
					accept="image/*,.txt,.md,.json,.ts,.tsx,.js,.jsx,.mjs,.cjs,.css,.html,.xml,.yaml,.yml,.toml,.py,.go,.rs,.java,.sql,.sh,.csv,.log"
					onChange={(e) => {
						if (e.target.files?.length) {
							void onAddAttachments(e.target.files);
						}
						e.target.value = "";
					}}
				/>
				{(pendingImages.length > 0 || pendingFiles.length > 0 || pendingSpaceDocs.length > 0) && (
					<section className="flex items-center gap-1.5 flex-wrap" aria-label="待发送附件">
						{pendingImages.map((img) => (
							<div
								key={img.id}
								className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface pl-1 pr-1.5 py-0.5 text-micro text-ink"
							>
								<button
									type="button"
									className="border-0 bg-transparent p-0 inline-flex items-center gap-1 cursor-pointer text-ink"
									onClick={() => onPreviewImage({ src: img.previewUrl, alt: img.name })}
								>
									<img
										src={img.previewUrl}
										alt={img.name}
										className="w-5 h-5 rounded-sm object-cover shrink-0"
									/>
									<span className="max-w-[120px] truncate">{img.name}</span>
								</button>
								<button
									type="button"
									aria-label={`移除图片 ${img.name}`}
									className="border-0 bg-transparent p-0 text-ink-muted hover:text-danger-text cursor-pointer"
									onClick={() => onRemoveImage(img.id)}
								>
									×
								</button>
							</div>
						))}
						{pendingFiles.map((file) => (
							<div
								key={file.id}
								className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-0.5 text-micro text-ink"
							>
								<button
									type="button"
									className="border-0 bg-transparent p-0 inline-flex items-center gap-1 cursor-pointer text-ink"
									onClick={() =>
										onPreviewFile({
											id: file.id,
											kind: file.kind,
											name: file.name,
											content: file.content,
											sizeBytes: file.sizeBytes,
											lineCount: file.lineCount,
											charCount: file.charCount,
										})
									}
								>
									<span className="max-w-[140px] truncate font-mono">{file.name}</span>
									<span className="text-ink-muted">({file.lineCount} 行)</span>
								</button>
								<button
									type="button"
									aria-label={`移除文件 ${file.name}`}
									className="border-0 bg-transparent p-0 text-ink-muted hover:text-danger-text cursor-pointer"
									onClick={() => onRemoveFile(file.id)}
								>
									×
								</button>
							</div>
						))}
						{pendingSpaceDocs.map((doc) => (
							<div
								key={doc.id}
								title={doc.filePath}
								className="inline-flex items-center gap-1.5 rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 text-micro text-accent"
							>
								<span className="text-ink-muted">Space</span>
								<span className="max-w-[180px] truncate">{doc.title}</span>
								<button
									type="button"
									aria-label={`移除 Space 文档 ${doc.title}`}
									className="border-0 bg-transparent p-0 text-ink-muted hover:text-danger-text cursor-pointer"
									onClick={() => onRemoveSpaceDoc?.(doc.id)}
								>
									×
								</button>
							</div>
						))}
					</section>
				)}
				{slashState && (
					<div
						role="listbox"
						aria-label="Pi 原生命令"
						className="absolute left-0 right-0 bottom-[calc(100%+6px)] z-30 max-h-[220px] overflow-y-auto p-1.5 border border-line rounded-lg bg-stage shadow-lg flex flex-col gap-0.5"
					>
						{slashLoading && filteredCommands.length === 0 ? (
							<div className="px-2.5 py-1.5 text-xs text-ink-muted">正在加载 Pi 命令…</div>
						) : filteredCommands.length === 0 ? (
							<div className="px-2.5 py-1.5 text-xs text-ink-muted">无匹配的 Pi 命令</div>
						) : (
							filteredCommands.map((cmd, idx) => {
								const origin = describeCommandOrigin(cmd);
								const sourceLabel = cmd.filePath ? origin.label : cmd.source;
								const sourceTitle = cmd.filePath ? origin.title : cmd.source;
								return (
									<button
										key={`${cmd.source}:${cmd.name}`}
										ref={idx === slashIdx ? activeSlashOptionRef : undefined}
										type="button"
										role="option"
										aria-selected={idx === slashIdx}
										className={cn(
											"flex items-center justify-between gap-2 w-full border-0 rounded-sm px-2.5 py-1.5 text-xs text-left cursor-pointer",
											idx === slashIdx
												? "bg-info-bg text-info-text"
												: "bg-transparent text-ink hover:bg-hover",
										)}
										onMouseDown={(e) => e.preventDefault()}
										onClick={() => onInsertSlashCommand(cmd)}
									>
										<span className="truncate flex items-center gap-2">
											<strong className="font-mono">/{cmd.name}</strong>
											{cmd.description && (
												<span className="text-micro text-ink-muted truncate">{cmd.description}</span>
											)}
										</span>
										<span
											className="text-micro text-ink-muted shrink-0 max-w-[40%] truncate"
											title={sourceTitle}
										>
											{sourceLabel}
										</span>
									</button>
								);
							})
						)}
					</div>
				)}
				<textarea
					ref={composerRef}
					rows={2}
					disabled={!canExecute}
					aria-label="统一对话输入框"
					placeholder={
						lightweightViewOnly
							? "此子智能体不支持后续消息"
							: !canExecute
								? "只读观察者（viewer）无法发送消息…"
								: activeAgentTab === "main"
									? "向 Main Agent 下达任务，或输入 / 调用 Pi 原生 Skill 与命令…"
									: `直接向 @${activeAgentTab} 发言（运行中自动纠偏并回流 Main；空闲时直接追问）…`
					}
					className="w-full resize-none border-0 outline-none bg-transparent text-sm text-ink placeholder:text-ink-muted"
					value={promptText}
					onChange={(e) => {
						onChangePromptText(e.target.value);
						onSyncSlashFromCursor(e.target.value, e.currentTarget.selectionStart);
					}}
					onPaste={(e) => {
						const files = Array.from(e.clipboardData.files ?? []);
						if (files.length > 0) {
							e.preventDefault();
							void onAddAttachments(files);
							return;
						}
						const text = e.clipboardData.getData("text/plain");
						if (text && shouldFoldPastedText(text)) {
							e.preventDefault();
							onAddPastedText(text);
						}
					}}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (slashState && e.key === "Escape") {
							e.preventDefault();
							onCloseSlash();
							return;
						}
						if (slashState && filteredCommands.length > 0) {
							if (e.key === "ArrowDown") {
								e.preventDefault();
								onSetSlashIdx((i) => (i + 1) % filteredCommands.length);
								return;
							}
							if (e.key === "ArrowUp") {
								e.preventDefault();
								onSetSlashIdx((i) => (i - 1 + filteredCommands.length) % filteredCommands.length);
								return;
							}
							if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
								e.preventDefault();
								const picked = filteredCommands[slashIdx] ?? filteredCommands[0];
								if (picked) onInsertSlashCommand(picked);
								return;
							}
						}
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							void onSend();
						}
					}}
				/>
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<div className="flex items-center gap-2 min-w-0 flex-wrap">
						<Button
							size="xs"
							variant="secondary"
							disabled={!canExecute}
							title="上传图片或文本/代码文件"
							onClick={() => fileInputRef.current?.click()}
						>
							+ 附件
						</Button>
						{activeAgentTab === "main" && onChangeModelSelection && (
							<MatterModelControl
								label="模型"
								value={modelSelection}
								roleModel={platformDefaultModel}
								leadKnown={false}
								disabled={!canExecute}
								immediate
								onSave={onChangeModelSelection}
							/>
						)}
						{workspaceSelectable ? (
							<label className="inline-flex items-center gap-1 min-w-0 max-w-[280px]">
								<span className="sr-only">选择工作区</span>
								<select
									data-testid="workspace-anchor-select"
									className="max-w-full truncate rounded-pill border border-line bg-surface px-2 py-0.5 text-micro text-ink cursor-pointer"
									value={selectedWorkspaceId || activeWorkspace?.id || ""}
									disabled={!canExecute}
									title={activeWorkspace?.repoPath ?? "选择本次对话工作区"}
									onChange={(e) => onChangeWorkspaceId?.(e.target.value)}
								>
									{(workspaceChoices ?? []).map((ws) => (
										<option key={ws.id} value={ws.id}>
											{isScratchWorkspace(ws)
												? `${ws.name}（不代入项目）`
												: `${ws.name}${ws.defaultBranch ? ` :${ws.defaultBranch}` : ""}`}
										</option>
									))}
								</select>
							</label>
						) : (
							<span
								data-testid="workspace-anchor"
								title={
									activeWorkspace
										? boundWorkspaces
												.map((ws) => `${ws.name} (${ws.defaultBranch || "HEAD"}) · ${ws.repoPath}`)
												.join("\n")
										: "当前未绑定代码仓库，文件产出默认写入项目资料空间"
								}
								className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2 py-0.5 text-micro text-ink-secondary max-w-[260px] truncate"
							>
								{activeWorkspace ? (
									<>
										<span className="font-medium text-ink truncate">{activeWorkspace.name}</span>
										{!isScratchWorkspace(activeWorkspace) && activeWorkspace.defaultBranch && (
											<span className="font-mono text-ink-muted shrink-0">
												:{activeWorkspace.defaultBranch}
											</span>
										)}
										{boundWorkspaces.length > 1 && (
											<span className="text-accent shrink-0">+{boundWorkspaces.length - 1} 仓</span>
										)}
									</>
								) : (
									<span className="text-ink-muted">未绑定代码仓</span>
								)}
							</span>
						)}
						<span className="text-micro text-ink-muted hidden xl:inline">输入 / 呼出命令</span>
					</div>
					<div className="flex items-center gap-1.5">
						{isRunning && (
							<Button size="xs" variant="secondary" disabled={!canExecute} onClick={() => void onAbort()}>
								中止
							</Button>
						)}
						<Button
							size="xs"
							variant="primary"
							disabled={
								!canExecute ||
								sending ||
								(!promptText.trim() &&
									pendingImages.length === 0 &&
									pendingFiles.length === 0 &&
									pendingSpaceDocs.length === 0)
							}
							onClick={() => void onSend()}
						>
							{sending ? "发送中…" : "发送"}
						</Button>
					</div>
				</div>
			</section>
		</div>
	);
}
