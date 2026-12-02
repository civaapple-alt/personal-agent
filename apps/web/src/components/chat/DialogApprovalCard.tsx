import type { PendingDialogDto } from "../../api.ts";
import { respondToDialog } from "../../api.ts";
import { Button, Card, Input } from "../../primitives/index.ts";

export function DialogApprovalCard(p: {
	dlg: PendingDialogDto;
	canRespond: boolean;
	dialogInput: string;
	onChangeInput: (val: string) => void;
	onClearInput: () => void;
}) {
	const { dlg } = p;
	const lines = dlg.request.title.split("\n").filter((line) => line.trim().length > 0);
	const heading = lines[0] ?? dlg.request.title;
	const commandLine = lines.find((line) => line.startsWith("命令："));
	const commandText = commandLine ? commandLine.slice("命令：".length).trim() : null;
	const extraLines = lines.slice(1).filter((line) => line !== commandLine);
	const selectVariant = (opt: string) =>
		opt.includes("信任") || opt.includes("自主执行")
			? "primary"
			: opt.includes("拒绝") || opt.includes("取消")
				? "danger"
				: "secondary";
	return (
		<Card padding="md" className="self-start w-full max-w-[520px] shadow-sm">
			<div className="text-xs text-ink-muted">需要你确认 · 来自【{dlg.memberName}】</div>
			<h3 className="mt-1 mb-1.5 text-md font-semibold leading-snug text-ink">{heading}</h3>
			{commandText && (
				<pre className="my-2 p-2.5 rounded-md bg-subtle border border-line overflow-x-auto font-mono text-xs leading-normal text-ink">
					<code>{commandText}</code>
				</pre>
			)}
			{[...extraLines, ...(dlg.request.message ? [dlg.request.message] : [])].map((line) => (
				<p key={line} className="mt-0 mb-2.5 text-sm text-ink-secondary">
					{line}
				</p>
			))}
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
						dlg.request.options?.map((opt) => (
							<Button
								key={opt}
								variant={selectVariant(opt)}
								size="sm"
								className="rounded-pill"
								onClick={() => void respondToDialog(dlg.id, { value: opt })}
							>
								{opt}
							</Button>
						))}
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
				</div>
			)}
		</Card>
	);
}
