import type { ProjectEventDto, TaskRunArtifactDto } from "@pa/contracts";
import type { UnifiedRunStore } from "./run-state.ts";

/** True when an artifact points at a Space document (kind or docId). */
export function isSpaceDocArtifact(artifact: TaskRunArtifactDto): boolean {
	return artifact.kind === "space_doc" || Boolean(artifact.docId);
}

/** Collects unique `space_doc` artifacts from a settled-event batch (for Main adopt-card promotion). */
export function collectSpaceDocArtifactsFromSettledBatch(events: ProjectEventDto[]): TaskRunArtifactDto[] {
	const out: TaskRunArtifactDto[] = [];
	const seen = new Set<string>();
	for (const ev of events) {
		const artifacts = Array.isArray(ev.payload.artifacts) ? (ev.payload.artifacts as TaskRunArtifactDto[]) : [];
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
	}
	return out;
}

/**
 * After a Main aggregation round: if Main already wrote its own Space doc (rewrite), leave artifacts as-is;
 * otherwise copy settled subagent `space_doc`s onto the Main run so the summary card shows clickable chips (adopt).
 */
export function promoteAdoptedSpaceDocsIfNeeded(
	store: Pick<UnifiedRunStore, "getTaskRun" | "appendTaskRunArtifacts">,
	mainRunId: string,
	batch: ProjectEventDto[],
): TaskRunArtifactDto[] {
	const run = store.getTaskRun(mainRunId);
	if (!run) return [];
	const existingSpace = (run.artifacts ?? []).filter(isSpaceDocArtifact);
	if (existingSpace.length > 0) return existingSpace;
	const fromBatch = collectSpaceDocArtifactsFromSettledBatch(batch);
	if (fromBatch.length === 0) return [];
	return store.appendTaskRunArtifacts(mainRunId, fromBatch);
}

/** Formats the single-batch Main wakeup prompt; prefers Space pointers over truncated chat summaries. */
export function formatSettledBatchPrompt(events: ProjectEventDto[]): string {
	const lines = [
		"以下子代理/后台任务已结算（单批聚合通知）。",
		"若条目含 Space 文档：请先 read_space 阅读；无问题则短收口采用（勿复述全文）；有问题或需合并多个子代理时，在 main/ 下 save_space_page 写新文档后再短收口。",
		"若无 Space 文档：根据下方短摘要向用户收口。如需继续派工可再次调用 invoke_subagent。",
	];
	for (const ev of events) {
		const p = ev.payload;
		const instanceName = String(p.instanceName ?? ev.producer);
		const title = String(p.title ?? "");
		const status = String(p.status ?? "completed");
		const summary = String(p.summary ?? "");
		const errorMessage = typeof p.errorMessage === "string" && p.errorMessage ? `\n错误：${p.errorMessage}` : "";
		const artifacts = Array.isArray(p.artifacts) ? (p.artifacts as TaskRunArtifactDto[]) : [];
		const spaceDocs = artifacts.filter(isSpaceDocArtifact);
		const otherArtifacts = artifacts.filter((a) => !isSpaceDocArtifact(a));
		const header = `--- [${ev.eventType} #${ev.seq}] @${instanceName} · ${title || ev.runId || ""} (${status}) ---`;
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
			lines.push(`${header}\nSpace 交付：\n${docLines}${errorMessage}${otherText}`);
		} else {
			const artifactText =
				artifacts.length > 0
					? `\n自报成果：${artifacts.map((a) => `${a.label}${a.path ? ` (${a.path})` : ""}`).join("、")}`
					: "";
			lines.push(`${header}\n${summary || "(无文本输出)"}${errorMessage}${artifactText}`);
		}
	}
	return lines.join("\n\n");
}
