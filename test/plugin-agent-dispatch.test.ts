import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
	enableLocalMarketItem,
	installLocalResourceDirectory,
	resolveEnabledPluginAgent,
} from "../packages/pi-rpc/src/local-resources.ts";
import { UnifiedRunStore } from "../packages/server/src/orchestrator/unified/run-state.ts";
import { SubagentToolError, SubagentToolHandler } from "../packages/server/src/orchestrator/unified/subagent-tools.ts";
import { buildUnifiedSystemPrompt } from "../packages/server/src/orchestrator/unified/unified-pi-config.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";
import { ensureNullableBoardMemberProfileId } from "../packages/server/src/storage/unified-schema.ts";

test("invoke_subagent dispatches a plugin agent without saving a profile", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pa-plugin-agent-src-"));
	const skillsRoot = mkdtempSync(join(tmpdir(), "pa-plugin-agent-dst-"));
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const runStore = new UnifiedRunStore(db);
	t.after(() => {
		db.close();
		rmSync(root, { recursive: true, force: true });
		rmSync(skillsRoot, { recursive: true, force: true });
	});
	await installCritic(root, skillsRoot, "Question the design.");
	const chat = store.unified.createChat({
		projectId: null,
		ownerUserId: "local-owner",
		chatRole: "main",
		title: "Repo chat",
	});
	const before = profileCount(db);
	const handler = new SubagentToolHandler(runStore, {}, { resolvePluginAgent: resolver(skillsRoot) });
	const caller = {
		projectId: null,
		chatId: chat.id,
		authorName: "main",
		initiatorUserId: "local-owner",
	};

	assert.throws(
		() =>
			handler.invokeSubagent(caller, {
				profile: "architecture-critic",
				instanceName: "critic-1",
				title: "Review",
				task: "Review the plan",
			}),
		(error: unknown) => error instanceof SubagentToolError && /必须指定这次使用的 Pi 工具/.test(error.message),
	);

	const result = handler.invokeSubagent(caller, {
		profile: "architecture-critic",
		instanceName: "critic-1",
		title: "Review",
		task: "Review the plan",
		tools: ["read", "grep"],
	});
	const run = runStore.getTaskRun(result.runId);
	assert.equal(run?.profileId, null);
	assert.deepEqual(run?.tools, ["read", "grep"]);
	assert.match(run?.rolePrompt ?? "", /Question the design/);
	assert.equal(run?.promptText, "Review the plan");
	assert.equal(run?.roleDescription, "Skeptical reviewer");
	assert.equal(profileCount(db), before);

	const prompt = buildUnifiedSystemPrompt({ role: "subagent", rolePrompt: run?.rolePrompt });
	assert.match(prompt, /Question the design/);
	const main = buildUnifiedSystemPrompt({ role: "main", profiles: [] });
	assert.match(main, /本次 Pi 工具写入 tools/);
	assert.match(main, /instanceName/);
	assert.equal(main.includes("security-auditor"), false);
	const withSkill = buildUnifiedSystemPrompt({
		role: "main",
		profiles: [],
		skillLinkedAgents: [
			{ name: "security-auditor", description: "Adversarial security reviewer", occupied: false },
			{ name: "architecture-critic", description: "Skeptical reviewer", occupied: true },
		],
	});
	assert.ok(withSkill.startsWith(main));
	assert.match(withSkill, /security-auditor：Adversarial security reviewer/);
	assert.match(withSkill, /architecture-critic：Skeptical reviewer（已被已保存 Profile 占用/);
	assert.equal(withSkill.includes("You are an application security engineer"), false);

	const scout = handler.invokeSubagent(caller, {
		profile: "scout",
		instanceName: "scout-1",
		title: "Look",
		task: "Find the entry",
		tools: ["bash"],
	});
	assert.deepEqual(runStore.getTaskRun(scout.runId)?.tools, ["read", "grep", "find", "ls"]);
	assert.match(runStore.getTaskRun(scout.runId)?.roleDescription ?? "", /Fast read-only reconnaissance/);
	assert.equal(runStore.getTaskRun(scout.runId)?.promptText, "Find the entry");

	handler.defineSubagent(caller, {
		name: "architecture-critic",
		tools: ["read"],
		systemPrompt: "saved",
	});
	runStore.db.prepare("UPDATE agent_profiles SET enabled = 0 WHERE name = ?").run("architecture-critic");
	assert.throws(
		() =>
			handler.invokeSubagent(caller, {
				profile: "architecture-critic",
				instanceName: "critic-2",
				title: "Review again",
				task: "Review more",
				tools: ["grep"],
			}),
		/未找到可用的 AgentProfile/,
	);
});

test("a project dispatch stores the plugin role without a profile row", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pa-plugin-project-src-"));
	const skillsRoot = mkdtempSync(join(tmpdir(), "pa-plugin-project-dst-"));
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const runStore = new UnifiedRunStore(db);
	t.after(() => {
		db.close();
		rmSync(root, { recursive: true, force: true });
		rmSync(skillsRoot, { recursive: true, force: true });
	});
	await installCritic(root, skillsRoot, "Question the project design.");
	const { project } = store.unified.createProject({ name: "Lab", createdByUserId: "local-owner" });
	const before = profileCount(db);
	const handler = new SubagentToolHandler(runStore, {}, { resolvePluginAgent: resolver(skillsRoot) });
	const result = handler.invokeSubagent(
		{
			projectId: project.id,
			authorName: "main",
			initiatorUserId: "local-owner",
		},
		{
			profile: "architecture-critic",
			instanceName: "critic-1",
			title: "Review",
			task: "Review the project plan",
			tools: ["read", "grep"],
		},
	);
	const run = runStore.getTaskRun(result.runId);
	const member = runStore.getBoardMember(project.id, "critic-1");
	assert.equal(member?.profileId, null);
	assert.equal(member?.profileName, "architecture-critic");
	assert.deepEqual(member?.tools, ["read", "grep"]);
	assert.equal(run?.profileId, null);
	assert.match(run?.rolePrompt ?? "", /project design/);
	assert.equal(run?.promptText, "Review the project plan");
	assert.equal(run?.roleDescription, "Skeptical reviewer");
	assert.equal(profileCount(db), before);
	assert.throws(
		() =>
			handler.invokeSubagent(
				{ projectId: project.id, authorName: "main", initiatorUserId: "local-owner" },
				{
					profile: "architecture-critic",
					instanceName: "critic-2",
					title: "Again",
					task: "Review again",
					tools: ["*"],
				},
			),
		/\*/,
	);
});

test("an older board member table accepts a plugin role without a profile", () => {
	const db = new DatabaseSync(":memory:");
	try {
		db.exec("PRAGMA foreign_keys = ON");
		db.exec(`
			CREATE TABLE projects (id TEXT PRIMARY KEY);
			CREATE TABLE agent_profiles (id TEXT PRIMARY KEY);
			CREATE TABLE unified_board_members (
				project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
				instance_name TEXT NOT NULL,
				profile_id TEXT NOT NULL REFERENCES agent_profiles(id) ON DELETE RESTRICT,
				profile_name TEXT NOT NULL,
				tools_json TEXT NOT NULL,
				assigned_model_json TEXT,
				last_read_post_no INTEGER NOT NULL DEFAULT 0,
				pi_session_file TEXT,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL,
				PRIMARY KEY (project_id, instance_name)
			);
			INSERT INTO projects (id) VALUES ('p1');
			INSERT INTO agent_profiles (id) VALUES ('builtin:scout');
			INSERT INTO unified_board_members (
				project_id, instance_name, profile_id, profile_name, tools_json, created_at, updated_at
			) VALUES ('p1', 'scout-1', 'builtin:scout', 'scout', '[]', 't', 't');
		`);
		ensureNullableBoardMemberProfileId(db);
		db.exec(`
			INSERT INTO unified_board_members (
				project_id, instance_name, profile_id, profile_name, tools_json, created_at, updated_at
			) VALUES ('p1', 'critic-1', NULL, 'architecture-critic', '["read"]', 't', 't');
		`);
		const row = db.prepare("SELECT profile_id FROM unified_board_members WHERE instance_name = 'critic-1'").get() as {
			profile_id: string | null;
		};
		assert.equal(row.profile_id, null);
	} finally {
		db.close();
	}
});

async function installCritic(root: string, skillsRoot: string, body: string): Promise<void> {
	mkdirSync(join(root, ".claude-plugin"), { recursive: true });
	writeFileSync(
		join(root, ".claude-plugin", "marketplace.json"),
		JSON.stringify({
			name: "agent-market",
			plugins: [{ name: "code-modernization", description: "Modernize", source: "./plugins/code-modernization" }],
		}),
	);
	mkdirSync(join(root, "plugins", "code-modernization", "agents"), { recursive: true });
	writeFileSync(
		join(root, "plugins", "code-modernization", "agents", "architecture-critic.md"),
		`---\nname: architecture-critic\ndescription: Skeptical reviewer\ntools: Read, Glob, Grep, Bash\n---\n\n${body}\n`,
	);
	await installLocalResourceDirectory({
		sourcePath: root,
		skillsRoot,
		installPiPackage: async () => {
			throw new Error("must not call pi install");
		},
	});
	enableLocalMarketItem(skillsRoot, root, "code-modernization");
}

function resolver(skillsRoot: string) {
	return (name: string) => resolveEnabledPluginAgent(skillsRoot, name);
}

function profileCount(db: DatabaseSync): number {
	const row = db.prepare("SELECT COUNT(*) AS n FROM agent_profiles").get() as { n: number };
	return Number(row.n);
}
