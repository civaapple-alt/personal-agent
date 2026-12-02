/** Core 0.10.1 database schema: multi-tenant RBAC, workspaces, Git Spaces, skill trust, and platform settings. */

export const SCHEMA_SQL = `
CREATE TABLE audit_logs (
	id TEXT PRIMARY KEY,
	actor_user_id TEXT,
	actor_email TEXT NOT NULL DEFAULT '',
	actor_name TEXT NOT NULL DEFAULT '',
	action TEXT NOT NULL,
	target_type TEXT NOT NULL DEFAULT '',
	target_id TEXT NOT NULL DEFAULT '',
	org_id TEXT,
	detail_json TEXT,
	ip TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE organization_invites (
	id TEXT PRIMARY KEY,
	org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	token_hash TEXT NOT NULL UNIQUE,
	org_role TEXT NOT NULL DEFAULT 'org_member',
	created_by_user_id TEXT NOT NULL,
	max_uses INTEGER NOT NULL DEFAULT 1,
	used_count INTEGER NOT NULL DEFAULT 0,
	expires_at TEXT,
	revoked_at TEXT,
	created_at TEXT NOT NULL
);

CREATE TABLE organization_members (
	org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	org_role TEXT NOT NULL DEFAULT 'org_member',
	role_title TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (org_id, user_id)
);

CREATE TABLE organizations (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	slug TEXT NOT NULL DEFAULT '',
	git_email_domain TEXT NOT NULL DEFAULT '',
	use_role_git_identity INTEGER NOT NULL DEFAULT 0,
	description TEXT NOT NULL DEFAULT '',
	is_default INTEGER NOT NULL DEFAULT 0,
	workspaces_dir TEXT,
	created_by_user_id TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE platform_settings (
	key TEXT PRIMARY KEY,
	value_json TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE space_documents (
	id TEXT PRIMARY KEY,
	space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
	matter_id TEXT,
	file_path TEXT NOT NULL,
	title TEXT NOT NULL,
	doc_type TEXT NOT NULL DEFAULT 'note',
	entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file', 'folder')),
	linked_org_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
	linked_workspace_id TEXT REFERENCES workspace_links(id) ON DELETE SET NULL,
	linked_file_path TEXT,
	head_commit TEXT NOT NULL DEFAULT '',
	revision INTEGER NOT NULL DEFAULT 1,
	created_by TEXT NOT NULL,
	updated_by TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (space_id, file_path)
);

CREATE TABLE space_document_feedback (
	document_id TEXT NOT NULL REFERENCES space_documents(id) ON DELETE CASCADE,
	commit_hash TEXT NOT NULL,
	actor_id TEXT NOT NULL,
	actor_name TEXT NOT NULL,
	feedback TEXT NOT NULL DEFAULT '',
	rating TEXT CHECK (rating IS NULL OR rating IN ('positive', 'negative', 'neutral')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (document_id, commit_hash, actor_id)
);

CREATE TABLE spaces (
	id TEXT PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('org', 'workspace', 'user', 'member', 'custom')),
	org_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
	workspace_id TEXT REFERENCES workspace_links(id) ON DELETE CASCADE,
	owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
	member_id TEXT,
	name TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	visibility TEXT NOT NULL DEFAULT 'org' CHECK (visibility IN ('org', 'private')),
	created_by TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE uploads_index (
	filename TEXT PRIMARY KEY,
	org_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
	matter_id TEXT,
	uploader_user_id TEXT,
	kind TEXT NOT NULL DEFAULT 'image',
	mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
	created_at TEXT NOT NULL
);

CREATE TABLE user_sessions (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at TEXT NOT NULL,
	revoked_at TEXT,
	ip TEXT NOT NULL DEFAULT '',
	user_agent TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE user_access_tokens (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	token_hash TEXT NOT NULL UNIQUE,
	token_prefix TEXT NOT NULL,
	scope TEXT NOT NULL DEFAULT 'read' CHECK (scope IN ('read', 'full')),
	allowed_org_ids_json TEXT,
	allowed_workspace_ids_json TEXT,
	expires_at TEXT,
	last_used_at TEXT,
	revoked_at TEXT,
	created_at TEXT NOT NULL
);

CREATE TABLE users (
	id TEXT PRIMARY KEY,
	email TEXT NOT NULL UNIQUE COLLATE NOCASE,
	display_name TEXT NOT NULL,
	password_hash TEXT NOT NULL DEFAULT '',
	platform_role TEXT NOT NULL DEFAULT 'user',
	status TEXT NOT NULL DEFAULT 'active',
	max_orgs INTEGER NOT NULL DEFAULT 5,
	max_active_dispatches INTEGER NOT NULL DEFAULT 3,
	max_personal_roles INTEGER NOT NULL DEFAULT 5,
	can_dispatch_ai INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE workspace_folders (
	id TEXT PRIMARY KEY,
	workspace_id TEXT NOT NULL REFERENCES workspace_links(id) ON DELETE CASCADE,
	label TEXT NOT NULL,
	path TEXT NOT NULL,
	source_type TEXT NOT NULL DEFAULT 'local' CHECK (source_type IN ('local', 'cloned')),
	role TEXT NOT NULL DEFAULT 'attached' CHECK (role IN ('primary', 'attached')),
	load_rules INTEGER NOT NULL DEFAULT 1,
	load_skills INTEGER NOT NULL DEFAULT 1,
	sort_order INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (workspace_id, path)
);

CREATE TABLE workspace_links (
	id TEXT PRIMARY KEY,
	org_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
	name TEXT NOT NULL,
	repo_path TEXT NOT NULL UNIQUE,
	default_branch TEXT NOT NULL DEFAULT 'main',
	description TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	source_type TEXT NOT NULL DEFAULT 'local',
	clone_url TEXT,
	visibility TEXT NOT NULL DEFAULT 'org'
);

CREATE TABLE workspace_members (
	workspace_id TEXT NOT NULL REFERENCES workspace_links(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	created_at TEXT NOT NULL,
	PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE skill_trust_policies (
	storage_scope TEXT NOT NULL CHECK (storage_scope IN ('global', 'org', 'personal', 'workspace')),
	scope_id TEXT NOT NULL DEFAULT '',
	skill_name TEXT NOT NULL,
	trust_level TEXT NOT NULL DEFAULT 'confirm' CHECK (trust_level IN ('confirm', 'autonomous', 'disabled')),
	run_count INTEGER NOT NULL DEFAULT 0,
	last_run_at TEXT,
	last_outcome TEXT,
	updated_by_user_id TEXT,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (storage_scope, scope_id, skill_name)
);

CREATE INDEX idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX idx_org_members_user ON organization_members(user_id, org_id);
CREATE INDEX idx_space_documents_space ON space_documents(space_id, updated_at DESC);
CREATE INDEX idx_space_documents_type ON space_documents(space_id, doc_type, updated_at DESC);
CREATE INDEX idx_spaces_kind ON spaces(kind, org_id, updated_at DESC);
CREATE INDEX idx_user_sessions_user ON user_sessions(user_id);
CREATE INDEX idx_workspace_folders_ws ON workspace_folders(workspace_id, sort_order, created_at);
CREATE INDEX idx_workspace_links_org ON workspace_links(org_id);
CREATE INDEX idx_skill_trust_policies_scope ON skill_trust_policies(storage_scope, scope_id);
`;
