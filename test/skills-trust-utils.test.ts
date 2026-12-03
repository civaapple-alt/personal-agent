import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildSkillsSourceCatalog,
	classifyHostUserRoot,
	derivePiPackageRef,
	deriveWorkspaceRepoRef,
	describeCommandOrigin,
	isPlatformManagedPath,
	isWorkspaceRepoSkillPath,
	pickDefaultSelection,
} from "../apps/web/src/components/skillsTrustUtils.ts";

describe("skillsTrustUtils path classification", () => {
	it("derives pi list package ids from install paths", () => {
		const pstack = derivePiPackageRef(
			"/Users/cch/.pi/agent/git/github.com/backnotprop/pstack/skills/architect/SKILL.md",
		);
		assert.deepEqual(pstack, {
			id: "git:github.com/backnotprop/pstack",
			shortLabel: "pstack",
		});

		const npm = derivePiPackageRef("/Users/cch/.pi/agent/npm/node_modules/pi-web-access/skills/foo/SKILL.md");
		assert.deepEqual(npm, { id: "npm:pi-web-access", shortLabel: "pi-web-access" });
	});

	it("describes Composer command origins with Settings-aligned labels", () => {
		const sharpen = describeCommandOrigin({
			filePath: "/Users/cch/.pi/agent/git/github.com/backnotprop/pstack/skills/sharpen/SKILL.md",
		});
		assert.equal(sharpen.label, "Pi 包 · pstack");
		assert.equal(sharpen.title, "git:github.com/backnotprop/pstack");

		const workflow = describeCommandOrigin({
			filePath: "/Users/cch/code/personal-agent/pa-extensions/workflow/skills/pa-brainstorming/SKILL.md",
		});
		assert.equal(workflow.label, "PA 随包 · 协作工作流");

		const repo = describeCommandOrigin({
			filePath: "/Users/cch/code/personal-agent/.agents/skills/team-queue/SKILL.md",
		});
		assert.equal(repo.label, "仓库 · personal-agent");
	});

	it("detects platform vs workspace-repo vs host-user paths", () => {
		assert.equal(
			isPlatformManagedPath("/Users/cch/code/personal-agent/.data/skills/workspaces/ws1/foo/SKILL.md"),
			true,
		);
		assert.equal(isPlatformManagedPath("/Users/cch/code/personal-agent/.data/skills/global/foo/SKILL.md"), true);
		assert.equal(isWorkspaceRepoSkillPath("/Users/cch/code/personal-agent/.agents/skills/grill-me/SKILL.md"), true);
		assert.equal(isWorkspaceRepoSkillPath("/Users/cch/.pi/agent/skills/x/SKILL.md"), false);
		assert.equal(classifyHostUserRoot("/Users/cch/.agents/skills/x/SKILL.md"), "agents");
		assert.equal(classifyHostUserRoot("/Users/cch/.pi/agent/skills/x/SKILL.md"), "pi_agent");
		assert.equal(classifyHostUserRoot("/Users/cch/code/personal-agent/.agents/skills/x/SKILL.md"), null);

		const repo = deriveWorkspaceRepoRef("/Users/cch/code/personal-agent/.agents/skills/grill-me/SKILL.md");
		assert.deepEqual(repo, {
			repoKey: "/Users/cch/code/personal-agent",
			repoLabel: "personal-agent",
		});
	});

	it("builds catalog without aggregate buckets and groups pstack", () => {
		const catalog = buildSkillsSourceCatalog({
			managed: [
				{
					scope: "workspace",
					scopeId: "ws1",
					scopeLabel: "工作区 · personal-agent",
					name: "grill-me",
					description: "d",
					filePath: "/Users/cch/code/personal-agent/.agents/skills/grill-me/SKILL.md",
					scripts: [],
				},
				{
					scope: "workspace",
					scopeId: "ws1",
					scopeLabel: "工作区 · personal-agent",
					name: "captured",
					description: "d",
					filePath: "/tmp/.data/skills/workspaces/ws1/captured/SKILL.md",
					scripts: [],
				},
			],
			piNative: [
				{
					name: "architect",
					description: "d",
					source: "skill",
					scope: "user",
					origin: "package",
					filePath: "/Users/cch/.pi/agent/git/github.com/backnotprop/pstack/skills/architect/SKILL.md",
				},
				{
					name: "pa-choosing-a-workflow",
					description: "d",
					source: "pa-builtin:workflow",
					scope: "user",
					origin: "package",
					filePath: "/Users/cch/code/personal-agent/pa-extensions/workflow/skills/pa-choosing-a-workflow/SKILL.md",
				},
				{
					name: "host-skill",
					description: "d",
					source: "skill",
					scope: "user",
					origin: "top-level",
					filePath: "/Users/cch/.agents/skills/host-skill/SKILL.md",
				},
			],
			organizations: [],
			workspaces: [{ id: "ws1", name: "personal-agent" }],
		});

		assert.equal(catalog.platformSkills.length, 1);
		assert.equal(catalog.platformWorkspaces.find((w) => w.scopeId === "ws1")?.count, 1);
		assert.equal(catalog.repoSkills.length, 1);
		assert.equal(catalog.workspaceRepos[0]?.repoLabel, "personal-agent");
		assert.equal(catalog.workspaceRepos[0]?.count, 1);
		assert.deepEqual(
			catalog.piPackages.map((p) => p.id),
			["git:github.com/backnotprop/pstack"],
		);
		assert.equal(catalog.piPackages[0]?.shortLabel, "pstack");
		assert.equal(catalog.builtinSources.length, 1);
		assert.equal(catalog.hostAgentsCount, 1);

		const def = pickDefaultSelection(catalog);
		assert.equal(def.kind, "workspace_repo");
	});
});
