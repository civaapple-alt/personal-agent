import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	describeLocalMarketItem,
	disableLocalMarketItem,
	enableLocalMarketItem,
	installLocalResourceDirectory,
	listInstalledLocalMarkets,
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
