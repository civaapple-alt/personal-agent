import type { MutableRefObject, RefObject } from "react";
import type { SpaceDocumentMetaDto } from "../../api/space.ts";
import type { UnifiedBoardMemberDto } from "../../api/unified.ts";
import { Banner } from "../../primitives/index.ts";
import type { TranscriptItem } from "./pending-prompts.ts";
import { UnifiedTaskRunCard, UserPromptBubble } from "./UnifiedTaskRunCard.tsx";
import { classifyToolBoundary } from "./unified-links.ts";

interface UnifiedTranscriptProps {
	transcriptRef: RefObject<HTMLDivElement | null>;
	followTranscriptRef: MutableRefObject<boolean>;
	isProject: boolean;
	activeAgentTab: string;
	activeSubagentMember: UnifiedBoardMemberDto | null;
	transcriptItems: TranscriptItem[];
	knownAgentNames: ReadonlySet<string>;
	spaceDocs: readonly SpaceDocumentMetaDto[];
	canExecute: boolean;
	onSelectAgentTab: (name: string) => void;
	onUseSuggestion: (value: string) => void;
	onOpenSpaceDocTab: (doc: SpaceDocumentMetaDto) => void;
	onOpenSpacePane: () => void;
	onResumeInterruptedRun?: (runId: string) => Promise<void> | void;
}

/** Middle-pane run stream: direct-subagent banner plus merged pending prompts and TaskRun cards. */
export function UnifiedTranscript({
	transcriptRef,
	followTranscriptRef,
	isProject,
	activeAgentTab,
	activeSubagentMember,
	transcriptItems,
	knownAgentNames,
	spaceDocs,
	canExecute,
	onSelectAgentTab,
	onUseSuggestion,
	onOpenSpaceDocTab,
	onOpenSpacePane,
	onResumeInterruptedRun,
}: UnifiedTranscriptProps) {
	const backToMain = (
		<button
			type="button"
			className="border-0 bg-transparent p-0 underline text-accent cursor-pointer"
			onClick={() => onSelectAgentTab("main")}
		>
			Main
		</button>
	);
	return (
		<div
			ref={transcriptRef}
			onScroll={(e) => {
				const el = e.currentTarget;
				followTranscriptRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
			}}
			className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3"
		>
			{activeAgentTab !== "main" && (
				<Banner tone="info">
					<div className="flex items-center justify-between gap-2 flex-wrap">
						{isProject ? (
							<span>
								当前与子 Agent <strong>@{activeAgentTab}</strong> 直连：运行中发送将自动纠偏（steer）并合并回流{" "}
								{backToMain}
								；空闲时为直接追问（不回传 Main）。
							</span>
						) : (
							<span>
								轻量子代理 <strong>@{activeAgentTab}</strong> 只读查看（不支持后续消息）。回 {backToMain}{" "}
								继续派工或收口。
							</span>
						)}
						{activeSubagentMember && (
							<span className="text-micro font-mono text-ink-secondary">
								{activeSubagentMember.profileName} · {classifyToolBoundary(activeSubagentMember.tools).label}（
								{classifyToolBoundary(activeSubagentMember.tools).summary}）
							</span>
						)}
					</div>
				</Banner>
			)}

			{transcriptItems.length === 0 ? (
				<div className="py-10 text-center text-xs text-ink-muted">
					{activeAgentTab === "main"
						? "暂无运行记录。在下方输入指令（或输入 / 调用 Pi 原生 Skill 与命令）。"
						: `@${activeAgentTab} 暂无 TaskRun 记录。`}
				</div>
			) : (
				transcriptItems.map((item) =>
					item.kind === "prompt" ? (
						<div key={item.prompt.id} className="w-full max-w-3xl mx-auto">
							<UserPromptBubble
								text={item.prompt.text}
								note={item.prompt.steered ? "已投递纠偏" : undefined}
								spaceDocs={spaceDocs}
								onOpenSpaceDoc={onOpenSpaceDocTab}
							/>
						</div>
					) : (
						<UnifiedTaskRunCard
							key={item.run.id}
							run={item.run}
							knownAgentNames={knownAgentNames}
							spaceDocs={spaceDocs}
							canExecute={canExecute}
							onSelectAgentTab={onSelectAgentTab}
							onUseSuggestion={onUseSuggestion}
							onOpenSpaceDocTab={onOpenSpaceDocTab}
							onOpenSpacePane={onOpenSpacePane}
							onResumeInterruptedRun={onResumeInterruptedRun}
							showAssignment={activeAgentTab !== "main"}
						/>
					),
				)
			)}
		</div>
	);
}
