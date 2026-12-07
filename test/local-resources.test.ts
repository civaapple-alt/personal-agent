import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	describeLocalMarketItem,
	disableLocalMarketItem,
	enableLocalMarketItem,
	installLocalResourceDirectory,
	listAgentsForSelectedSkill,
	listInstalledLocalMarkets,
	parseSelectedSkillName,
	resolveEnabledPluginAgent,
} from "../packages/pi-rpc/src/local-resources.ts";

test("a local market lists plugins without enabling them until one is added", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pa-local-src-"));
	const skillsRoot = mkdtempSync(join(tmpdir(), "pa-local-skills-"));
	t.after(() => {
		rmSync(root, { recursive: true, force: true });
		rmSync(skillsRoot, { recursive: true, force: true });
	});
	mkdirSync(join(root, ".claude-plugin"), { recursive: true });
	writeFileSync(
		join(root, ".claude-plugin", "marketplace.json"),
		JSON.stringify({
			name: "demo-market",
			plugins: [
				{ name: "commit-commands", description: "Commit helpers", source: "./plugins/commit-commands" },
				{
					name: "remote-only",
					description: "Not on disk",
					source: { source: "url", url: "https://example.invalid" },
				},
			],
		}),
	);
	mkdirSync(join(root, "plugins", "commit-commands", "commands"), { recursive: true });
	writeFileSync(
		join(root, "plugins", "commit-commands", "commands", "clean_gone.md"),
		"---\ndescription: Remove gone branches\n---\n\nClean.\n",
	);
	mkdirSync(join(root, "plugins", "commit-commands", "agents"), { recursive: true });
	writeFileSync(
		join(root, "plugins", "commit-commands", "agents", "code-simplifier.md"),
		"---\nname: code-simplifier\ndescription: Simplify code\n---\n\nSimplify.\n",
	);
	writeFileSync(
		join(root, "plugins", "commit-commands", "mcp.json"),
		JSON.stringify({ mcpServers: { context7: {} } }),
	);

	const installed = await installLocalResourceDirectory({
		sourcePath: root,
		skillsRoot,
		installPiPackage: async () => {
			throw new Error("skill notes must not call pi install");
		},
	});

	assert.equal(installed.kind, "market");
	assert.equal(existsSyncSafe(join(installed.installRoot, "commit-commands")), false);
	const listed = listInstalledLocalMarkets(skillsRoot);
	assert.equal(listed[0]?.name, "Demo Market");
	const commit = listed[0]?.items.find((item) => item.id === "commit-commands");
	const remote = listed[0]?.items.find((item) => item.id === "remote-only");
	assert.equal(commit?.enabled, false);
	assert.equal(commit?.available, true);
	assert.equal(remote?.available, false);

	assert.throws(() => enableLocalMarketItem(skillsRoot, root, "remote-only"), /没有本地文件/);
	enableLocalMarketItem(skillsRoot, root, "commit-commands");
	const copy = join(installed.installRoot, "commit-commands", "clean-gone", "SKILL.md");
	const agentCopy = join(installed.installRoot, "commit-commands", "agents", "code-simplifier.md");
	assert.match(readFileSync(agentCopy, "utf8"), /Simplify\./);
	assert.equal(lstatSync(copy).isSymbolicLink(), false);
	assert.match(readFileSync(copy, "utf8"), /Clean\./);
	const detail = describeLocalMarketItem(skillsRoot, basenameOf(installed.installRoot), "commit-commands");
	writeFileSync(join(root, "plugins", "commit-commands", "commands", "clean_gone.md"), "changed\n");
	assert.match(readFileSync(copy, "utf8"), /Clean\./);
	assert.equal(
		listInstalledLocalMarkets(skillsRoot)[0]?.items.find((item) => item.id === "commit-commands")?.enabled,
		true,
	);
	assert.equal(
		listInstalledLocalMarkets(skillsRoot)[0]?.items.find((item) => item.id === "remote-only")?.enabled,
		false,
	);

	assert.deepEqual(
		detail.groups.map((group) => group.title),
		["子智能体", "MCP", "命令"],
	);
	assert.equal(detail.groups.find((group) => group.title === "命令")?.items[0]?.name, "clean-gone");
	assert.equal(detail.groups.find((group) => group.title === "MCP")?.items[0]?.name, "context7");
});

function existsSyncSafe(path: string): boolean {
	try {
		lstatSync(path);
		return true;
	} catch {
		return false;
	}
}

function basenameOf(path: string): string {
	return path.split("/").pop() ?? "";
}

test("a plugin whose directory is itself a skill can be added", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pa-local-skill-src-"));
	const skillsRoot = mkdtempSync(join(tmpdir(), "pa-local-skill-dst-"));
	t.after(() => {
		rmSync(root, { recursive: true, force: true });
		rmSync(skillsRoot, { recursive: true, force: true });
	});
	mkdirSync(join(root, "review"), { recursive: true });
	writeFileSync(
		join(root, "review", "SKILL.md"),
		"---\nname: review\ndescription: Review code changes\n---\n\nReview.\n",
	);

	const installed = await installLocalResourceDirectory({
		sourcePath: root,
		skillsRoot,
		installPiPackage: async () => {
			throw new Error("a skill directory must not call pi install");
		},
	});
	const added = enableLocalMarketItem(skillsRoot, root, "review");
	assert.equal(added.enabled, true);
	const copy = join(installed.installRoot, "review", "review", "SKILL.md");
	assert.equal(lstatSync(copy).isSymbolicLink(), false);
	assert.match(readFileSync(copy, "utf8"), /Review\./);
	writeFileSync(join(root, "review", "SKILL.md"), "changed\n");
	assert.match(readFileSync(copy, "utf8"), /Review\./);

	const removed = disableLocalMarketItem(skillsRoot, root, "review");
	assert.equal(removed.enabled, false);
	assert.equal(existsSyncSafe(copy), false);
	assert.match(readFileSync(join(root, "review", "SKILL.md"), "utf8"), /changed/);
	assert.equal(existsSyncSafe(join(installed.installRoot, "source.json")), true);
	enableLocalMarketItem(skillsRoot, root, "review");
	assert.equal(existsSyncSafe(join(installed.installRoot, "review", "review", "SKILL.md")), true);
});

test("a Pi package directory is registered with pi install and not linked as skills", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pa-local-pkg-"));
	const skillsRoot = mkdtempSync(join(tmpdir(), "pa-local-pkg-skills-"));
	t.after(() => {
		rmSync(root, { recursive: true, force: true });
		rmSync(skillsRoot, { recursive: true, force: true });
	});
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "demo", pi: { skills: ["./skills"] } }));
	const calls: string[] = [];
	const installed = await installLocalResourceDirectory({
		sourcePath: root,
		skillsRoot,
		installPiPackage: async (source) => {
			calls.push(source);
		},
	});
	assert.equal(installed.kind, "pi-package");
	assert.deepEqual(calls, [root]);
	assert.equal(installed.names.length, 0);
});

test("the earlier added plugin owns a shared agent name", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pa-local-agents-"));
	const skillsRoot = mkdtempSync(join(tmpdir(), "pa-local-agents-dst-"));
	t.after(() => {
		rmSync(root, { recursive: true, force: true });
		rmSync(skillsRoot, { recursive: true, force: true });
	});
	mkdirSync(join(root, ".claude-plugin"), { recursive: true });
	writeFileSync(
		join(root, ".claude-plugin", "marketplace.json"),
		JSON.stringify({
			name: "agent-market",
			plugins: [
				{ name: "early-plugin", description: "First", source: "./plugins/early-plugin" },
				{ name: "late-plugin", description: "Second", source: "./plugins/late-plugin" },
			],
		}),
	);
	writeAgent(root, "early-plugin", "Hold the earlier standard.");
	writeAgent(root, "late-plugin", "Hold the later standard.");
	const installed = await installLocalResourceDirectory({
		sourcePath: root,
		skillsRoot,
		installPiPackage: async () => {
			throw new Error("agent notes must not call pi install");
		},
	});
	enableLocalMarketItem(skillsRoot, root, "early-plugin");
	enableLocalMarketItem(skillsRoot, root, "late-plugin");
	const earlyDir = join(installed.installRoot, "early-plugin");
	const lateDir = join(installed.installRoot, "late-plugin");
	utimesSync(earlyDir, 1_700_000_000, 1_700_000_000);
	utimesSync(lateDir, 1_800_000_000, 1_800_000_000);

	const resolved = resolveEnabledPluginAgent(skillsRoot, "architecture-critic");
	assert.equal(resolved?.ownerLabel, "early-plugin");
	assert.match(resolved?.systemPrompt ?? "", /earlier standard/);
	assert.doesNotMatch(resolved?.systemPrompt ?? "", /Read, Glob/);

	const late = describeLocalMarketItem(skillsRoot, basenameOf(installed.installRoot), "late-plugin");
	const agent = late.groups.find((group) => group.id === "agents")?.items[0];
	assert.equal(agent?.occupiedBy, "early-plugin");
	const early = describeLocalMarketItem(skillsRoot, basenameOf(installed.installRoot), "early-plugin");
	assert.equal(early.groups.find((group) => group.id === "agents")?.items[0]?.occupiedBy, undefined);

	disableLocalMarketItem(skillsRoot, root, "early-plugin");
	const after = resolveEnabledPluginAgent(skillsRoot, "architecture-critic");
	assert.equal(after?.ownerLabel, "late-plugin");
	assert.match(after?.systemPrompt ?? "", /later standard/);
	assert.equal(existsSyncSafe(join(earlyDir, "agents", "architecture-critic.md")), false);
});

function writeAgent(root: string, plugin: string, body: string): void {
	mkdirSync(join(root, "plugins", plugin, "agents"), { recursive: true });
	writeFileSync(
		join(root, "plugins", plugin, "agents", "architecture-critic.md"),
		`---\nname: architecture-critic\ndescription: Skeptical reviewer\ntools: Read, Glob, Grep, Bash\n---\n\n${body}\n`,
	);
}

test("selecting a plugin skill lists that plugin's agents by name", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pa-skill-agents-src-"));
	const skillsRoot = mkdtempSync(join(tmpdir(), "pa-skill-agents-dst-"));
	t.after(() => {
		rmSync(root, { recursive: true, force: true });
		rmSync(skillsRoot, { recursive: true, force: true });
	});
	mkdirSync(join(root, ".claude-plugin"), { recursive: true });
	writeFileSync(
		join(root, ".claude-plugin", "marketplace.json"),
		JSON.stringify({
			name: "agent-market",
			plugins: [{ name: "code-modernization", description: "Modernize", source: "./plugins/code-modernization" }],
		}),
	);
	const plugin = join(root, "plugins", "code-modernization");
	mkdirSync(join(plugin, "skills", "modernize-harden"), { recursive: true });
	writeFileSync(
		join(plugin, "skills", "modernize-harden", "SKILL.md"),
		"---\nname: modernize-harden\ndescription: Harden a legacy tree\n---\n\nSpawn security-auditor.\n",
	);
	mkdirSync(join(plugin, "agents"), { recursive: true });
	writeFileSync(
		join(plugin, "agents", "security-auditor.md"),
		"---\nname: security-auditor\ndescription: Adversarial security reviewer\n---\n\nYou are an application security engineer.\n",
	);
	writeFileSync(
		join(plugin, "agents", "architecture-critic.md"),
		"---\nname: architecture-critic\ndescription: Skeptical reviewer\n---\n\nQuestion the design.\n",
	);
	await installLocalResourceDirectory({
		sourcePath: root,
		skillsRoot,
		installPiPackage: async () => {
			throw new Error("must not call pi install");
		},
	});
	assert.deepEqual(listAgentsForSelectedSkill(skillsRoot, "modernize-harden"), []);
	enableLocalMarketItem(skillsRoot, root, "code-modernization");
	assert.equal(parseSelectedSkillName("/skill:modernize-harden legacy/demo"), "modernize-harden");
	assert.equal(parseSelectedSkillName("请看 /skill:modernize-harden"), null);
	const listed = listAgentsForSelectedSkill(skillsRoot, "modernize-harden");
	assert.deepEqual(
		listed.map((agent) => agent.name),
		["architecture-critic", "security-auditor"],
	);
	assert.equal(listed[1]?.description, "Adversarial security reviewer");
	assert.equal(JSON.stringify(listed).includes("application security engineer"), false);
	disableLocalMarketItem(skillsRoot, root, "code-modernization");
	assert.deepEqual(listAgentsForSelectedSkill(skillsRoot, "modernize-harden"), []);
});

test("a missing path is refused", async () => {
	await assert.rejects(
		() =>
			installLocalResourceDirectory({
				sourcePath: join(tmpdir(), "pa-local-missing-dir"),
				skillsRoot: tmpdir(),
				installPiPackage: async () => undefined,
			}),
		/目录不存在/,
	);
});
