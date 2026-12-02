import type { DatabaseSync } from "node:sqlite";
import { OrgRbacRepo } from "./repos/org-rbac-repo.ts";
import { OrganizationRepo } from "./repos/organization-repo.ts";
import { SkillTrustRepo } from "./repos/skill-trust-repo.ts";
import { SpaceRepo } from "./repos/space-repo.ts";
import { UnifiedRepo, UnifiedRepoError } from "./repos/unified-repo.ts";
import { UserAuthRepo } from "./repos/user-auth-repo.ts";
import { WorkspaceFolderRepo } from "./repos/workspace-folder-repo.ts";
import { WorkspaceRepo } from "./repos/workspace-repo.ts";
import { SpaceFileStore } from "./space-file-store.ts";

export {
	DEFAULT_LOCAL_ADMIN_USER_ID,
	DEFAULT_ORGANIZATION_ID,
	DEFAULT_ORGANIZATION_NAME,
	slugifyOrganizationName,
	toPublicUser,
} from "./repos/helpers.ts";
export { UnifiedRepo, UnifiedRepoError };
export { WorkspaceMutationError } from "./repos/workspace-repo.ts";

/** Single-track 0.10.1 SQLite store facade delegating to domain-focused repositories. */
export class PersonalAgentStore {
	private readonly db: DatabaseSync;
	readonly unified: UnifiedRepo;
	private readonly orgs: OrganizationRepo;
	private readonly workspaces: WorkspaceRepo;
	private readonly userAuth: UserAuthRepo;
	private readonly orgRbac: OrgRbacRepo;
	readonly spaces: SpaceRepo;
	readonly workspaceFolders: WorkspaceFolderRepo;
	readonly skillTrust: SkillTrustRepo;

	constructor(db: DatabaseSync, options?: { spacesDir?: string }) {
		this.db = db;
		this.spaces = new SpaceRepo(db, new SpaceFileStore(options?.spacesDir));
		this.workspaceFolders = new WorkspaceFolderRepo(db);
		this.skillTrust = new SkillTrustRepo(db);
		this.unified = new UnifiedRepo(db);
		this.orgs = new OrganizationRepo(db);
		this.workspaces = new WorkspaceRepo(db, this.orgs);
		this.userAuth = new UserAuthRepo(db);
		this.orgRbac = new OrgRbacRepo(db);
	}

	/** Exposes the underlying SQLite handle for 0.10.x unified runtime state. */
	getDatabase(): DatabaseSync {
		return this.db;
	}

	// ---- Organizations & Workspaces ----
	upsertOrganization(input: Parameters<OrganizationRepo["upsertOrganization"]>[0]) {
		return this.orgs.upsertOrganization(input);
	}
	updateOrganization(id: string, patch: Parameters<OrganizationRepo["updateOrganization"]>[1]) {
		return this.orgs.updateOrganization(id, patch);
	}
	setDefaultOrganization(id: string) {
		return this.orgs.setDefaultOrganization(id);
	}
	getDefaultOrganization() {
		return this.orgs.getDefaultOrganization();
	}
	ensureDefaultOrganization() {
		return this.orgs.ensureDefaultOrganization();
	}
	assignOrphanWorkspacesToDefaultOrganization() {
		return this.workspaces.assignOrphanWorkspacesToDefaultOrganization();
	}
	getOrganization(id: string) {
		return this.orgs.getOrganization(id);
	}
	listOrganizations() {
		return this.orgs.listOrganizations();
	}
	upsertWorkspace(input: Parameters<WorkspaceRepo["upsertWorkspace"]>[0]) {
		return this.workspaces.upsertWorkspace(input);
	}
	updateWorkspace(id: string, patch: Parameters<WorkspaceRepo["updateWorkspace"]>[1]) {
		return this.workspaces.updateWorkspace(id, patch);
	}
	getWorkspace(id: string) {
		return this.workspaces.getWorkspace(id);
	}
	listWorkspaces() {
		return this.workspaces.listWorkspaces();
	}
	hasWorkspaceScopeConflict(workspaceId: string) {
		return this.workspaces.hasWorkspaceScopeConflict(workspaceId);
	}
	setWorkspaceAccess(
		workspaceId: string,
		visibility: Parameters<WorkspaceRepo["setWorkspaceAccess"]>[1],
		allowedUserIds: string[],
	) {
		return this.workspaces.setWorkspaceAccess(workspaceId, visibility, allowedUserIds);
	}
	listWorkspaceMemberIds(workspaceId: string) {
		return this.workspaces.listWorkspaceMemberIds(workspaceId);
	}
	isWorkspaceMember(workspaceId: string, userId: string) {
		return this.workspaces.isWorkspaceMember(workspaceId, userId);
	}

	// ---- Platform Users, Sessions, Settings & Audit ----
	ensureLocalBootstrapAdmin(defaultName?: string) {
		return this.userAuth.ensureLocalBootstrapAdmin(defaultName);
	}
	hasPasswordedAdmin() {
		return this.userAuth.hasPasswordedAdmin();
	}
	setupInitialAdmin(input: Parameters<UserAuthRepo["setupInitialAdmin"]>[0]) {
		return this.userAuth.setupInitialAdmin(input);
	}
	createUser(input: Parameters<UserAuthRepo["createUser"]>[0]) {
		return this.userAuth.createUser(input);
	}
	authenticateUser(email: string, password: string) {
		return this.userAuth.authenticateUser(email, password);
	}
	getUserById(id: string) {
		return this.userAuth.getUserById(id);
	}
	getUserByEmail(email: string) {
		return this.userAuth.getUserByEmail(email);
	}
	listUsers() {
		return this.userAuth.listUsers();
	}
	updateUser(userId: string, patch: Parameters<UserAuthRepo["updateUser"]>[1]) {
		return this.userAuth.updateUser(userId, patch);
	}
	createSession(userId: string, meta?: Parameters<UserAuthRepo["createSession"]>[1]) {
		return this.userAuth.createSession(userId, meta);
	}
	getSessionAndUserByToken(rawToken: string) {
		return this.userAuth.getSessionAndUserByToken(rawToken);
	}
	getSessionAndUserByHash(sessionHash: string) {
		return this.userAuth.getSessionAndUserByHash(sessionHash);
	}
	revokeSessionByToken(rawToken: string) {
		return this.userAuth.revokeSessionByToken(rawToken);
	}
	revokeAllUserSessions(userId: string) {
		return this.userAuth.revokeAllUserSessions(userId);
	}
	createAccessToken(userId: string, input: Parameters<UserAuthRepo["createAccessToken"]>[1]) {
		return this.userAuth.createAccessToken(userId, input);
	}
	listUserAccessTokens(userId: string) {
		return this.userAuth.listUserAccessTokens(userId);
	}
	getAccessTokenAndUserByToken(rawToken: string) {
		return this.userAuth.getAccessTokenAndUserByToken(rawToken);
	}
	revokeAccessToken(userId: string, tokenId: string) {
		return this.userAuth.revokeAccessToken(userId, tokenId);
	}
	revokeAllUserAccessTokens(userId: string) {
		return this.userAuth.revokeAllUserAccessTokens(userId);
	}
	getPlatformSettings(defaultWorkspacesRoot?: string) {
		return this.userAuth.getPlatformSettings(defaultWorkspacesRoot);
	}
	updatePlatformSettings(
		patch: Parameters<UserAuthRepo["updatePlatformSettings"]>[0],
		defaultWorkspacesRoot?: string,
	) {
		return this.userAuth.updatePlatformSettings(patch, defaultWorkspacesRoot);
	}
	recordAuditLog(input: Parameters<UserAuthRepo["recordAuditLog"]>[0]) {
		return this.userAuth.recordAuditLog(input);
	}
	listAuditLogs(options?: Parameters<UserAuthRepo["listAuditLogs"]>[0]) {
		return this.userAuth.listAuditLogs(options);
	}

	// ---- Organization Members, Invites & Upload ACL ----
	upsertOrgMember(input: Parameters<OrgRbacRepo["upsertOrgMember"]>[0]) {
		return this.orgRbac.upsertOrgMember(input);
	}
	removeOrgMember(orgId: string, userId: string) {
		return this.orgRbac.removeOrgMember(orgId, userId);
	}
	getOrgMembership(orgId: string, userId: string) {
		return this.orgRbac.getOrgMembership(orgId, userId);
	}
	listOrgMembers(orgId: string) {
		return this.orgRbac.listOrgMembers(orgId);
	}
	listUserOrganizations(userId: string) {
		return this.orgRbac.listUserOrganizations(userId);
	}
	countOwnedOrganizations(userId: string) {
		return this.orgRbac.countOwnedOrganizations(userId);
	}
	createOrgInvite(input: Parameters<OrgRbacRepo["createOrgInvite"]>[0]) {
		return this.orgRbac.createOrgInvite(input);
	}
	listOrgInvites(orgId: string) {
		return this.orgRbac.listOrgInvites(orgId);
	}
	revokeOrgInvite(orgId: string, inviteId: string) {
		return this.orgRbac.revokeOrgInvite(orgId, inviteId);
	}
	peekOrgInviteByToken(rawToken: string) {
		return this.orgRbac.peekOrgInviteByToken(rawToken);
	}
	consumeOrgInviteByToken(rawToken: string, userId: string) {
		return this.orgRbac.consumeOrgInviteByToken(rawToken, userId);
	}
	recordUpload(input: Parameters<OrgRbacRepo["recordUpload"]>[0]) {
		return this.orgRbac.recordUpload(input);
	}
	getUploadRecord(filename: string) {
		return this.orgRbac.getUploadRecord(filename);
	}
}
