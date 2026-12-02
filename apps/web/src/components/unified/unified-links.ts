import type { TaskRunArtifactDto, TaskRunTriggerSource } from "@pa/contracts";
import type { SpaceDocumentMetaDto } from "@pa/contracts/space";

const WRITE_TOOLS = new Set(["edit", "write", "bash"]);

export interface ToolBoundarySummary {
	writable: boolean;
	label: "可写" | "只读";
	summary: string;
}

/** Classifies an agent's tool whitelist into read-only vs writable boundary for tab & header disclosure. */
export function classifyToolBoundary(tools: readonly string[]): ToolBoundarySummary {
	const writable = tools.some((t) => WRITE_TOOLS.has(t));
	return {
		writable,
		label: writable ? "可写" : "只读",
		summary: tools.length > 0 ? tools.join(", ") : "默认工具集",
	};
}

/** Human-readable label for a TaskRun triggerSource. */
export function triggerSourceLabel(source?: TaskRunTriggerSource): string {
	switch (source) {
		case "main_delegation":
			return "Main 派工";
		case "user_direct_subagent":
			return "直接追问";
		case "user_main":
			return "主对话";
		default:
			return "";
	}
}

function normalizePath(raw: string): string {
	return raw.trim().replace(/^\/+/, "").replace(/^\.\//, "");
}

/** Resolves a self-reported artifact or inline path reference to a SpaceDocumentMetaDto in the project's shared space. */
export function resolveSpaceDocByRef(
	ref: { docId?: string | null; path?: string | null; label?: string | null },
	spaceDocs: readonly SpaceDocumentMetaDto[],
): SpaceDocumentMetaDto | null {
	if (spaceDocs.length === 0) return null;
	if (ref.docId) {
		const byId = spaceDocs.find((d) => d.id === ref.docId);
		if (byId) return byId;
	}
	const rawPath = ref.path ? normalizePath(ref.path) : "";
	if (rawPath) {
		const byExactPath = spaceDocs.find((d) => {
			const fp = normalizePath(d.filePath);
			if (fp === rawPath) return true;
			if (`${d.ownerDir}/${fp}` === rawPath) return true;
			return fp.endsWith(`/${rawPath}`) || rawPath.endsWith(`/${fp}`);
		});
		if (byExactPath) return byExactPath;
	}
	const rawLabel = ref.label?.trim() ?? "";
	if (rawLabel) {
		const byTitle = spaceDocs.find(
			(d) => d.title === rawLabel || normalizePath(d.filePath) === normalizePath(rawLabel),
		);
		if (byTitle) return byTitle;
	}
	return null;
}

/** Resolves a TaskRunArtifactDto to a SpaceDocumentMetaDto if it points to a document in the project's shared space. */
export function resolveSpaceDocForArtifact(
	artifact: TaskRunArtifactDto,
	spaceDocs: readonly SpaceDocumentMetaDto[],
): SpaceDocumentMetaDto | null {
	if (artifact.kind !== "space_doc" && !artifact.docId) return null;
	return resolveSpaceDocByRef({ docId: artifact.docId, path: artifact.path, label: artifact.label }, spaceDocs);
}
