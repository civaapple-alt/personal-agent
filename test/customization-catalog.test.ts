import assert from "node:assert/strict";
import test from "node:test";
import {
	agentCatalogRows,
	commandCatalogRows,
	filterCatalogRows,
	groupCatalogRows,
	pluginCatalogRows,
	previewCatalogItems,
	skillCatalogRows,
} from "../apps/web/src/views/customization-catalog.ts";
import type { RuntimeExtensionDto } from "../packages/contracts/src/runtime.ts";

test("plugin rows use pi list packages and do not fall back when that list is empty", () => {
	const extensions = [extension("pi-web-access", "pi_package"), extension("space", "builtin")];
	assert.deepEqual(
		pluginCatalogRows({
			piUserPackages: [
				{ id: "git:github.com/backnotprop/pstack", name: "pstack", description: "", path: "/tmp/pstack" },
				{ id: "npm:pi-web-access", name: "pi-web-access", description: "搜索公开网页", path: "/tmp/web" },
			],
			extensions,
		}).map((row) => row.name),
		["pstack", "pi-web-access"],
	);
	assert.deepEqual(pluginCatalogRows({ piUserPackages: [], extensions }), []);
	assert.deepEqual(
		pluginCatalogRows({ extensions }).map((row) => row.name),
		["pi-web-access"],
	);
});

test("skills, agents, and commands group by install source", () => {
	const skills = skillCatalogRows({
		managed: [],
		piNative: [
			skill("grill-me", "/Users/cch/.agents/skills/grill-me/SKILL.md", "local"),
			skill("stack", "/Users/cch/.pi/agent/git/github.com/backnotprop/pstack/skills/stack/SKILL.md", "git:pstack"),
			skill("brainstorm", "/Users/cch/code/personal-agent/.agents/skills/brainstorm/SKILL.md", "local"),
		],
	});
	assert.deepEqual(
		groupCatalogRows(skills).map((group) => [group.title, group.items.map((item) => item.name)]),
		[
			["用户", ["grill-me"]],
			["personal-agent", ["brainstorm"]],
			["pstack", ["stack"]],
		],
	);

	const agents = groupCatalogRows(
		agentCatalogRows([
			{ id: "builtin-scout", name: "scout", description: "", scope: "builtin" },
			{ id: "personal-flash", name: "flash", description: "", scope: "personal" },
			{
				id: "file:shipped:flash-worker",
				name: "flash-worker",
				description: "",
				scope: "global",
				catalogGroup: "PA 随包",
			},
			{ id: "file:ws:helper", name: "helper", description: "", scope: "global", catalogGroup: "demo" },
		]),
	);
	assert.deepEqual(
		agents.map((group) => group.title),
		["用户", "demo", "内置", "PA 随包"],
	);

	const commands = commandCatalogRows([
		{
			name: "skill:demo-skill",
			description: "Demo",
			source: "skill",
			scope: "user",
			origin: "package",
			filePath: "/Users/cch/.pi/agent/git/github.com/backnotprop/pstack/skills/demo-skill/SKILL.md",
		},
		{
			name: "ext-cmd",
			description: "Ext",
			source: "extension",
			scope: "user",
			origin: "top-level",
			filePath: null,
		},
	]);
	assert.equal(commands[0]?.name, "/skill:demo-skill");
	assert.deepEqual(
		groupCatalogRows(commands)
			.map((group) => group.title)
			.sort(),
		["pstack", "用户"],
	);
});

test("search and preview stay inside the current rows", () => {
	const rows = Array.from({ length: 7 }, (_, index) => ({
		id: `id-${index}`,
		name: index === 6 ? "flash-e2e" : `skill-${index}`,
		description: "",
		group: "用户",
	}));
	assert.equal(filterCatalogRows(rows, "flash")[0]?.name, "flash-e2e");
	const preview = previewCatalogItems(rows, false);
	assert.equal(preview.visible.length, 5);
	assert.equal(preview.hidden, 2);
	assert.equal(previewCatalogItems(rows, true).hidden, 0);
});

function extension(name: string, sourceKind: RuntimeExtensionDto["sourceKind"]): RuntimeExtensionDto {
	return {
		id: name,
		name,
		sourceKind,
		status: "active",
		entryPath: null,
		fileStatus: "present",
		scopeSummary: "",
		description: name,
		registeredTools: [],
		hooks: [],
		declaredByRoles: [],
		mcpServers: [],
	};
}

function skill(name: string, filePath: string, source: string) {
	return {
		name,
		description: name,
		source,
		scope: "user",
		origin: "top-level",
		filePath,
	};
}
