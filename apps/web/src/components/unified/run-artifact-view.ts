import type { TaskRunArtifactDto } from "@pa/contracts";
import type { SpaceDocumentMetaDto } from "@pa/contracts/space";
import { ownerLabel } from "./space-doc-groups.ts";
import { resolveSpaceDocForArtifact } from "./unified-links.ts";

export interface SpaceArtifactView {
	owner: string;
	title: string;
	revision: number | null;
	updatedAt: string | null;
	path: string;
	doc: SpaceDocumentMetaDto | null;
}

export interface FileArtifactView {
	name: string;
	path: string;
	detail: string;
}

/** Drops the model's "Space copy" prefix so the chip shows the document name. */
export function reportedSpaceTitle(label: string): string {
	const stripped = label
		.replace(/^space copy:\s*/i, "")
		.replace(/^space copy\s+[—–-]\s*/i, "")
		.trim();
	return stripped || label;
}

export function ownerFromArtifactPath(path: string | null | undefined): string | null {
	if (!path) return null;
	const norm = path.replaceAll("\\", "/");
	const agent = norm.match(/(?:^|\/)agents\/([^/]+)\//);
	if (agent?.[1]) return `@${agent[1]}`;
	if (/(?:^|\/)main\//.test(norm)) return "Main";
	return null;
}

export function spaceArtifactView(
	artifact: TaskRunArtifactDto,
	spaceDocs: readonly SpaceDocumentMetaDto[],
): SpaceArtifactView {
	const doc = resolveSpaceDocForArtifact(artifact, spaceDocs);
	const path = doc?.filePath || artifact.path || "";
	return {
		owner: doc ? ownerLabel(doc.ownerDir) : (ownerFromArtifactPath(path) ?? ""),
		title: doc?.title?.trim() || reportedSpaceTitle(artifact.label),
		revision: doc ? doc.revision : null,
		updatedAt: doc?.updatedAt ?? null,
		path,
		doc,
	};
}

export function fileArtifactView(artifact: TaskRunArtifactDto): FileArtifactView {
	const path = (artifact.path || artifact.label).trim();
	const name = path.split("/").pop() || artifact.label;
	const detail = artifact.label.trim() && artifact.label.trim() !== name ? artifact.label.trim() : "";
	return { name, path, detail };
}

export function isWorkspaceFileArtifact(artifact: TaskRunArtifactDto): boolean {
	return artifact.kind === "workspace_file";
}

export function isSpaceArtifact(artifact: TaskRunArtifactDto): boolean {
	return artifact.kind === "space_doc" || Boolean(artifact.docId);
}
