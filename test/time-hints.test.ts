import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { formatCompactAge, formatRunDuration } from "../apps/web/src/utils/formatters.ts";
import { UnifiedRunStore } from "../packages/server/src/orchestrator/unified/index.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";
import { PersonalAgentStore } from "../packages/server/src/storage/repositories.ts";

const NOW = Date.parse("2026-12-06T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

describe("formatCompactAge", () => {
	it("steps through 刚刚 / m / h / d / w", () => {
		assert.equal(formatCompactAge(ago(30_000), NOW), "刚刚");
		assert.equal(formatCompactAge(ago(40 * MIN), NOW), "40m");
		assert.equal(formatCompactAge(ago(5 * 60 * MIN), NOW), "5h");
		assert.equal(formatCompactAge(ago(3 * 24 * 60 * MIN), NOW), "3d");
		assert.equal(formatCompactAge(ago(20 * 24 * 60 * MIN), NOW), "2w");
		assert.equal(formatCompactAge("not-a-date", NOW), "");
	});
});

describe("formatRunDuration", () => {
	it("prints h/m/s and needs both ends", () => {
		const start = "2026-12-06T10:00:00Z";
		assert.equal(formatRunDuration(start, "2026-12-06T10:00:45Z"), "45s");
		assert.equal(formatRunDuration(start, "2026-12-06T10:02:03Z"), "2m 3s");
		assert.equal(formatRunDuration(start, "2026-12-06T11:02:03Z"), "1h 2m 3s");
		assert.equal(formatRunDuration(start, null), null);
		assert.equal(formatRunDuration(null, start), null);
	});
});

describe("personal chat lastActivityAt", () => {
	it("follows the newest TaskRun and falls back to updatedAt", () => {
		const dir = mkdtempSync(join(tmpdir(), "pa-time-hints-"));
		const db = openPersonalAgentDatabase(":memory:");
		try {
			const store = new PersonalAgentStore(db, { spacesDir: join(dir, "spaces") });
			const owner = store.ensureLocalBootstrapAdmin("Alice");
			const idle = store.unified.createChat({ ownerUserId: owner.id, title: "idle" });
			const busy = store.unified.createChat({ ownerUserId: owner.id, title: "busy" });
			const runs = new UnifiedRunStore(db);
			runs.createTaskRun({ chatId: busy.id, projectId: null, instanceName: "main", tools: [] });
			const latest = runs.createTaskRun({ chatId: busy.id, projectId: null, instanceName: "main", tools: [] });
			db.prepare("UPDATE task_runs SET created_at = ? WHERE id = ?").run("2099-01-01T00:00:00.000Z", latest.id);

			const byId = new Map(store.unified.listChatsForUser(owner.id).map((c) => [c.id, c]));
			assert.equal(byId.get(idle.id)?.lastActivityAt, byId.get(idle.id)?.updatedAt);
			assert.equal(byId.get(busy.id)?.lastActivityAt, "2099-01-01T00:00:00.000Z");
		} finally {
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
