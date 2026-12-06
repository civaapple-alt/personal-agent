import type { SpaceDocumentMetaDto } from "../../api/space.ts";

export type SpaceDocRef = Pick<SpaceDocumentMetaDto, "id" | "title" | "ownerDir" | "filePath">;

/** Adds a Space doc reference to the composer once. */
export function addSpaceDocRef(refs: readonly SpaceDocRef[], doc: SpaceDocRef): SpaceDocRef[] {
	if (refs.some((r) => r.id === doc.id)) return [...refs];
	return [...refs, { id: doc.id, title: doc.title, ownerDir: doc.ownerDir, filePath: doc.filePath }];
}

const REFS_HEADER = "引用的 Space 文档（请用 read_space 按 pageId 阅读）：";
const REF_LINE = /^- (.*) pageId=(\S+) path=(\S*)$/;

/** Appends Space doc pointers to the prompt; Main reads them with `read_space({ pageId })` (content is not inlined). */
export function composePromptWithSpaceDocs(prompt: string, refs: readonly SpaceDocRef[]): string {
	if (refs.length === 0) return prompt;
	const lines = [REFS_HEADER, ...refs.map((r) => `- ${r.title} pageId=${r.id} path=${r.filePath}`)];
	return [prompt, lines.join("\n")].filter((part) => part.trim()).join("\n\n");
}

/** Inverse of `composePromptWithSpaceDocs`: the user's text and the referenced docs (text unchanged if no valid block). */
export function splitPromptSpaceDocs(text: string): {
	body: string;
	refs: Array<{ id: string; title: string; filePath: string }>;
} {
	const at = text.lastIndexOf(REFS_HEADER);
	if (at < 0) return { body: text, refs: [] };
	const lines = text
		.slice(at + REFS_HEADER.length)
		.trim()
		.split("\n");
	const refs = lines.map((line) => REF_LINE.exec(line.trim()));
	if (refs.length === 0 || refs.some((m) => !m)) return { body: text, refs: [] };
	return {
		body: text.slice(0, at).trim(),
		refs: refs.map((m) => ({ title: m![1]!, id: m![2]!, filePath: m![3]! })),
	};
}
