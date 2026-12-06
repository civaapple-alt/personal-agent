import { useState } from "react";
import type { PendingDialogDto } from "../../api.ts";
import { respondToDialog } from "../../api.ts";
import { MarkdownView } from "../../MarkdownView.tsx";
import { Button, Card, Input } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import { ASK_OTHER_CHOICE, ASK_SKIP_CHOICE, askSelectLayout } from "./ask-dialog-options.ts";

const LONG_OPTION_CHARS = 24;

const LONG_OPTION_VARIANTS = {
	primary: "bg-cta text-stage border-transparent hover:opacity-90",
	secondary: "bg-stage text-ink border-line hover:bg-hover hover:border-line-strong",
	danger: "bg-danger-bg text-danger-text border-danger-border hover:brightness-95",
} as const;

export function DialogApprovalCard(p: {
	dlg: PendingDialogDto;
	canRespond: boolean;
	dialogInput: string;
	onChangeInput: (val: string) => void;
	onClearInput: () => void;
}) {
	const { dlg } = p;
	const [collapsed, setCollapsed] = useState(false);
	const title = dlg.request.title.trim();
	const headingEnd = title.indexOf("\n");
	const heading = headingEnd < 0 ? title : title.slice(0, headingEnd).trim();
	const restLines = headingEnd < 0 ? [] : title.slice(headingEnd + 1).split("\n");
	const commandLine = restLines.find((line) => line.startsWith("命令："));
	const commandText = commandLine ? commandLine.slice("命令：".length).trim() : null;
	const body = [restLines.filter((line) => line !== commandLine).join("\n"), dlg.request.message ?? ""]
		.map((part) => part.trim())
		.filter((part) => part.length > 0)
		.join("\n\n");
	const askLayout = dlg.request.method === "select" ? askSelectLayout(dlg.request.options) : null;
	const submitOther = () => {
		const text = p.dialogInput.trim();
		if (!text) return;
		void respondToDialog(dlg.id, { value: ASK_OTHER_CHOICE, followUpInput: text });
		p.onClearInput();
	};
	const selectVariant = (opt: string): keyof typeof LONG_OPTION_VARIANTS =>
		opt.includes("信任") || opt.includes("自主执行")
			? "primary"
			: opt.includes("拒绝") || opt.includes("取消")
				? "danger"
				: "secondary";
	const header = (
		<div className="flex items-start gap-2 mb-1.5">
			<div className="min-w-0 flex-1">
				<div className="text-xs text-ink-muted">需要你确认 · 来自【{dlg.memberName}】</div>
				<h3 className="mt-1 mb-0 text-md font-semibold leading-snug text-ink">{heading}</h3>
			</div>
			<Button variant="ghost" size="xs" aria-expanded={true} onClick={() => setCollapsed(true)}>
				收起
			</Button>
		</div>
	);
	if (collapsed) {
		return (
			<button
				type="button"
				aria-expanded={false}
				aria-label={`展开问题：${heading}`}
				title={`${heading} · 来自【${dlg.memberName}】`}
				className="self-start inline-flex items-center gap-1.5 rounded-pill border border-accent-border bg-surface px-2.5 py-1 text-xs font-medium text-accent shadow-lg hover:bg-accent-soft cursor-pointer"
				onClick={() => setCollapsed(false)}
			>
				<span aria-hidden="true" className="size-1.5 rounded-full bg-accent animate-pulse" />
				问题
			</button>
		);
	}
	return (
		<Card padding="md" className="w-full shadow-lg">
			{header}
			{commandText && (
				<pre className="my-2 p-2.5 rounded-md bg-subtle border border-line overflow-x-auto font-mono text-xs leading-normal text-ink">
					<code>{commandText}</code>
				</pre>
			)}
			{body && (
				<div className="mb-2.5 text-sm text-ink-secondary">
					<MarkdownView content={body} />
				</div>
			)}
			{!p.canRespond ? (
				<p className="m-0 text-xs text-ink-muted">
					当前处于只读观察模式（viewer），工具/操作确认弹窗仅可由有执行权限的成员处理。
				</p>
			) : (
				<div className="flex items-center gap-2 flex-wrap">
					{dlg.request.method === "confirm" &&
						[true, false].map((confirmed) => (
							<Button
								key={String(confirmed)}
								variant={confirmed ? "primary" : "secondary"}
								size="sm"
								className="rounded-pill"
								onClick={() => void respondToDialog(dlg.id, { confirmed })}
							>
								{confirmed ? "允许继续" : "拒绝"}
							</Button>
						))}
					{dlg.request.method === "select" &&
						(askLayout ? askLayout.options : dlg.request.options)?.map((opt) =>
							opt.length > LONG_OPTION_CHARS ? (
								<button
									key={opt}
									type="button"
									className={cn(
										"w-full rounded-md border px-2.5 py-1.5 text-left text-xs leading-snug font-medium cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
										LONG_OPTION_VARIANTS[selectVariant(opt)],
									)}
									onClick={() => void respondToDialog(dlg.id, { value: opt })}
								>
									{opt}
								</button>
							) : (
								<Button
									key={opt}
									variant={selectVariant(opt)}
									size="sm"
									className="rounded-pill"
									onClick={() => void respondToDialog(dlg.id, { value: opt })}
								>
									{opt}
								</Button>
							),
						)}
					{(dlg.request.method === "input" || dlg.request.method === "editor") && (
						<div className="flex items-center gap-2 flex-wrap sm:flex-nowrap w-full">
							<Input
								size="sm"
								className="flex-1 min-w-[160px]"
								value={p.dialogInput}
								onChange={(e) => p.onChangeInput(e.target.value)}
								placeholder={dlg.request.placeholder ?? "输入答复…"}
							/>
							<Button
								variant="primary"
								size="sm"
								className="rounded-pill"
								onClick={() => {
									void respondToDialog(dlg.id, { value: p.dialogInput });
									p.onClearInput();
								}}
							>
								提交
							</Button>
						</div>
					)}
					{askLayout && (
						<div className="flex items-center gap-2 flex-wrap sm:flex-nowrap w-full">
							<Input
								size="sm"
								className="flex-1 min-w-[160px]"
								aria-label="其他回答"
								value={p.dialogInput}
								onChange={(e) => p.onChangeInput(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && !e.nativeEvent.isComposing) submitOther();
								}}
								placeholder="其他：写下你的想法，如都不合适请重新问、1 和 2 都可以"
							/>
							<Button
								variant="primary"
								size="sm"
								className="rounded-pill"
								disabled={!p.dialogInput.trim()}
								onClick={submitOther}
							>
								提交
							</Button>
						</div>
					)}
					{askLayout?.skippable ? (
						<Button
							variant="secondary"
							size="sm"
							className="rounded-pill"
							onClick={() => {
								void respondToDialog(dlg.id, { value: ASK_SKIP_CHOICE });
								p.onClearInput();
							}}
						>
							跳过此题
						</Button>
					) : (
						<Button
							variant="secondary"
							size="sm"
							className="rounded-pill"
							onClick={() => {
								void respondToDialog(dlg.id, { cancelled: true });
								p.onClearInput();
							}}
						>
							取消
						</Button>
					)}
				</div>
			)}
		</Card>
	);
}
