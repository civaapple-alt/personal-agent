import type { SpaceDocumentMetaDto } from "../../api/space.ts";

export type SpaceDocRef = Pick<SpaceDocumentMetaDto, "id" | "title" | "ownerDir" | "filePath">;

/** Adds a Space doc reference to the composer once. */
export function addSpaceDocRef(refs: readonly SpaceDocRef[], doc: SpaceDocRef): SpaceDocRef[] {
	if (refs.some((r) => r.id === doc.id)) return [...refs];
	return [...refs, { id: doc.id, title: doc.title, ownerDir: doc.ownerDir, filePath: doc.filePath }];
}

/** Appends Space doc pointers to the prompt; Main reads them with `read_space({ pageId })` (content is not inlined). */
export function composePromptWithSpaceDocs(prompt: string, refs: readonly SpaceDocRef[]): string {
	if (refs.length === 0) return prompt;
	const lines = [
		"引用的 Space 文档（请用 read_space 按 pageId 阅读）：",
		...refs.map((r) => `- ${r.title} pageId=${r.id} path=${r.filePath}`),
	];
	return [prompt, lines.join("\n")].filter((part) => part.trim()).join("\n\n");
}
