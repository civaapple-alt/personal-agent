import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	buildReport,
	loadFromDb,
	parseTarget,
	recentFromDb,
} from "../.agents/skills/pa-matter-retrospective/scripts/inspect-chat.mjs";
import { UnifiedRunStore } from "../packages/server/src/orchestrator/unified/index.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";

const SCRIPT = ".agents/skills/pa-matter-retrospective/scripts/inspect-chat.mjs";

describe("inspect-chat retrospective script", () => {
	let dir = "";
	let dbPath = "";
	let chatId = "";
	let projectId = "";
	let delegatedRunId = "";
	let aggregationRunId = "";

	before(() => {
		dir = mkdtempSync(join(tmpdir(), "pa-inspect-chat-"));
		dbPath = join(dir, "pa.db");
		const db = openPersonalAgentDatabase(dbPath);
		try {
			const store = new PersonalAgentStore(db, { spacesDir: join(dir, "spaces") });
			const owner = store.ensureLocalBootstrapAdmin("Alice");
			const runs = new UnifiedRunStore(db);

			const chat = store.unified.createChat({ ownerUserId: owner.id, title: "repo chat" });
			chatId = chat.id;
			const mainRun = runs.createTaskRun({
				chatId,
				projectId: null,
				instanceName: "main",
				tools: [],
				title: "audit the docs",
				promptText: "audit the docs",
			});
			delegatedRunId = runs.createTaskRun({
				chatId,
				projectId: null,
				instanceName: "scout-docs",
				tools: ["read"],
				parentRunId: mainRun.id,
				triggerSource: "main_delegation",
				title: "scan docs",
			}).id;
			db.prepare("UPDATE task_runs SET status = 'completed', started_at = ?, ended_at = ? WHERE id = ?").run(
				"2026-12-06T10:00:00.000Z",
				"2026-12-06T10:02:03.000Z",
				delegatedRunId,
			);
			aggregationRunId = runs.createTaskRun({
				chatId,
				projectId: null,
				instanceName: "main",
				tools: [],
				title: "汇总子代理结果",
			}).id;

			const { project, mainChat } = store.unified.createProject({ name: "Lab", createdByUserId: owner.id });
			projectId = project.id;
			const projectRun = runs.createTaskRun({ chatId: mainChat.id, projectId, instanceName: "main", tools: [] });
			db.prepare(
				`INSERT INTO project_events (id, project_id, event_type, producer, consumer, run_id, payload_json, wakeup_suppressed, created_at)
				VALUES ('evt_1', ?, 'task.dispatched', 'main', 'agent:scout', ?, '{}', 1, ?)`,
			).run(projectId, projectRun.id, new Date().toISOString());
		} finally {
			db.close();
		}
	});

	after(() => rmSync(dir, { recursive: true, force: true }));

	it("parses workbench URLs and bare ids", () => {
		assert.deepEqual(parseTarget("http://0.0.0.0:4310/#/repo-chats/chat_abc"), {
			kind: "chat",
			id: "chat_abc",
			origin: "http://127.0.0.1:4310",
		});
		assert.equal(parseTarget("proj_x").kind, "project");
		assert.throws(() => parseTarget("mat_old"), /expected chat_\* or proj_\*/);
	});

	it("reports a repo chat with its delegated subagent run and evidence gaps", () => {
		const report = buildReport(loadFromDb(dbPath, { kind: "chat", id: chatId }), {
			sourceUsed: "db",
			target: chatId,
			sessions: false,
			insights: false,
			full: false,
		});
		assert.equal(report.project, null);
		assert.equal(report.runs.length, 3);
		const delegated = report.runs.find((r) => r.id === delegatedRunId);
		assert.ok(delegated);
		assert.equal(delegated.triggerSource, "main_delegation");
		assert.equal(delegated.aggregationWake, false);
		const aggregation = report.runs.find((r) => r.id === aggregationRunId);
		assert.equal(aggregation?.triggerSource, "user_main");
		assert.equal(aggregation?.aggregationWake, true);
		assert.equal(delegated.parentInstance, "main");
		assert.equal(delegated.duration, "2m 3s");
		assert.ok(report.gaps.some((g) => g.includes("--sessions")));
	});

	it("reports a project with its bus events and lists both in --recent", () => {
		const data = loadFromDb(dbPath, { kind: "project", id: projectId });
		assert.equal(data.project?.name, "Lab");
		assert.equal(data.events?.length, 1);
		assert.equal(data.events?.[0]?.type, "task.dispatched");
		assert.equal(data.events?.[0]?.wakeupSuppressed, true);
		const kinds = recentFromDb(dbPath, 10).map((item) => item.kind);
		assert.deepEqual([...kinds].sort(), ["chat", "project"]);
	});

	it("CLI renders markdown read-only and fails cleanly on unknown ids", () => {
		const out = execFileSync(process.execPath, [SCRIPT, chatId, "--source", "db", "--db", dbPath], {
			encoding: "utf8",
		});
		assert.match(out, /## Run timeline \(3\)/);
		assert.match(out, /@scout-docs — main_delegation · completed · 用时 2m 3s/);
		assert.match(out, /@main — user_main \(aggregation wake-up\)/);
		const missing = spawnSync(process.execPath, [SCRIPT, "chat_missing", "--source", "db", "--db", dbPath], {
			encoding: "utf8",
		});
		assert.equal(missing.status, 1);
		assert.match(missing.stderr, /Chat not found/);
	});
});
