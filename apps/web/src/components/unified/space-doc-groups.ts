import type { SpaceDocumentMetaDto, SpaceDocumentType } from "../../api/space.ts";
import type { UnifiedTaskRunDto } from "../../api/unified.ts";

export interface SpaceDocGroup {
	ownerDir: string;
	label: string;
	docs: SpaceDocumentMetaDto[];
	latestAt: string;
}

/** Doc ids reported as artifacts by the given runs, newest run first, deduplicated. */
export function runArtifactDocIds(runs: readonly UnifiedTaskRunDto[]): string[] {
	const ids: string[] = [];
	for (let i = runs.length - 1; i >= 0; i -= 1) {
		for (const artifact of runs[i]!.artifacts ?? []) {
			if (artifact.docId && !ids.includes(artifact.docId)) ids.push(artifact.docId);
		}
	}
	return ids;
}

export function ownerLabel(ownerDir: string): string {
	const dir = ownerDir || "main";
	if (dir === "main") return "Main";
	return dir.startsWith("agents/") ? `@${dir.slice("agents/".length)}` : dir;
}

export function filterSpaceDocs(
	docs: readonly SpaceDocumentMetaDto[],
	query: string,
	docType: "all" | SpaceDocumentType,
): SpaceDocumentMetaDto[] {
	const q = query.trim().toLowerCase();
	return docs.filter((doc) => {
		if (docType !== "all" && doc.docType !== docType) return false;
		if (!q) return true;
		return doc.title.toLowerCase().includes(q) || (doc.ownerDir || "main").toLowerCase().includes(q);
	});
}

const byUpdatedDesc = (a: SpaceDocumentMetaDto, b: SpaceDocumentMetaDto) => b.updatedAt.localeCompare(a.updatedAt);

/**
 * Pinned docs (in `pinnedIds` order) come out separately and are not repeated in the groups;
 * groups are Main first, then by latest update, each sorted newest first.
 */
export function groupSpaceDocs(
	docs: readonly SpaceDocumentMetaDto[],
	pinnedIds: readonly string[],
): { pinned: SpaceDocumentMetaDto[]; groups: SpaceDocGroup[] } {
	const byId = new Map(docs.map((doc) => [doc.id, doc]));
	const pinned = pinnedIds.flatMap((id) => byId.get(id) ?? []);
	const pinnedSet = new Set(pinned.map((doc) => doc.id));
	const grouped = new Map<string, SpaceDocumentMetaDto[]>();
	for (const doc of docs) {
		if (pinnedSet.has(doc.id)) continue;
		const dir = doc.ownerDir || "main";
		grouped.set(dir, [...(grouped.get(dir) ?? []), doc]);
	}
	const groups = [...grouped.entries()].map(([ownerDir, list]) => {
		const sorted = [...list].sort(byUpdatedDesc);
		return { ownerDir, label: ownerLabel(ownerDir), docs: sorted, latestAt: sorted[0]!.updatedAt };
	});
	groups.sort((a, b) =>
		a.ownerDir === "main" ? -1 : b.ownerDir === "main" ? 1 : b.latestAt.localeCompare(a.latestAt),
	);
	return { pinned, groups };
}
