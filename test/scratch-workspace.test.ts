import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { PA_SCRATCH_WORKSPACE_ID, PA_SCRATCH_WORKSPACE_NAME } from "@pa/contracts";
import { ensureScratchWorkspace, resolveScratchWorkspaceDir } from "../packages/server/src/server/scratch-workspace.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";

describe("scratch workspace seed", () => {
	const tempDirs: string[] = [];

	after(async () => {
		for (const dir of tempDirs) {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("resolves PA_DEFAULT_WORKSPACE_DIR over ~/.pa/workspaces/default", () => {
		const custom = resolveScratchWorkspaceDir({
			envValue: "/tmp/pa-scratch-custom",
			homeDir: "/Users/demo",
		});
		assert.equal(custom, "/tmp/pa-scratch-custom");
		assert.equal(
			resolveScratchWorkspaceDir({ homeDir: "/Users/demo" }),
			"/Users/demo/.pa/workspaces/default",
		);
	});

	it("creates directory, AGENTS.md, and registers a fixed Workspace", async () => {
		const root = await mkdtemp(join(tmpdir(), "pa-scratch-"));
		tempDirs.push(root);
		const scratchDir = join(root, "default");
		const db = openPersonalAgentDatabase(":memory:");
		const store = new PersonalAgentStore(db);
		const org = store.ensureDefaultOrganization();

		const ws = ensureScratchWorkspace(store, {
			orgId: org.id,
			defaultWorkspaceDir: scratchDir,
		});
		assert.equal(ws.id, PA_SCRATCH_WORKSPACE_ID);
		assert.equal(ws.name, PA_SCRATCH_WORKSPACE_NAME);
		assert.equal(ws.repoPath, scratchDir);
		const agents = await readFile(join(scratchDir, "AGENTS.md"), "utf8");
		assert.match(agents, /临时问答/);

		const again = ensureScratchWorkspace(store, {
			orgId: org.id,
			defaultWorkspaceDir: scratchDir,
		});
		assert.equal(again.id, ws.id);
		assert.equal(store.listWorkspaces().filter((item) => item.name === PA_SCRATCH_WORKSPACE_NAME).length, 1);
	});
});
