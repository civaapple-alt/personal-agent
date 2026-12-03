import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	createUnifiedSpaceTools,
	resolveUnifiedSpaceId,
} from "../packages/server/src/orchestrator/unified/space-tools.ts";
import { canAccessSpace, canWriteSpace } from "../packages/server/src/server/acl.ts";
import type { RequestActor } from "../packages/server/src/server/auth.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import {
	orgSpaceId,
	projectSpaceId,
	SpacePathError,
	SpacePermissionError,
	userSpaceId,
} from "../packages/server/src/storage/repos/space-repo.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";
import { resolveScopedSpaceRelativeDir, SpaceFileStore } from "../packages/server/src/storage/space-file-store.ts";

import type { PlatformUser } from "../packages/server/src/storage/types.ts";

function makeUserActor(user: PlatformUser): RequestActor {
	return {
		authKind: "session",
		collaborator: {
			id: user.id,
			orgId: null,
			name: user.displayName,
			roleTitle: "",
			permissionRole: user.platformRole === "super_admin" ? "owner" : "collaborator",
			createdAt: user.createdAt,
			updatedAt: user.updatedAt,
		},
		user,
		viaToken: false,
	};
}

describe("SpaceFileStore & Directory-Isolated Space (P-1010 S1)", () => {
	it("maps project and scoped spaces to plain directories without creating .git repos", async () => {
		const root = mkdtempSync(join(tmpdir(), "pa-space-file-"));
		try {
			assert.equal(resolveScopedSpaceRelativeDir("spc_prj_proj_abc"), "proj_abc");
			assert.equal(resolveScopedSpaceRelativeDir("spc_org_org_1"), join("orgs", "org_1"));
			assert.equal(resolveScopedSpaceRelativeDir("spc_ws_ws_1"), join("workspaces", "ws_1"));
			assert.equal(resolveScopedSpaceRelativeDir("spc_usr_usr_1"), join("users", "usr_1"));
			assert.equal(resolveScopedSpaceRelativeDir("spc_custom_1"), join("custom", "spc_custom_1"));

			const db = openPersonalAgentDatabase(":memory:");
			const store = new PersonalAgentStore(db, { spacesDir: root });
			const owner = store.ensureLocalBootstrapAdmin("Local Owner");

			const projectId = "proj_alpha";
			const projectSpace = store.spaces.ensureProjectSpace({
				id: projectId,
				name: "Alpha",
				orgId: null,
				ownerUserId: owner.id,
				createdBy: owner.id,
			});
			assert.equal(projectSpace.id, projectSpaceId(projectId));

			const doc = await store.spaces.createDocument({
				spaceId: projectSpace.id,
				ownerDir: "main",
				title: "Architecture Plan",
				docType: "docs",
				content: "# Plan\nInitial draft",
				actorId: "main",
			});

			assert.equal(doc.ownerDir, "main");
			assert.equal(doc.docType, "docs");
			assert.equal(doc.revision, 1);
			assert.match(doc.filePath, /^main\/docs\/doc_.*\.md$/);

			const physicalSpaceDir = join(root, projectId);
			assert.equal(existsSync(join(physicalSpaceDir, ".git")), false);
			assert.equal(readFileSync(join(physicalSpaceDir, doc.filePath), "utf8"), "# Plan\nInitial draft");

			// Optimistic revision update succeeds with matching revision and rejects stale revision
			const updated = await store.spaces.updateDocument(doc.id, {
				revision: 1,
				title: "Architecture Plan v2",
				docType: "docs",
				content: "# Plan\nRevised",
				actorId: "main",
			});
			assert.ok(updated);
			assert.equal(updated.revision, 2);

			const stale = await store.spaces.updateDocument(doc.id, {
				revision: 1,
				title: "Stale",
				content: "stale",
				actorId: "main",
			});
			assert.equal(stale, null);
			db.close();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("enforces agent directory isolation: write own dir OK, write other dir 403, read any dir OK", async () => {
		const root = mkdtempSync(join(tmpdir(), "pa-space-iso-"));
		try {
			const db = openPersonalAgentDatabase(":memory:");
			const store = new PersonalAgentStore(db, { spacesDir: root });
			const owner = store.ensureLocalBootstrapAdmin("Owner");

			const projectId = "proj_iso";
			const projectSpace = store.spaces.ensureProjectSpace({
				id: projectId,
				name: "Isolation Project",
				orgId: null,
				ownerUserId: owner.id,
				createdBy: owner.id,
			});
			const { project } = store.unified.createProject({
				id: projectId,
				name: "Isolation Project",
				sharedSpaceId: projectSpace.id,
				createdByUserId: owner.id,
			});

			const mainTools = createUnifiedSpaceTools({
				store,
				spaceId: projectSpace.id,
				cwd: root,
				actorId: "main",
				actorName: "Main Agent",
				allowedOwnerDir: "main",
				canSaveSpace: true,
			});
			const scoutTools = createUnifiedSpaceTools({
				store,
				spaceId: projectSpace.id,
				cwd: root,
				actorId: "scout",
				actorName: "@scout",
				allowedOwnerDir: "agents/scout",
				canSaveSpace: true,
			});
			const workerTools = createUnifiedSpaceTools({
				store,
				spaceId: projectSpace.id,
				cwd: root,
				actorId: "worker-1",
				actorName: "@worker-1",
				allowedOwnerDir: "agents/worker-1",
				canSaveSpace: true,
			});

			// Main writes to main/docs/
			const mainSaved = (await mainTools.saveSpacePage({
				title: "Main Brief",
				docType: "docs",
				content: "Main specification",
			})) as { page: { id: string; ownerDir: string; filePath: string } };
			assert.equal(mainSaved.page.ownerDir, "main");
			assert.ok(mainSaved.page.filePath.startsWith("main/docs/"));

			// Subagent scout writes to its own agents/scout/artifacts/ directory
			const scoutSaved = (await scoutTools.saveSpacePage({
				title: "Scout Research",
				docType: "artifacts",
				content: "Findings from scout",
			})) as { page: { id: string; ownerDir: string; filePath: string } };
			assert.equal(scoutSaved.page.ownerDir, "agents/scout");
			assert.ok(scoutSaved.page.filePath.startsWith("agents/scout/artifacts/"));

			// Subagent scout CAN read Main's document and all documents in the project space
			const scoutReadMain = (await scoutTools.readSpace({ pageId: mainSaved.page.id })) as {
				page: { title: string; content: string };
			};
			assert.equal(scoutReadMain.page.title, "Main Brief");
			assert.equal(scoutReadMain.page.content, "Main specification");

			// Worker CAN read Scout's artifact
			const workerReadScout = (await workerTools.readSpace({ pageId: scoutSaved.page.id })) as {
				page: { title: string; content: string };
			};
			assert.equal(workerReadScout.page.title, "Scout Research");

			// Subagent scout CANNOT write into main/ or agents/worker-1/ (403 SpacePermissionError)
			await assert.rejects(
				() =>
					scoutTools.saveSpacePage({
						title: "Unauthorized Main Write",
						ownerDir: "main",
						content: "nope",
					}),
				(err: unknown) => err instanceof SpacePermissionError && err.statusCode === 403,
			);
			await assert.rejects(
				() =>
					scoutTools.saveSpacePage({
						title: "Unauthorized Worker Write",
						ownerDir: "agents/worker-1",
						content: "nope",
					}),
				(err: unknown) => err instanceof SpacePermissionError && err.statusCode === 403,
			);
			await assert.rejects(
				() =>
					scoutTools.saveSpacePage({
						pageId: mainSaved.page.id,
						title: "Overwrite Main Doc",
						content: "hacked",
					}),
				(err: unknown) => err instanceof SpacePermissionError && err.statusCode === 403,
			);

			// Non-Project specialists share the user Space with Main when unbound;
			// Project-bound subagents still resolve the project Space.
			const userFallback = resolveUnifiedSpaceId(store, {
				projectId: null,
				workspaceId: null,
				userId: owner.id,
				isSubagent: true,
			});
			assert.equal(userFallback, store.spaces.ensureUserSpace({ id: owner.id, displayName: owner.displayName }).id);
			assert.equal(
				resolveUnifiedSpaceId(store, {
					projectId: project.id,
					workspaceId: null,
					userId: owner.id,
					isSubagent: true,
				}),
				projectSpace.id,
			);
			db.close();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("rejects path traversal and symlink escapes with SpacePathError (400)", async () => {
		const root = mkdtempSync(join(tmpdir(), "pa-space-sec-"));
		const outsideDir = mkdtempSync(join(tmpdir(), "pa-space-outside-"));
		try {
			const outsideSecret = join(outsideDir, "secret.txt");
			writeFileSync(outsideSecret, "TOP_SECRET", "utf8");

			const fileStore = new SpaceFileStore(root);
			const spaceId = "spc_prj_sec_test";
			const spaceDir = await fileStore.ensureSpaceDir(spaceId);
			const scoutDocsDir = join(spaceDir, "agents", "scout", "docs");
			mkdirSync(scoutDocsDir, { recursive: true });

			// Path traversal attempts rejected with 400
			await assert.rejects(
				() =>
					fileStore.writeDocument({
						spaceId,
						ownerDir: "agents/scout",
						filePath: "agents/scout/docs/../../main/evil.md",
						content: "evil",
					}),
				(err: unknown) => err instanceof SpacePathError && err.statusCode === 400,
			);
			await assert.rejects(
				() => fileStore.readDocument(spaceId, "../escape.txt"),
				(err: unknown) => err instanceof SpacePathError && err.statusCode === 400,
			);
			await assert.rejects(
				() => fileStore.readDocument(spaceId, "/etc/passwd"),
				(err: unknown) => err instanceof SpacePathError && err.statusCode === 400,
			);

			// Symlink file escape rejected on read & write with 400
			const symlinkFile = join(scoutDocsDir, "link.md");
			symlinkSync(outsideSecret, symlinkFile);
			await assert.rejects(
				() => fileStore.readDocument(spaceId, "agents/scout/docs/link.md"),
				(err: unknown) => err instanceof SpacePathError && err.statusCode === 400,
			);
			await assert.rejects(
				() =>
					fileStore.writeDocument({
						spaceId,
						ownerDir: "agents/scout",
						filePath: "agents/scout/docs/link.md",
						content: "overwrite outside",
					}),
				(err: unknown) => err instanceof SpacePathError && err.statusCode === 400,
			);

			// Symlink directory escape rejected with 400
			const symlinkDir = join(spaceDir, "agents", "scout", "escaped_dir");
			symlinkSync(outsideDir, symlinkDir);
			await assert.rejects(
				() =>
					fileStore.writeDocument({
						spaceId,
						ownerDir: "agents/scout",
						filePath: "agents/scout/escaped_dir/pwn.md",
						content: "pwned",
					}),
				(err: unknown) => err instanceof SpacePathError && err.statusCode === 400,
			);
			assert.equal(readFileSync(outsideSecret, "utf8"), "TOP_SECRET");
		} finally {
			rmSync(root, { recursive: true, force: true });
			rmSync(outsideDir, { recursive: true, force: true });
		}
	});

	it("supports folder entries, promote to folder, and project viewer read-only Space ACL", async () => {
		const root = mkdtempSync(join(tmpdir(), "pa-space-acl-"));
		try {
			const db = openPersonalAgentDatabase(":memory:");
			const store = new PersonalAgentStore(db, { spacesDir: root });
			const org = store.upsertOrganization({ name: "Alpha Org" });
			const owner = store.createUser({
				email: "owner@alpha.test",
				displayName: "Owner",
				password: "Password123!",
				platformRole: "user",
			});
			const viewer = store.createUser({
				email: "viewer@alpha.test",
				displayName: "Viewer",
				password: "Password123!",
				platformRole: "user",
			});
			store.upsertOrgMember({ orgId: org.id, userId: owner.id, orgRole: "org_owner" });
			// Note: viewer is an org_member at the org level, but strictly a "viewer" on this Project
			store.upsertOrgMember({ orgId: org.id, userId: viewer.id, orgRole: "org_member" });

			const projectId = "proj_acl";
			const space = store.spaces.ensureProjectSpace({
				id: projectId,
				name: "ACL Project",
				orgId: org.id,
				ownerUserId: null,
				createdBy: owner.id,
			});
			store.unified.createProject({
				id: projectId,
				name: "ACL Project",
				orgId: org.id,
				sharedSpaceId: space.id,
				createdByUserId: owner.id,
			});
			store.unified.upsertProjectMember(projectId, viewer.id, "viewer");

			const ownerActor = makeUserActor(owner);
			const viewerActor = makeUserActor(viewer);

			assert.equal(canAccessSpace(store, ownerActor, space), true);
			assert.equal(canWriteSpace(store, ownerActor, space), true);
			assert.equal(canAccessSpace(store, viewerActor, space), true);
			assert.equal(canWriteSpace(store, viewerActor, space), false);

			// Folder promote & sub-files
			const doc = await store.spaces.createDocument({
				spaceId: space.id,
				ownerDir: "main",
				title: "Interactive Demo",
				docType: "artifacts",
				content: "# Demo",
				actorId: owner.id,
			});
			const promoted = await store.spaces.promoteDocumentToFolder(doc.id, { actorId: owner.id });
			assert.ok(promoted);
			assert.equal(promoted.entryKind, "folder");
			const written = await store.spaces.writeDocumentFile(doc.id, {
				subPath: "index.html",
				content: "<h1>Hello</h1>",
				actorId: owner.id,
			});
			assert.ok(written);
			assert.equal(written.previewEntryPath, "index.html");
			assert.equal(await store.spaces.readDocumentFile(doc.id, "index.html"), "<h1>Hello</h1>");

			// Org & user default spaces still isolate properly
			store.spaces.ensureAllDefaultSpaces();
			const orgSp = store.spaces.getSpace(orgSpaceId(org.id));
			const ownerPersonal = store.spaces.getSpace(userSpaceId(owner.id));
			assert.ok(orgSp && ownerPersonal);
			assert.equal(canAccessSpace(store, viewerActor, ownerPersonal), false);
			db.close();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
