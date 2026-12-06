import type { ProjectEventDto, TaskRunArtifactDto } from "@pa/contracts";
import type { UnifiedRunStore, UnifiedTaskRunRecord } from "./run-state.ts";

/** True when an artifact points at a Space document (kind or docId). */
export function isSpaceDocArtifact(artifact: TaskRunArtifactDto): boolean {
	return artifact.kind === "space_doc" || Boolean(artifact.docId);
}

function eventArtifacts(ev: ProjectEventDto): TaskRunArtifactDto[] {
	return Array.isArray(ev.payload.artifacts) ? (ev.payload.artifacts as TaskRunArtifactDto[]) : [];
}

function collectSpaceDocArtifacts(artifacts: readonly TaskRunArtifactDto[]): TaskRunArtifactDto[] {
	const out: TaskRunArtifactDto[] = [];
	const seen = new Set<string>();
	for (const artifact of artifacts) {
		if (!isSpaceDocArtifact(artifact)) continue;
		const key = String(artifact.docId ?? artifact.path ?? artifact.label);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		out.push({
			kind: "space_doc",
			label: artifact.label,
			path: artifact.path ?? null,
			docId: artifact.docId ?? null,
			url: artifact.url ?? null,
		});
	}
	return out;
}

/** Collects unique `space_doc` artifacts from a settled-event batch (for Main adopt-card promotion). */
export function collectSpaceDocArtifactsFromSettledBatch(events: ProjectEventDto[]): TaskRunArtifactDto[] {
	return collectSpaceDocArtifacts(events.flatMap(eventArtifacts));
}

/**
 * After a Main aggregation round: if Main already wrote its own Space doc (rewrite), leave artifacts as-is;
 * otherwise copy the settled subagents' `space_doc`s onto the Main run so the summary card shows clickable chips (adopt).
 */
export function promoteAdoptedSpaceDocs(
	store: Pick<UnifiedRunStore, "getTaskRun" | "appendTaskRunArtifacts">,
	mainRunId: string,
	settledArtifacts: readonly TaskRunArtifactDto[],
): TaskRunArtifactDto[] {
	const run = store.getTaskRun(mainRunId);
	if (!run) return [];
	const existingSpace = (run.artifacts ?? []).filter(isSpaceDocArtifact);
	if (existingSpace.length > 0) return existingSpace;
	const fromSettled = collectSpaceDocArtifacts(settledArtifacts);
	if (fromSettled.length === 0) return [];
	return store.appendTaskRunArtifacts(mainRunId, fromSettled);
}

export function promoteAdoptedSpaceDocsIfNeeded(
	store: Pick<UnifiedRunStore, "getTaskRun" | "appendTaskRunArtifacts">,
	mainRunId: string,
	batch: ProjectEventDto[],
): TaskRunArtifactDto[] {
	return promoteAdoptedSpaceDocs(store, mainRunId, batch.flatMap(eventArtifacts));
}

interface SettledHandoffEntry {
	header: string;
	summary: string;
	errorMessage: string | null;
	artifacts: TaskRunArtifactDto[];
}

function formatHandoffPrompt(entries: readonly SettledHandoffEntry[]): string {
	const lines = [
		"以下子代理/后台任务已结算（单批聚合通知）。",
		"若条目含 Space 文档：请先 read_space 阅读；无问题则短收口采用（勿复述全文）；有问题或需合并多个子代理时，在 main/ 下 save_space_page 写新文档后再短收口。",
		"若无 Space 文档：根据下方短摘要向用户收口。如需继续派工可再次调用 invoke_subagent。",
	];
	for (const { header, summary, errorMessage, artifacts } of entries) {
		const errorText = errorMessage ? `\n错误：${errorMessage}` : "";
		const spaceDocs = artifacts.filter(isSpaceDocArtifact);
		const otherArtifacts = artifacts.filter((a) => !isSpaceDocArtifact(a));
		if (spaceDocs.length > 0) {
			const docLines = spaceDocs
				.map((a) => {
					const parts = [`- ${a.label}`];
					if (a.docId) parts.push(`docId=${a.docId}`);
					if (a.path) parts.push(`path=${a.path}`);
					return parts.join(" ");
				})
				.join("\n");
			const otherText =
				otherArtifacts.length > 0
					? `\n其他成果：${otherArtifacts.map((a) => `${a.label}${a.path ? ` (${a.path})` : ""}`).join("、")}`
					: "";
			lines.push(`${header}\nSpace 交付：\n${docLines}${errorText}${otherText}`);
		} else {
			const artifactText =
				artifacts.length > 0
					? `\n自报成果：${artifacts.map((a) => `${a.label}${a.path ? ` (${a.path})` : ""}`).join("、")}`
					: "";
			lines.push(`${header}\n${summary || "(无文本输出)"}${errorText}${artifactText}`);
		}
	}
	return lines.join("\n\n");
}

/** Formats the single-batch Main wakeup prompt; prefers Space pointers over truncated chat summaries. */
export function formatSettledBatchPrompt(events: ProjectEventDto[]): string {
	return formatHandoffPrompt(
		events.map((ev) => {
			const p = ev.payload;
			const instanceName = String(p.instanceName ?? ev.producer);
			const title = String(p.title ?? "");
			const status = String(p.status ?? "completed");
			return {
				header: `--- [${ev.eventType} #${ev.seq}] @${instanceName} · ${title || ev.runId || ""} (${status}) ---`,
				summary: String(p.summary ?? ""),
				errorMessage: typeof p.errorMessage === "string" && p.errorMessage ? p.errorMessage : null,
				artifacts: eventArtifacts(ev),
			};
		}),
	);
}

/** Settled lightweight specialist (repo/personal chat) handed back to Main without a project event bus. */
export interface SettledSpecialistRun {
	run: UnifiedTaskRunRecord;
	/** Concluding segment for Main; falls back to the run's output text. */
	summaryText?: string;
}

/** Same handoff prompt as `formatSettledBatchPrompt`, built from settled lightweight specialist runs. */
export function formatSettledSpecialistsPrompt(settled: readonly SettledSpecialistRun[]): string {
	return formatHandoffPrompt(
		settled.map(({ run, summaryText }) => ({
			header: `--- [task.settled] @${run.instanceName} · ${run.title || run.id} (${run.status}) ---`,
			summary: (summaryText ?? run.outputText).slice(0, 1200),
			errorMessage: run.errorMessage || null,
			artifacts: run.artifacts ?? [],
		})),
	);
}
