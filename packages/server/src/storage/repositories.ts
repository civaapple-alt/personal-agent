import type { DatabaseSync } from "node:sqlite";
import { BoardRepo } from "./repos/board-repo.ts";
import { runInImmediateTransaction } from "./repos/board-types.ts";
import { MatterRepo } from "./repos/matter-repo.ts";
import { MemberRepo } from "./repos/member-repo.ts";
import { OrgRbacRepo } from "./repos/org-rbac-repo.ts";
import { OrganizationRepo } from "./repos/organization-repo.ts";
import { SessionRepo } from "./repos/session-repo.ts";
import { SkillTrustRepo } from "./repos/skill-trust-repo.ts";
import { SpaceRepo } from "./repos/space-repo.ts";
import { UnifiedRepo, UnifiedRepoError } from "./repos/unified-repo.ts";
import { UserAuthRepo } from "./repos/user-auth-repo.ts";
import { WorkspaceFolderRepo } from "./repos/workspace-folder-repo.ts";
import { WorkspaceRepo } from "./repos/workspace-repo.ts";
import { SpaceGitStore } from "./space-git-store.ts";

export {
	DEFAULT_LOCAL_ADMIN_USER_ID,
	DEFAULT_ORGANIZATION_ID,
	DEFAULT_ORGANIZATION_NAME,
	defaultMemberGitName,
	resolveEffectiveGitIdentity,
	slugifyOrganizationName,
	toPublicUser,
} from "./repos/helpers.ts";
export { UnifiedRepo, UnifiedRepoError };
export { WorkspaceMutationError } from "./repos/workspace-repo.ts";

/** Unified SQLite store facade delegating to domain-focused repositories. */
export class PersonalAgentStore {
	private readonly db: DatabaseSync;
	private readonly members: MemberRepo;
	readonly unified: UnifiedRepo;
	private readonly orgs: OrganizationRepo;
	private readonly workspaces: WorkspaceRepo;
	private readonly matters: MatterRepo;
	private readonly sessions: SessionRepo;
	private readonly userAuth: UserAuthRepo;
	private readonly orgRbac: OrgRbacRepo;
	readonly spaces: SpaceRepo;
	readonly workspaceFolders: WorkspaceFolderRepo;
	readonly skillTrust: SkillTrustRepo;
	readonly board: BoardRepo;

	constructor(db: DatabaseSync, options?: { spacesDir?: string }) {
		this.db = db;
		this.spaces = new SpaceRepo(db, new SpaceGitStore(options?.spacesDir));
		this.workspaceFolders = new WorkspaceFolderRepo(db);
		this.skillTrust = new SkillTrustRepo(db);
		this.board = new BoardRepo(db);
		this.unified = new UnifiedRepo(db);
		this.members = new MemberRepo(db);
		this.orgs = new OrganizationRepo(db);
		this.workspaces = new WorkspaceRepo(db, this.orgs);
		this.matters = new MatterRepo(db, this.members, this.orgs, this.workspaces, this.board);
		this.sessions = new SessionRepo(db);
		this.userAuth = new UserAuthRepo(db);
		this.orgRbac = new OrgRbacRepo(db, this.members);
	}

	/** Exposes the underlying SQLite handle for 0.10.0 unified runtime state. */
	getDatabase(): DatabaseSync {
		return this.db;
	}

	// ---- Members ----
	upsertMember(input: Parameters<MemberRepo["upsertMember"]>[0]) {
		return this.members.upsertMember(input);
	}
	updateMemberIdentity(memberId: string, patch: Parameters<MemberRepo["updateMemberIdentity"]>[1]) {
		return this.members.updateMemberIdentity(memberId, patch);
	}
	getMember(id: string) {
		return this.members.getMember(id);
	}
	listMembers() {
		return this.members.listMembers();
	}
	getPrimaryContact() {
		return this.members.getPrimaryContact();
	}
	setPrimaryContact(memberId: string) {
		return this.members.setPrimaryContact(memberId);
	}
	deleteMember(memberId: string) {
		return this.members.deleteMember(memberId);
	}
	countPersonalRoles(userId: string) {
		return this.members.countPersonalRoles(userId);
	}
	isRoleTemplateRemoved(templateId: string) {
		return this.members.isRoleTemplateRemoved(templateId);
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

	// ---- Collaborators ----
	// ---- Matters & Messages ----
	createMatter(input: Parameters<MatterRepo["createMatter"]>[0]) {
		return this.matters.createMatter(input);
	}
	getMatter(id: string) {
		return this.matters.getMatter(id);
	}
	listMatters() {
		return this.matters.listMatters();
	}
	updateMatterStatus(matterId: string, status: Parameters<MatterRepo["updateMatterStatus"]>[1], summary?: string) {
		return this.matters.updateMatterStatus(matterId, status, summary);
	}
	persistBoardRunOutcome(input: {
		matterId: string;
		status: Parameters<MatterRepo["updateMatterStatus"]>[1];
		summary: string;
		terminationEvent?: Parameters<BoardRepo["appendEvent"]>[0];
		leadingMessages?: Array<Parameters<MatterRepo["appendMessage"]>[0]>;
		finalMessage?: Parameters<MatterRepo["appendMessage"]>[0];
	}) {
		if (input.terminationEvent && input.terminationEvent.matterId !== input.matterId) {
			throw new Error("Board run termination event must belong to the finalized matter");
		}
		for (const message of [...(input.leadingMessages ?? []), ...(input.finalMessage ? [input.finalMessage] : [])]) {
			if (message.matterId !== input.matterId) {
				throw new Error("Board run messages must belong to the finalized matter");
			}
		}
		return runInImmediateTransaction(this.db, () => {
			const terminationEvent = input.terminationEvent ? this.board.appendEvent(input.terminationEvent) : null;
			const matter = this.matters.updateMatterStatus(input.matterId, input.status, input.summary);
			for (const message of input.leadingMessages ?? []) this.matters.appendMessage(message);
			const finalMessage = input.finalMessage ? this.matters.appendMessage(input.finalMessage) : null;
			return { matter, terminationEvent, finalMessage };
		});
	}
	updateMatterWorkspace(matterId: string, workspaceId: string | null) {
		return this.matters.updateMatterWorkspace(matterId, workspaceId);
	}
	updateMatterOrganization(matterId: string, orgId: string | null) {
		return this.matters.updateMatterOrganization(matterId, orgId);
	}
	updateMatterObservers(matterId: string, observerMemberIds: string[]) {
		return this.matters.updateMatterObservers(matterId, observerMemberIds);
	}
	updateMatterObserversEnabled(matterId: string, enabled: boolean) {
		return this.matters.updateMatterObserversEnabled(matterId, enabled);
	}
	updateMatterAiMembers(matterId: string, aiMemberIds: string[] | null) {
		return this.matters.updateMatterAiMembers(matterId, aiMemberIds);
	}
	updateMatterConsultMembers(matterId: string, consultMemberIds: string[] | null) {
		return this.matters.updateMatterConsultMembers(matterId, consultMemberIds);
	}
	updateMatterDiscussionAiEnabled(matterId: string, enabled: boolean) {
		return this.matters.updateMatterDiscussionAiEnabled(matterId, enabled);
	}
	updateMatterCollaborators(matterId: string, collaboratorIds: string[]) {
		return this.matters.updateMatterCollaborators(matterId, collaboratorIds);
	}
	addMatterCollaborator(matterId: string, collaboratorId: string) {
		return this.matters.addMatterCollaborator(matterId, collaboratorId);
	}
	updateMatterLead(matterId: string, memberId: string) {
		return this.matters.updateMatterLead(matterId, memberId);
	}
	getMessage(messageId: string) {
		return this.matters.getMessage(messageId);
	}
	updateMessageMetadata(messageId: string, metadata: Record<string, unknown>) {
		return this.matters.updateMessageMetadata(messageId, metadata);
	}
	transitionAiRequest(...args: Parameters<MatterRepo["transitionAiRequest"]>) {
		return this.matters.transitionAiRequest(...args);
	}
	transitionHumanDecision(...args: Parameters<MatterRepo["transitionHumanDecision"]>) {
		return this.matters.transitionHumanDecision(...args);
	}
	appendMessage(input: Parameters<MatterRepo["appendMessage"]>[0]) {
		return this.matters.appendMessage(input);
	}
	listMessages(matterId: string, channel?: Parameters<MatterRepo["listMessages"]>[1]) {
		return this.matters.listMessages(matterId, channel);
	}

	// ---- Split Events & Matter Board ----
	getMatterBoardMeta(matterId: string) {
		return this.board.getMatterBoardMeta(matterId);
	}
	updateMatterBoardMeta(matterId: string, patch: Parameters<BoardRepo["updateMatterBoardMeta"]>[1]) {
		this.board.updateMatterBoardMeta(matterId, patch);
		return this.matters.getMatter(matterId)!;
	}
	appendEvent(input: Parameters<BoardRepo["appendEvent"]>[0]) {
		return this.board.appendEvent(input);
	}
	listEvents(matterId: string, options?: Parameters<BoardRepo["listEvents"]>[1]) {
		return this.board.listEvents(matterId, options);
	}
	createBoardPost(input: Parameters<BoardRepo["createBoardPost"]>[0]) {
		return this.board.createBoardPost(input);
	}
	createUserBoardPostAndApplyWaitState(input: Parameters<BoardRepo["createBoardPost"]>[0]) {
		if (input.authorType !== "user") throw new Error("User Board posts must have authorType 'user'");
		return runInImmediateTransaction(this.db, () => {
			const post = this.board.createBoardPost(input);
			const matter = this.matters.getMatter(input.matterId);
			const matterStatusChanged = matter?.status === "waiting_user";
			if (matterStatusChanged) this.matters.updateMatterStatus(input.matterId, "open");

			const members = this.board.listBoardMembers(input.matterId);
			const resumedMembers = members.flatMap((member) => {
				if (
					member.status !== "blocked_human" ||
					(post.mentions.length > 0 && !post.mentions.includes(member.agentId))
				) {
					return [];
				}
				const resumed = this.board.updateBoardMemberState(input.matterId, member.agentId, { status: "waiting" });
				return resumed ? [resumed] : [];
			});
			return { post, matterStatusChanged, members, resumedMembers };
		});
	}
	createAgentBoardClarificationAndApplyWaitState(input: {
		post: Parameters<BoardRepo["createBoardPost"]>[0];
		coordinatorMemberId: string;
		repoPath: string;
		sourceUserMessageId: string;
	}) {
		if (
			input.post.authorType !== "agent" ||
			input.post.kind !== "clarification" ||
			!(input.post.mentions ?? []).includes("user")
		) {
			throw new Error("Atomic human clarification must be an agent Board post that mentions the user");
		}
		return runInImmediateTransaction(this.db, () => {
			const post = this.board.createBoardPost(input.post);
			const member = this.board.updateBoardMemberState(post.matterId, post.authorId, { status: "blocked_human" });
			if (!member) throw new Error(`Board clarification author is not a member: ${post.authorId}`);
			const matter = this.matters.updateMatterStatus(post.matterId, "waiting_user");
			const message = this.matters.appendMessage({
				matterId: post.matterId,
				channel: "user",
				senderType: "member",
				senderId: input.coordinatorMemberId,
				content: post.body ? `${post.summary}\n\n${post.body}` : post.summary,
				metadata: {
					workspaceId: post.workspaceId,
					repoPath: input.repoPath,
					orgId: post.orgId,
					sourceUserMessageId: input.sourceUserMessageId,
					boardPostNo: post.postNo,
					humanDecision: {
						version: 1,
						status: "pending",
						revision: 1,
						requests: [
							{
								id: `bclar_${post.postNo}`,
								kind: "clarification",
								question: post.summary,
								context: post.body || undefined,
							},
						],
					},
				},
			});
			return { post, member, matter, message };
		});
	}
	listBoardPostSummaries(matterId: string, options?: Parameters<BoardRepo["listBoardPostSummaries"]>[1]) {
		return this.board.listBoardPostSummaries(matterId, options);
	}
	listBoardPosts(matterId: string) {
		return this.board.listBoardPosts(matterId);
	}
	getBoardPost(matterId: string, postNo: number) {
		return this.board.getBoardPost(matterId, postNo);
	}
	getBoardPostBySourceMessageId(matterId: string, sourceMessageId: string) {
		return this.board.getBoardPostBySourceMessageId(matterId, sourceMessageId);
	}
	getLatestBoardPostNo(matterId: string) {
		return this.board.getLatestBoardPostNo(matterId);
	}
	upsertBoardMember(input: Parameters<BoardRepo["upsertBoardMember"]>[0]) {
		return this.board.upsertBoardMember(input);
	}
	getBoardMember(matterId: string, agentId: string) {
		return this.board.getBoardMember(matterId, agentId);
	}
	listBoardMembers(matterId: string) {
		return this.board.listBoardMembers(matterId);
	}
	markWorkingBoardMembersInterrupted(matterId: string) {
		return runInImmediateTransaction(this.db, () => {
			const interrupted = this.board.markWorkingMembersInterrupted(matterId, () =>
				this.sessions.hasLiveMatterLease(matterId),
			);
			if (interrupted.length === 0) return interrupted;

			const interruptedAgentIds = interrupted.map((member) => member.agentId);
			this.matters.appendMessage({
				matterId,
				channel: "user",
				senderType: "system",
				senderId: "orchestrator",
				content: `宿主在上次运行期间意外停止，Board 协作已中断。已暂停成员：${interruptedAgentIds.map((id) => `@${id}`).join(", ")}。请检查未处理帖子和外部操作结果，再手动恢复；系统不会自动重放操作。`,
				metadata: {
					boardRecovery: {
						reason: "host_restart_interrupted",
						interruptedAgentIds,
					},
				},
			});
			return interrupted;
		});
	}
	updateBoardMemberState(
		matterId: string,
		agentId: string,
		patch: Parameters<BoardRepo["updateBoardMemberState"]>[2],
	) {
		return this.board.updateBoardMemberState(matterId, agentId, patch);
	}

	// ---- Worker Sessions & Leases ----
	recordWorkerSession(input: Parameters<SessionRepo["recordWorkerSession"]>[0]) {
		return this.sessions.recordWorkerSession(input);
	}
	findWorkerSession(matterId: string, memberId: string, contextKey: string, workspaceId: string | null) {
		return this.sessions.findWorkerSession(matterId, memberId, contextKey, workspaceId);
	}

	listWorkerSessions(options?: { matterId?: string; memberId?: string; limit?: number }) {
		return this.sessions.listWorkerSessions(options);
	}
	finishWorkerSession(id: string, status: "idle" | "closed") {
		return this.sessions.finishWorkerSession(id, status);
	}
	hasLiveMatterLease(matterId: string) {
		return this.sessions.hasLiveMatterLease(matterId);
	}
	acquireMatterLease(matterId: string, ownerId: string) {
		return this.sessions.acquireMatterLease(matterId, ownerId);
	}
	releaseMatterLease(matterId: string, ownerId: string) {
		return this.sessions.releaseMatterLease(matterId, ownerId);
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

	// ---- Organization Members, Invites, Org AI Roles, Workspace & Upload ACL ----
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
	hasOrgAiRolesConfigured(orgId: string) {
		return this.orgRbac.hasOrgAiRolesConfigured(orgId);
	}

	enableNewGlobalRolesForOrg(orgId: string, memberIds: string[]) {
		this.orgRbac.enableNewGlobalRolesForOrg(orgId, memberIds);
	}
	listOrgAiRoleConfigs(orgId: string) {
		return this.orgRbac.listOrgAiRoleConfigs(orgId);
	}
	setOrgAiPrimaryContact(orgId: string, memberId: string) {
		return this.orgRbac.setOrgAiPrimaryContact(orgId, memberId);
	}

	setOrgAiRolesBatch(
		orgId: string,
		roles: Parameters<OrgRbacRepo["setOrgAiRolesBatch"]>[1],
		useRoleGitIdentity?: boolean,
	) {
		return this.orgRbac.setOrgAiRolesBatch(orgId, roles, useRoleGitIdentity);
	}
	resolveEffectiveOrgMembers(orgId: string) {
		return this.orgRbac.resolveEffectiveOrgMembers(orgId);
	}
	resolveEffectiveOrgMembersForUser(orgId: string, userId?: string | null) {
		return this.orgRbac.resolveEffectiveOrgMembersForUser(orgId, userId);
	}
	resolveMemberForOrg(orgId: string | null | undefined, member: Parameters<OrgRbacRepo["resolveMemberForOrg"]>[1]) {
		return this.orgRbac.resolveMemberForOrg(orgId, member);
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
	recordUpload(input: Parameters<OrgRbacRepo["recordUpload"]>[0]) {
		return this.orgRbac.recordUpload(input);
	}
	getUploadRecord(filename: string) {
		return this.orgRbac.getUploadRecord(filename);
	}
	updateMatterModelSelection(...args: Parameters<MatterRepo["updateMatterModelSelection"]>) {
		return this.matters.updateMatterModelSelection(...args);
	}

	updateMatterVisibility(matterId: string, visibility: Parameters<MatterRepo["updateMatterVisibility"]>[1]) {
		return this.matters.updateMatterVisibility(matterId, visibility);
	}
}
