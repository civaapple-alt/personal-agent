/** Actual-model line plus expandable per-turn history for participant and Board member cards (P-0919 S1). */
import { Badge } from "../../primitives/index.ts";
import { cn } from "../../utils/cn.ts";
import {
	formatModelLine,
	formatNextConfigurationLine,
	MODEL_HISTORY_LIMIT,
	type ModelRunSummary,
	type NextConfigurationRow,
} from "../../utils/modelRuns.ts";

export interface ModelRunCardProps {
	summary: ModelRunSummary | null;
	loading: boolean;
	error: string | null;
	/** True when the bounded projection stopped before the oldest records. */
	truncated: boolean;
	/** Next-execution configuration, `null` when it equals the latest actual run or is unknown. */
	next: NextConfigurationRow | null;
	/** Distinguishes the cards in tests and for screen readers, e.g. 「实际模型 Product Manager」. */
	ariaLabel: string;
}

function formatHistoryTime(iso: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("zh-CN", { hour12: false });
}

/**
 * Shows one owner's latest actually-applied model. Without runtime evidence it states that nothing was
 * recorded — never a value inferred from the current configuration.
 */
export function ModelRunCard({ summary, loading, error, truncated, next, ariaLabel }: ModelRunCardProps) {
	return (
		<section className="flex flex-col gap-1" aria-label={ariaLabel}>
			{loading && !summary ? (
				<p className="m-0 text-micro text-ink-muted" aria-live="polite">
					正在读取实际模型…
				</p>
			) : error ? (
				<p className="m-0 text-micro text-danger-text" role="alert">
					读取实际模型失败：{error}
				</p>
			) : !summary ? (
				<>
					<p className="m-0 text-micro text-ink-muted" data-model-state="unrecorded">
						尚未记录实际模型
					</p>
					{next && (
						<p className="m-0 text-micro text-ink-secondary" data-model-next="true">
							下次执行 · {formatNextConfigurationLine(next)}
						</p>
					)}
				</>
			) : (
				<>
					<div className="flex items-center gap-1.5 flex-wrap text-micro">
						<Badge tone={summary.headlineLabel === "本轮实际" ? "accent" : "neutral"} size="xs">
							{summary.headlineLabel}
						</Badge>
						<span className="font-mono text-ink">{formatModelLine(summary.latest)}</span>
						<span className="text-ink-muted truncate" title={summary.latestTurnLabel ?? undefined}>
							· {summary.latestTurnLabel ?? formatHistoryTime(summary.latestAt)}
						</span>
					</div>
					{next && (
						<p className="m-0 text-micro text-ink-secondary" data-model-next="true">
							下次执行 · {formatNextConfigurationLine(next)}
						</p>
					)}
					<details className="text-micro text-ink-secondary">
						<summary className="cursor-pointer text-ink-muted">
							按回合查看实际模型（{summary.history.length}）
						</summary>
						<ul className="list-none m-0 mt-1 p-0 flex flex-col gap-1">
							{summary.history.map((entry, index) => (
								<li
									key={`${entry.createdAt}#${index}`}
									className={cn(
										"flex items-baseline gap-1.5 flex-wrap rounded-xs px-1.5 py-1",
										entry.isActiveTurn ? "bg-accent-soft" : "bg-surface",
									)}
								>
									<Badge tone={entry.isActiveTurn ? "accent" : "neutral"} size="xs">
										{entry.isActiveTurn ? "本轮实际" : "该轮实际"}
									</Badge>
									<span className="font-mono text-ink">{formatModelLine(entry)}</span>
									<span className="text-ink-muted">
										{entry.turnLabel ?? formatHistoryTime(entry.createdAt)}
									</span>
								</li>
							))}
						</ul>
						{summary.hiddenHistoryCount > 0 && (
							<p className="m-0 mt-1 text-ink-muted">
								另有 {summary.hiddenHistoryCount} 次更早的实际模型未显示（每次最多显示 {MODEL_HISTORY_LIMIT}{" "}
								次）。
							</p>
						)}
						{truncated && (
							<p className="m-0 mt-1 text-ink-muted">更早的运行记录已超出本次读取范围，未纳入历史。</p>
						)}
					</details>
				</>
			)}
		</section>
	);
}
