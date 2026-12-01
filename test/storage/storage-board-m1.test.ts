import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openPersonalAgentDatabase, PersonalAgentStore } from "../../packages/server/src/index.ts";
import { SessionRepo } from "../../packages/server/src/storage/repos/session-repo.ts";

test("fresh database creates split tables, columns, and indexes cleanly", () => {
	const db = openPersonalAgentDatabase(":memory:");
	try {
		assert.equal(Number(db.prepare("PRAGMA application_id").get()?.application_id), 0x50413130);
		assert.equal(Number(db.prepare("PRAGMA user_version").get()?.user_version), 1000);
		assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);

		const tables = new Set(
			(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
				(r) => r.name,
			),
		);
		for (const table of ["matter_events", "matter_board_posts", "matter_board_members"]) {
			assert.ok(tables.has(table), `Expected table ${table}`);
		}

		const matterCols = new Set(
			(db.prepare("PRAGMA table_info(matters)").all() as Array<{ name: string }>).map((r) => r.name),
		);
		assert.ok(matterCols.has("collaboration_mode"));
		assert.ok(matterCols.has("coordinator_member_id"));

		const msgCols = new Set(
			(db.prepare("PRAGMA table_info(matter_messages)").all() as Array<{ name: string }>).map((r) => r.name),
		);
		assert.ok(msgCols.has("kind"));
		assert.ok(msgCols.has("decision_status"));
		assert.ok(msgCols.has("decision_revision"));
		assert.ok(msgCols.has("board_post_no"));
		const leaseCols = new Set(
			(db.prepare("PRAGMA table_info(matter_execution_leases)").all() as Array<{ name: string }>).map((r) => r.name),
		);
		assert.ok(leaseCols.has("owner_process_start_token"));

		const indexes = new Set(
			(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>).map(
				(r) => r.name,
			),
		);
		for (const idx of [
			"idx_matter_events_matter",
			"idx_matter_events_post",
			"idx_board_posts_matter",
			"idx_matter_messages_decision_status",
		]) {
			assert.ok(indexes.has(idx), `Expected index ${idx}`);
		}
	} finally {
		db.close();
	}
});

test("0.9.x/0.8.x (0x50413730) database is rejected fail-closed by 0.10.0 without altering data", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-reject-09x-"));
	const dbPath = join(dir, "legacy-09x.db");
	try {
		const legacy = new DatabaseSync(dbPath);
		legacy.exec(`
			CREATE TABLE matters (id TEXT PRIMARY KEY, title TEXT NOT NULL);
			INSERT INTO matters VALUES ('mat_1', 'Legacy 0.9.x matter');
			PRAGMA application_id = 0x50413730;
			PRAGMA user_version = 901;
		`);
		legacy.close();

		assert.throws(() => openPersonalAgentDatabase(dbPath), /0\.10\.0 不兼容 0\.9\.x 数据库/);

		const inspect = new DatabaseSync(dbPath);
		assert.equal(Number(inspect.prepare("PRAGMA application_id").get()?.application_id), 0x50413730);
		assert.equal(inspect.prepare("SELECT title FROM matters WHERE id = 'mat_1'").get()?.title, "Legacy 0.9.x matter");
		inspect.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("matter leases detect PID reuse and preserve legacy leases when process identity is unreadable", () => {
	const db = openPersonalAgentDatabase(":memory:");
	try {
		const store = new PersonalAgentStore(db);
		const org = store.ensureDefaultOrganization();
		store.upsertMember({
			id: "product-manager",
			templateId: "product-manager",
			displayName: "PM",
			roleTitle: "Product Manager",
			isPrimaryContact: true,
			keywords: [],
		});
		const matter = store.createMatter({
			title: "PID reuse lease check",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			orgId: org.id,
		});
		const legacyMatter = store.createMatter({
			title: "Legacy lease check",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			orgId: org.id,
		});
		const unreadableIdentityMatter = store.createMatter({
			title: "Unreadable process identity lease check",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			orgId: org.id,
		});
		const livePeerMatter = store.createMatter({
			title: "Live peer process lease check",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			orgId: org.id,
		});
		const stalePeerMatter = store.createMatter({
			title: "Reused peer process lease check",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			orgId: org.id,
		});
		const sameSecondPidReuseMatter = store.createMatter({
			title: "Same-second PID reuse lease check",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			orgId: org.id,
		});
		const repo = new SessionRepo(db, () => "current-process-start");
		db.prepare(
			"INSERT INTO matter_execution_leases (matter_id, owner_id, owner_pid, owner_process_start_token) VALUES (?, ?, ?, ?)",
		).run(matter.id, "stale-owner", process.pid, "previous-process-start");
		assert.equal(repo.hasLiveMatterLease(matter.id), false);
		assert.equal(repo.acquireMatterLease(matter.id, "new-owner"), true);
		const replaced = db
			.prepare("SELECT owner_id, owner_process_start_token FROM matter_execution_leases WHERE matter_id = ?")
			.get(matter.id);
		assert.equal(replaced?.owner_id, "new-owner");
		assert.equal(replaced?.owner_process_start_token, "current-process-start");

		const sameSecondRepo = new SessionRepo(db, () => "same-second-process-start");
		db.prepare(
			"INSERT INTO matter_execution_leases (matter_id, owner_id, owner_pid, owner_process_start_token) VALUES (?, ?, ?, ?)",
		).run(sameSecondPidReuseMatter.id, "prior-host-instance", process.pid, "same-second-process-start");
		assert.equal(sameSecondRepo.hasLiveMatterLease(sameSecondPidReuseMatter.id), false);
		assert.equal(sameSecondRepo.acquireMatterLease(sameSecondPidReuseMatter.id, "current-host-instance"), true);
		assert.equal(sameSecondRepo.hasLiveMatterLease(sameSecondPidReuseMatter.id), true);
		sameSecondRepo.releaseMatterLease(sameSecondPidReuseMatter.id, "current-host-instance");
		assert.equal(sameSecondRepo.hasLiveMatterLease(sameSecondPidReuseMatter.id), false);

		db.prepare("INSERT INTO matter_execution_leases (matter_id, owner_id, owner_pid) VALUES (?, ?, ?)").run(
			legacyMatter.id,
			"legacy-owner",
			process.pid,
		);
		assert.equal(repo.hasLiveMatterLease(legacyMatter.id), true);
		assert.equal(repo.acquireMatterLease(legacyMatter.id, "must-not-steal"), false);

		db.prepare(
			"INSERT INTO matter_execution_leases (matter_id, owner_id, owner_pid, owner_process_start_token) VALUES (?, ?, ?, ?)",
		).run(unreadableIdentityMatter.id, "unreadable-owner", process.ppid, "stored-process-start");
		const unreadableRepo = new SessionRepo(db, () => null);
		assert.equal(unreadableRepo.hasLiveMatterLease(unreadableIdentityMatter.id), true);
		assert.equal(unreadableRepo.acquireMatterLease(unreadableIdentityMatter.id, "must-not-steal"), false);

		const livePeerRepo = new SessionRepo(db, () => "peer-process-start");
		db.prepare(
			"INSERT INTO matter_execution_leases (matter_id, owner_id, owner_pid, owner_process_start_token) VALUES (?, ?, ?, ?)",
		).run(livePeerMatter.id, "live-peer-owner", process.ppid, "peer-process-start");
		assert.equal(livePeerRepo.hasLiveMatterLease(livePeerMatter.id), true);
		assert.equal(livePeerRepo.acquireMatterLease(livePeerMatter.id, "must-not-steal"), false);

		const stalePeerRepo = new SessionRepo(db, () => "reused-process-start");
		db.prepare(
			"INSERT INTO matter_execution_leases (matter_id, owner_id, owner_pid, owner_process_start_token) VALUES (?, ?, ?, ?)",
		).run(stalePeerMatter.id, "prior-peer-owner", process.ppid, "prior-peer-process-start");
		assert.equal(stalePeerRepo.hasLiveMatterLease(stalePeerMatter.id), false);
		assert.equal(stalePeerRepo.acquireMatterLease(stalePeerMatter.id, "replacement-owner"), true);
		repo.releaseMatterLease(matter.id, "new-owner");
	} finally {
		db.close();
	}
});
