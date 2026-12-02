export type SpaceKind = "org" | "workspace" | "user" | "member" | "custom";
export type SpaceVisibility = "org" | "private";
export type SpaceDocumentType = "docs" | "artifacts";
export type SpaceEntryKind = "file" | "folder";

export const SPACE_DOCUMENT_TYPES: readonly SpaceDocumentType[] = ["docs", "artifacts"];

export const SPACE_DOC_TYPE_OPTIONS: Array<{ value: SpaceDocumentType; label: string; hint: string }> = [
	{ value: "docs", label: "文档", hint: "方案、规格、调研稿、审验报告与说明文档" },
	{ value: "artifacts", label: "产物", hint: "交接工件、脚本输出、静态页面与结构化产物" },
];

const SAFE_OWNER_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

export function spaceDocTypeLabel(docType?: SpaceDocumentType | string | null): string {
	const found = SPACE_DOC_TYPE_OPTIONS.find((item) => item.value === docType);
	return found ? found.label : "文档";
}

export function normalizeSpaceDocumentType(value: unknown, fallback: SpaceDocumentType = "docs"): SpaceDocumentType {
	if (typeof value !== "string") return fallback;
	const trimmed = value.trim().toLowerCase();
	if (trimmed === "docs" || trimmed === "artifacts") {
		return trimmed;
	}
	return fallback;
}

export function normalizeSpaceEntryKind(value: unknown, fallback: SpaceEntryKind = "file"): SpaceEntryKind {
	if (value === "folder") return "folder";
	if (value === "file") return "file";
	return fallback;
}

/** Validates and normalizes a Space owner directory (`main` or `agents/<instanceName>`). */
export function normalizeSpaceOwnerDir(value: unknown, fallback = "main"): string {
	if (value === undefined || value === null) return fallback;
	if (typeof value !== "string") {
		throw new Error("Invalid space ownerDir");
	}
	const cleaned = value
		.replace(/\\/g, "/")
		.trim()
		.replace(/^\/+|\/+$/g, "");
	if (!cleaned) return fallback;
	if (cleaned === "main") return "main";
	if (cleaned.startsWith("agents/")) {
		const rest = cleaned.slice("agents/".length);
		if (rest && !rest.includes("/") && rest !== "." && rest !== ".." && SAFE_OWNER_SEGMENT_RE.test(rest)) {
			return `agents/${rest}`;
		}
	}
	throw new Error(`Invalid space ownerDir: ${value}`);
}

/** Resolves the canonical Space owner directory for Main (`main`) or a named subagent (`agents/<instanceName>`). */
export function agentSpaceOwnerDir(instanceName?: string | null): string {
	if (!instanceName || !instanceName.trim()) return "main";
	return normalizeSpaceOwnerDir(`agents/${instanceName.trim()}`);
}

export interface SpaceDocumentFileDto {
	path: string;
	sizeBytes: number;
}

export interface SpaceDto {
	id: string;
	kind: SpaceKind;
	orgId: string | null;
	workspaceId: string | null;
	ownerUserId: string | null;
	memberId: string | null;
	name: string;
	description: string;
	visibility: SpaceVisibility;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	documentCount: number;
	canWrite?: boolean;
}

export interface SpaceDocumentMetaDto {
	id: string;
	spaceId: string;
	matterId: string | null;
	ownerDir: string;
	filePath: string;
	title: string;
	docType: SpaceDocumentType;
	entryKind: SpaceEntryKind;
	linkedOrgId: string | null;
	linkedWorkspaceId: string | null;
	linkedFilePath: string | null;
	revision: number;
	createdBy: string;
	updatedBy: string;
	createdAt: string;
	updatedAt: string;
}

export interface SpaceDocumentDto extends SpaceDocumentMetaDto {
	content: string;
}
