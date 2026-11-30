import type { BoardPostSummaryDto, MatterCollaborationMode } from "../../api.ts";
import type { BoardStatusSummary } from "../../hooks/useMatterBoard.ts";
import { Button } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";

const BOARD_PILL_BASE_CLASSES =
	"inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill border text-xs font-semibold cursor-pointer shrink-0 transition-colors hover:border-accent hover:bg-accent-soft hover:text-accent";
const BOARD_PILL_TONES: Record<"working" | "blocked" | "idle", string> = {
	working: "border-accent-border bg-surface-accent text-accent",
	blocked: "border-warn-border bg-warn-bg text-warn-text",
	idle: "border-line bg-stage text-ink-secondary",
};
const BOARD_DOT_TONES: Record<"working" | "blocked" | "idle", string> = {
	working: "bg-accent",
	blocked: "bg-warn-text",
	idle: "bg-ink-muted",
};

interface ChatBoardStripProps {
	mode: MatterCollaborationMode;
	status: BoardStatusSummary;
	latestPost?: BoardPostSummaryDto | undefined;
	hasActivity: boolean;
	paneOpen: boolean;
	canSwitchMode: boolean;
	onTogglePane: (tab?: "board") => void;
	onSwitchMode: () => void;
}

export function ChatBoardStrip(props: ChatBoardStripProps) {
	const pillToneClass = props.paneOpen
		? "border-accent bg-accent-soft text-accent"
		: BOARD_PILL_TONES[props.mode === "board" ? props.status.tone : "idle"];
	const dotToneClass = BOARD_DOT_TONES[props.mode === "board" ? props.status.tone : "idle"];

	return (
		<section
			className="flex items-center justify-between gap-2.5 px-4 py-1.5 border-b border-line bg-subtle shrink-0 min-h-[38px]"
			aria-label="公告板协作状态"
		>
			<div className="flex items-center gap-2.5 min-w-0 flex-1">
				{props.hasActivity ? (
					<>
						<button
							type="button"
							className={cn(BOARD_PILL_BASE_CLASSES, pillToneClass)}
							aria-expanded={props.paneOpen}
							onClick={() => props.onTogglePane()}
						>
							<span className={cn("size-2 rounded-full shrink-0", dotToneClass)} aria-hidden="true" />
							<span>{props.mode === "board" ? props.status.label : "Lead · 协作记录"}</span>
						</button>
						{props.latestPost && (
							<button
								type="button"
								className="border-0 bg-transparent px-1 py-0.5 text-xs text-ink-secondary text-left truncate min-w-0 cursor-pointer hover:text-ink hover:underline"
								title="打开公告板查看最新交接"
								onClick={() => props.onTogglePane("board")}
							>
								#{props.latestPost.postNo} @{props.latestPost.authorId} · {props.latestPost.summary}
							</button>
						)}
					</>
				) : (
					<span className="text-xs text-ink-muted truncate">当前为轻量主责模式（Lead）</span>
				)}
			</div>
			<div className="flex items-center gap-2 shrink-0">
				{props.canSwitchMode && (
					<Button
						variant="inline"
						size="xs"
						title={
							props.mode === "board"
								? "保留已有看板交付与结论，切回轻量主责继续追问或微调"
								: "保留当前对话与资料空间文档，升级交由总控动态组建 Builder/Verifier 异步交付"
						}
						onClick={props.onSwitchMode}
					>
						{props.mode === "board" ? "切回轻量主责" : "升级为 Board 团队交付"}
					</Button>
				)}
				{(props.hasActivity || props.mode === "lead") && (
					<Button
						variant="secondary"
						size="xs"
						className={cn("rounded-pill", props.paneOpen && "border-accent bg-accent-soft text-accent")}
						aria-expanded={props.paneOpen}
						onClick={() => props.onTogglePane()}
					>
						{props.paneOpen ? "收起看板" : "打开看板"}
					</Button>
				)}
			</div>
		</section>
	);
}
