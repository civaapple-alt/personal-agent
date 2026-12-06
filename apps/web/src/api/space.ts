import {
	SPACE_DOC_TYPE_OPTIONS,
	type SpaceDocumentDto,
	type SpaceDocumentFileDto,
	type SpaceDocumentMetaDto,
	type SpaceDocumentType,
	type SpaceDto,
	type SpaceEntryKind,
	type SpaceKind,
	type SpaceVisibility,
	spaceDocTypeLabel,
} from "@pa/contracts/space";
import { requestJson } from "./client.ts";

export {
	SPACE_DOC_TYPE_OPTIONS,
	type SpaceDocumentDto,
	type SpaceDocumentFileDto,
	type SpaceDocumentMetaDto,
	type SpaceDocumentType,
	type SpaceDto,
	type SpaceEntryKind,
	type SpaceKind,
	type SpaceVisibility,
	spaceDocTypeLabel,
};

export function listSpaces() {
	return requestJson<{ spaces: SpaceDto[] }>("/api/spaces");
}

/** A chat's Space: the Project shared Space, else the Space of the chat's workspace. */
export async function resolveChatSpaceId(
	sharedSpaceId: string | null,
	workspaceId: string | null,
): Promise<string | null> {
	if (sharedSpaceId) return sharedSpaceId;
	if (!workspaceId) return null;
	const { spaces } = await listSpaces();
	return spaces.find((s) => s.kind === "workspace" && s.workspaceId === workspaceId)?.id ?? null;
}

export function createCustomSpace(input: {
	name: string;
	description?: string;
	orgId?: string | null;
	visibility: SpaceVisibility;
}) {
	return requestJson<{ space: SpaceDto }>("/api/spaces", {
		method: "POST",
		body: JSON.stringify(input),
	});
}

export function listSpaceDocuments(spaceId: string, options?: { docType?: SpaceDocumentType; ownerDir?: string }) {
	const params = new URLSearchParams();
	if (options?.docType) params.set("docType", options.docType);
	if (options?.ownerDir) params.set("ownerDir", options.ownerDir);
	const qs = params.toString();
	return requestJson<{
		space: SpaceDto;
		documents: SpaceDocumentMetaDto[];
	}>(`/api/spaces/${encodeURIComponent(spaceId)}/documents${qs ? `?${qs}` : ""}`);
}

export function listRecentSpaceDocuments(options?: {
	docType?: SpaceDocumentType;
	ownerDir?: string;
	q?: string;
	limit?: number;
}) {
	const params = new URLSearchParams();
	if (options?.docType) params.set("docType", options.docType);
	if (options?.ownerDir) params.set("ownerDir", options.ownerDir);
	if (options?.q) params.set("q", options.q);
	if (options?.limit) params.set("limit", String(options.limit));
	const qs = params.toString();
	return requestJson<{ documents: SpaceDocumentMetaDto[] }>(`/api/spaces/recent${qs ? `?${qs}` : ""}`);
}

export function createSpaceDocument(
	spaceId: string,
	input: {
		title: string;
		ownerDir?: string;
		docType?: SpaceDocumentType;
		entryKind?: SpaceEntryKind;
		filePath?: string;
		content: string;
		extraFiles?: Array<{ path: string; content: string }>;
		matterId?: string | null;
		sourceMessageId?: string | null;
		linkedOrgId?: string | null;
		linkedWorkspaceId?: string | null;
		linkedFilePath?: string | null;
	},
) {
	return requestJson<{ document: SpaceDocumentDto }>(`/api/spaces/${encodeURIComponent(spaceId)}/documents`, {
		method: "POST",
		body: JSON.stringify(input),
	});
}

export function getSpaceDocument(docId: string) {
	return requestJson<{
		document: SpaceDocumentDto;
		canWrite: boolean;
		files?: SpaceDocumentFileDto[];
		previewEntryPath?: string | null;
	}>(`/api/spaces/documents/${encodeURIComponent(docId)}`);
}

export function promoteSpaceDocumentToFolder(docId: string) {
	return requestJson<{
		document: SpaceDocumentDto;
		files: SpaceDocumentFileDto[];
		previewEntryPath: string | null;
	}>(`/api/spaces/documents/${encodeURIComponent(docId)}/promote`, {
		method: "POST",
	});
}

export function readSpaceDocumentFile(docId: string, subPath: string) {
	return requestJson<{ path: string; content: string }>(
		`/api/spaces/documents/${encodeURIComponent(docId)}/files?path=${encodeURIComponent(subPath)}`,
	);
}

export function writeSpaceDocumentFile(docId: string, input: { path: string; content: string }) {
	return requestJson<{
		document: SpaceDocumentDto;
		subPath: string;
		files: SpaceDocumentFileDto[];
		previewEntryPath: string | null;
	}>(`/api/spaces/documents/${encodeURIComponent(docId)}/files`, {
		method: "PUT",
		body: JSON.stringify(input),
	});
}

export function writeSpaceDocumentFiles(docId: string, input: { files: Array<{ path: string; content: string }> }) {
	return requestJson<{
		document: SpaceDocumentDto;
		files: SpaceDocumentFileDto[];
		previewEntryPath: string | null;
	}>(`/api/spaces/documents/${encodeURIComponent(docId)}/files`, {
		method: "PUT",
		body: JSON.stringify(input),
	});
}

export function deleteSpaceDocumentFile(docId: string, subPath: string) {
	return requestJson<{
		document: SpaceDocumentDto;
		files: SpaceDocumentFileDto[];
		previewEntryPath: string | null;
	}>(`/api/spaces/documents/${encodeURIComponent(docId)}/files?path=${encodeURIComponent(subPath)}`, {
		method: "DELETE",
	});
}

export function spaceDocumentPreviewUrl(docId: string, entryPath: string): string {
	const encodedSegments = entryPath
		.split("/")
		.filter(Boolean)
		.map((seg) => encodeURIComponent(seg))
		.join("/");
	return `/api/spaces/documents/${encodeURIComponent(docId)}/preview/${encodedSegments}`;
}

export function updateSpaceDocument(
	docId: string,
	input: {
		revision: number;
		title: string;
		docType?: SpaceDocumentType;
		content: string;
		linkedOrgId?: string | null;
		linkedWorkspaceId?: string | null;
		linkedFilePath?: string | null;
	},
) {
	return requestJson<{ document: SpaceDocumentDto }>(`/api/spaces/documents/${encodeURIComponent(docId)}`, {
		method: "PATCH",
		body: JSON.stringify(input),
	});
}
