import type { DatabaseSync } from "node:sqlite";
import type {
	Organization,
	PlatformUser,
	PublicPlatformUser,
	WorkspaceLink,
	WorkspaceSourceType,
	WorkspaceVisibility,
} from "../types.ts";

export const DEFAULT_ORGANIZATION_ID = "org-default";
export const DEFAULT_ORGANIZATION_NAME = "默认组织";
export const DEFAULT_LOCAL_ADMIN_USER_ID = "usr_local_owner";

export function nowIso(): string {
	return new Date().toISOString();
}

export function runInImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
	db.exec("BEGIN IMMEDIATE");
	try {
		const result = fn();
		db.exec("COMMIT");
		return result;
	} catch (err) {
		try {
			db.exec("ROLLBACK");
		} catch {
			// Ignore rollback error if transaction was already closed.
		}
		throw err;
	}
}

export function toPublicUser(user: PlatformUser): PublicPlatformUser {
	const { passwordHash: _passwordHash, ...publicUser } = user;
	return publicUser;
}

export function slugifyOrganizationName(name: string, fallbackId: string): string {
	const ascii = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 32);
	if (ascii) return ascii;
	return fallbackId.replace(/[^a-z0-9_-]/gi, "").slice(0, 32) || "org";
}

export function normalizeUniqueIds(ids?: string[]): string[] {
	if (!ids) return [];
	const seen = new Set<string>();
	const result: string[] = [];
	for (const id of ids) {
		const trimmed = id.trim();
		if (trimmed && !seen.has(trimmed)) {
			seen.add(trimmed);
			result.push(trimmed);
		}
	}
	return result;
}

export function parseUniqueIds(raw: unknown): string[] {
	if (typeof raw !== "string" || !raw.trim()) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return normalizeUniqueIds(parsed.filter((item): item is string => typeof item === "string"));
	} catch {
		return [];
	}
}

export function mapOrganizationRow(row: Record<string, unknown>): Organization {
	const slug = typeof row.slug === "string" && row.slug.trim() ? row.slug.trim() : undefined;
	const workspacesDir =
		typeof row.workspaces_dir === "string" && row.workspaces_dir.trim() ? row.workspaces_dir.trim() : undefined;
	const createdByUserId =
		typeof row.created_by_user_id === "string" && row.created_by_user_id.trim()
			? row.created_by_user_id.trim()
			: undefined;
	return {
		id: String(row.id),
		name: String(row.name),
		...(slug ? { slug } : {}),
		gitEmailDomain: typeof row.git_email_domain === "string" ? row.git_email_domain : "",
		useRoleGitIdentity: Boolean(row.use_role_git_identity),
		description: typeof row.description === "string" ? row.description : "",
		isDefault: Boolean(row.is_default),
		...(workspacesDir ? { workspacesDir } : {}),
		...(createdByUserId ? { createdByUserId } : {}),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	};
}

export function mapWorkspaceRow(row: Record<string, unknown>): WorkspaceLink {
	const sourceType: WorkspaceSourceType | undefined = row.source_type === "cloned" ? "cloned" : undefined;
	const cloneUrl = typeof row.clone_url === "string" && row.clone_url.trim() ? row.clone_url.trim() : undefined;
	const visibility: WorkspaceVisibility | undefined = row.visibility === "restricted" ? "restricted" : undefined;
	return {
		id: String(row.id),
		orgId: row.org_id ? String(row.org_id) : null,
		name: String(row.name),
		repoPath: String(row.repo_path),
		defaultBranch: String(row.default_branch),
		description: String(row.description),
		...(sourceType ? { sourceType } : {}),
		...(cloneUrl ? { cloneUrl } : {}),
		...(visibility ? { visibility } : {}),
		createdAt: String(row.created_at),
	};
}
