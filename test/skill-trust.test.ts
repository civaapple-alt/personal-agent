import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	createPersonalAgentServer,
	DialogBroker,
	openPersonalAgentDatabase,
	PersonalAgentStore,
	PreviewManager,
} from "../packages/server/src/index.ts";

test("Skill discovery lists scoped disk Skills and preserves access controls", async () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-skill-trust-http-"));
	const skillsDir = join(dir, "skills");
	const repoDir = join(dir, "repo");
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const previewManager = new PreviewManager();
	const dialogBroker = new DialogBroker();

	const org = store.ensureDefaultOrganization();
	const admin = store.ensureLocalBootstrapAdmin("Owner");
	store.upsertOrgMember({ orgId: org.id, userId: admin.id, orgRole: "org_owner" });
	const ws = store.upsertWorkspace({ name: "demo-repo", repoPath: repoDir, orgId: org.id });

	// Seed a workspace skill under .agents/skills, a .pi/skills entry, and a personal skill
	mkdirSync(join(repoDir, ".agents/skills/repo-preflight/scripts"), { recursive: true });
	writeFileSync(
		join(repoDir, ".agents/skills/repo-preflight/SKILL.md"),
		"---\nname: repo-preflight\ndescription: Run repo preflight\n---\nBody\n",
	);
	writeFileSync(join(repoDir, ".agents/skills/repo-preflight/scripts/preflight.mjs"), "#!/usr/bin/env node\n");

	mkdirSync(join(repoDir, ".pi/skills/pi-local-helper"), { recursive: true });
	writeFileSync(
		join(repoDir, ".pi/skills/pi-local-helper/SKILL.md"),
		"---\nname: pi-local-helper\ndescription: Workspace .pi skill\n---\nPi Body\n",
	);

	mkdirSync(join(skillsDir, "users", admin.id, "my-digest"), { recursive: true });
	writeFileSync(
		join(skillsDir, "users", admin.id, "my-digest/SKILL.md"),
		"---\nname: my-digest\ndescription: Personal digest\n---\nBody\n",
	);

	const { server } = createPersonalAgentServer({
		store,
		previewManager,
		dialogBroker,
		skillsDir,
		readPiNativeSkills: async () => [
			{
				name: "poteto-mode",
				description: "Poteto agent style",
				source: "git:github.com/backnotprop/pstack",
				scope: "user",
				origin: "package",
				filePath: "/Users/owner/.pi/agent/git/pstack/skills/poteto-mode/SKILL.md",
			},
			{
				name: "frontend-design",
				description: "Frontend design skill",
				source: "local",
				scope: "user",
				origin: "top-level",
				filePath: "/Users/owner/.agents/skills/frontend-design/SKILL.md",
			},
		],
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const baseUrl = `http://127.0.0.1:${address.port}`;

	try {
		const listRes = await fetch(`${baseUrl}/api/skills`);
		assert.equal(listRes.status, 200);
		const listJson = (await listRes.json()) as {
			skills: Array<{
				scope: string;
				scopeId: string;
				name: string;
				scripts: string[];
			}>;
			piNativeSkills: Array<{
				name: string;
				source: string;
				origin: string;
				filePath: string | null;
			}>;
			piNativeSkillsError: string | null;
		};
		assert.equal(listJson.piNativeSkillsError, null);
		assert.equal(listJson.piNativeSkills.length, 2);
		assert.ok(listJson.piNativeSkills.some((s) => s.name === "frontend-design" && s.source === "local"));
		assert.ok(listJson.piNativeSkills.some((s) => s.name === "poteto-mode" && s.origin === "package"));
		const wsSkill = listJson.skills.find((s) => s.scope === "workspace" && s.name === "repo-preflight");
		const wsPiSkill = listJson.skills.find((s) => s.scope === "workspace" && s.name === "pi-local-helper");
		const personalSkill = listJson.skills.find((s) => s.scope === "personal" && s.name === "my-digest");
		assert.ok(wsSkill);
		assert.ok(wsPiSkill);
		assert.deepEqual(wsSkill.scripts, ["scripts/preflight.mjs"]);
		assert.ok(personalSkill);

		const retiredPatch = await fetch(`${baseUrl}/api/skills`, { method: "PATCH" });
		assert.equal(retiredPatch.status, 404);
		const oldPolicyPatch = await fetch(`${baseUrl}/api/skills/trust`, { method: "PATCH" });
		assert.equal(oldPolicyPatch.status, 404);

		// Read-only detail endpoint returns SKILL.md and scripts/*
		const detailRes = await fetch(
			`${baseUrl}/api/skills/detail?scope=workspace&scopeId=${encodeURIComponent(ws.id)}&skillName=repo-preflight`,
		);
		assert.equal(detailRes.status, 200);
		const detailJson = (await detailRes.json()) as {
			detail: { name: string; content: string; scripts: Array<{ path: string; content: string }> };
		};
		assert.equal(detailJson.detail.name, "repo-preflight");
		assert.match(detailJson.detail.content, /Run repo preflight/);
		assert.equal(detailJson.detail.scripts.length, 1);
		assert.equal(detailJson.detail.scripts[0]?.path, "scripts/preflight.mjs");
		assert.match(detailJson.detail.scripts[0]?.content ?? "", /#!\/usr\/bin\/env node/);

		const piDetailRes = await fetch(
			`${baseUrl}/api/skills/detail?scope=workspace&scopeId=${encodeURIComponent(ws.id)}&skillName=pi-local-helper`,
		);
		assert.equal(piDetailRes.status, 200);
		const piDetailJson = (await piDetailRes.json()) as { detail: { name: string; content: string } };
		assert.equal(piDetailJson.detail.name, "pi-local-helper");
		assert.match(piDetailJson.detail.content, /Pi Body/);

		// Invalid skill name or unauthorized personal scope is rejected
		const badNameRes = await fetch(
			`${baseUrl}/api/skills/detail?scope=workspace&scopeId=${encodeURIComponent(ws.id)}&skillName=../evil`,
		);
		assert.equal(badNameRes.status, 400);

		const forbiddenRes = await fetch(
			`${baseUrl}/api/skills/detail?scope=personal&scopeId=someone-else&skillName=my-digest`,
		);
		assert.equal(forbiddenRes.status, 403);

		const missingRes = await fetch(
			`${baseUrl}/api/skills/detail?scope=workspace&scopeId=${encodeURIComponent(ws.id)}&skillName=not-found`,
		);
		assert.equal(missingRes.status, 404);
	} finally {
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
