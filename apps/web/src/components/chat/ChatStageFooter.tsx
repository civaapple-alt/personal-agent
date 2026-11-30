import type { NextStepSuggestion } from "@pa/contracts/next-steps";
import type { ReactNode } from "react";
import { Badge, Button } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";

const NEXT_STEP_CHIP_BASE_CLASSES =
	"px-2.5 py-1 rounded-pill border bg-stage text-ink text-xs leading-snug cursor-pointer transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-45 disabled:pointer-events-none";

interface ChatStageFooterProps {
	archived: boolean;
	matterId?: string;
	nextSteps: NextStepSuggestion[];
	submitting: boolean;
	canSendQuickPrompt: boolean;
	clarification: ReactNode;
	composer: ReactNode;
	onRestore?: () => void;
	onNewMatter: () => void;
	onFillPrompt: (prompt: string) => void;
	onSendQuickPrompt: (prompt: string) => void;
}

export function ChatStageFooter(props: ChatStageFooterProps) {
	if (props.archived && props.matterId) {
		return (
			<div className="w-[min(760px,calc(100%-32px))] mx-auto mb-4 px-4 py-3 border border-line rounded-lg bg-subtle flex items-center justify-between gap-3 flex-wrap shrink-0">
				<div className="inline-flex items-center gap-2.5 text-xs text-ink-secondary">
					<Badge tone="neutral" size="sm">
						已归档
					</Badge>
					<span>该事项已归档，当前为只读状态，不能继续发送消息。</span>
				</div>
				<div className="inline-flex items-center gap-2 shrink-0">
					{props.onRestore && (
						<Button variant="primary" size="xs" className="rounded-pill" onClick={props.onRestore}>
							恢复事项
						</Button>
					)}
					<Button variant="secondary" size="xs" className="rounded-pill" onClick={props.onNewMatter}>
						+ 新建事项
					</Button>
				</div>
			</div>
		);
	}

	return (
		<>
			{props.clarification}
			{props.nextSteps.length > 0 && (
				<section
					className="flex items-center gap-2 flex-wrap max-w-[820px] w-full mx-auto mb-2 px-3"
					aria-label="建议的下一步"
				>
					<span className="text-micro font-semibold text-ink-muted whitespace-nowrap">下一步</span>
					<div className="flex items-center gap-1.5 flex-wrap">
						{props.nextSteps.map((item) => (
							<button
								key={item.prompt}
								type="button"
								className={cn(
									NEXT_STEP_CHIP_BASE_CLASSES,
									item.kind === "capture"
										? "border-success-border"
										: item.kind === "verify"
											? "border-observer-border"
											: "border-line",
								)}
								title={`${item.prompt}\n（点击直接发送，Shift+点击填入输入框编辑）`}
								disabled={props.submitting}
								onClick={(event) => {
									if (event.shiftKey || !props.canSendQuickPrompt) {
										props.onFillPrompt(item.prompt);
										return;
									}
									props.onSendQuickPrompt(item.prompt);
								}}
							>
								{item.label}
							</button>
						))}
					</div>
				</section>
			)}
			{props.composer}
		</>
	);
}
