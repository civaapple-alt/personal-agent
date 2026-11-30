import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

const script = resolve("scripts/recommend-verification.mjs");
function run(cwd: string, command: string, args: string[]) {
	const result = spawnSync(command, args, { cwd, encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);
	return result.stdout;
}
function put(root: string, path: string, content: string) {
	const target = join(root, path);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, content);
}

test("recommendation covers staged, unstaged, untracked, renames, deletions and a base commit", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-recommend-"));
	try {
		run(dir, "git", ["init", "-q"]);
		put(dir, "docs/guide.md", "old");
		put(dir, "apps/web/src/view.ts", "old");
		put(dir, "packages/pi-rpc/src/worker.ts", "old");
		run(dir, "git", ["add", "."]);
		run(dir, "git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "baseline"]);
		run(dir, "git", ["mv", "docs/guide.md", "docs/renamed.md"]);
		run(dir, "git", ["rm", "-q", "packages/pi-rpc/src/worker.ts"]);
		put(dir, "apps/web/src/view.ts", "changed");
		put(dir, "packages/server/src/orchestrator/execution/board-runner.ts", "changed");
		const output = run(dir, process.execPath, [script]);
		for (const value of [
			"docs/guide.md",
			"docs/renamed.md",
			"packages/pi-rpc/src/worker.ts",
			"apps/web/src/view.ts",
			"board-runner.ts",
			"test/board/board-orchestration-m2.test.ts",
			"test/board/board-orchestration-delivery.test.ts",
			"test/board/board-orchestration-interruptions.test.ts",
			"test/board/board-orchestration-recovery.test.ts",
			"pi-rpc-worker.test.ts",
			"npm run check:docs",
			"workbench-personal.spec.ts",
			"board-ui.spec.ts",
			"board-failures.spec.ts",
			"board-sse.spec.ts",
			"board-recovery.spec.ts",
			"lead-collaboration-records.spec.ts",
			"matter-side-pane.spec.ts",
			"org-role-model-inherit.spec.ts",
		])
			assert.ok(output.includes(value), value);
		run(dir, "git", ["add", "."]);
		run(dir, "git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "changes"]);
		const baseOutput = run(dir, process.execPath, [script, "--base", "HEAD~1"]);
		assert.match(baseOutput, /docs\/guide\.md/);
		assert.match(baseOutput, /board-orchestration-m2\.test\.ts/);
		put(dir, "test/board/example.test.ts", "// nested test");
		const nested = run(dir, process.execPath, [script]);
		assert.ok(nested.includes("--file test/board/example.test.ts"));
		put(dir, "packages/contracts/src/contract.ts", "changed");
		put(dir, "unrecognized/new.txt", "unknown");
		const conservative = run(dir, process.execPath, [script]);
		assert.match(conservative, /共享 wire 契约/);
		assert.match(conservative, /unrecognized\/new\.txt: 未识别/);
		assert.match(conservative, /npm run build && npm test/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("every offline test belongs to a maintained recommendation group", () => {
	const source = `import { groups } from './scripts/verification-catalog.mjs';
import { readdirSync, readFileSync } from 'node:fs';
function list(dir, prefix = '') {
 return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const name = prefix + entry.name;
  return entry.isDirectory() ? list(dir + '/' + entry.name, name + '/') : name.endsWith('.test.ts') ? [name] : [];
 });
}
const files = list('test').sort();
const mapped = [...new Set(Object.values(groups).flatMap(g => g.tests.map(n => n + '.test.ts')))].sort();
if (JSON.stringify(files) !== JSON.stringify(mapped)) { console.error({files, mapped}); process.exit(1); }
const readme = readFileSync('test/README.md', 'utf8').split('## 按具体行为查找')[0];
for (const file of files) if (!readme.includes('](' + file + ')')) { console.error('Missing README link:', file); process.exit(1); }`;
	run(process.cwd(), process.execPath, ["--input-type=module", "-e", source]);
});

test("every non-live browser spec belongs to a recommendation group and is documented", () => {
	const source = `import { groups } from './scripts/verification-catalog.mjs';
import { readdirSync, readFileSync } from 'node:fs';
const files = readdirSync('e2e').filter(name => name.endsWith('.spec.ts') && !name.endsWith('.live.spec.ts')).sort();
const mapped = [...new Set(Object.values(groups).flatMap(group => group.e2e ?? []))].sort();
if (JSON.stringify(files) !== JSON.stringify(mapped)) { console.error({files, mapped}); process.exit(1); }
const readme = readFileSync('e2e/README.md', 'utf8');
for (const file of files) if (!readme.includes('](' + file + ')')) { console.error('Missing README link:', file); process.exit(1); }`;
	run(process.cwd(), process.execPath, ["--input-type=module", "-e", source]);
});

test("nested test moves and deletions retain conservative recommendations", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-recommend-nested-"));
	try {
		run(dir, "git", ["init", "-q"]);
		put(dir, "test/board/old.test.ts", "// test");
		run(dir, "git", ["add", "."]);
		run(dir, "git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "baseline"]);
		run(dir, "git", ["mv", "test/board/old.test.ts", "test/board/new.test.ts"]);
		const moved = run(dir, process.execPath, [script]);
		assert.ok(moved.includes("test/board/old.test.ts: 测试文件无法直接选择"));
		assert.ok(moved.includes("test/board/new.test.ts: 测试文件（直接运行）"));
		assert.ok(moved.includes("npm run build && npm test"));
		run(dir, "git", ["add", "."]);
		run(dir, "git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "move"]);
		run(dir, "git", ["rm", "-q", "test/board/new.test.ts"]);
		const deleted = run(dir, process.execPath, [script]);
		assert.ok(deleted.includes("test/board/new.test.ts: 测试文件无法直接选择"));
		assert.ok(deleted.includes("npm run build && npm test"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("module fixtures recommend their affected test groups", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-recommend-fixtures-"));
	try {
		run(dir, "git", ["init", "-q"]);
		put(dir, "README.md", "baseline");
		run(dir, "git", ["add", "."]);
		run(dir, "git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "baseline"]);
		for (const [fixture, expected] of [
			["test/board/board-orchestration-fixture.ts", "test/board/board-orchestration-m2.test.ts"],
			["test/runtime/continuity-fixture.ts", "test/runtime/continuity-delegation.test.ts"],
			["test/security/multi-tenant-fixture.ts", "test/security/multi-tenant-access.test.ts"],
			["test/storage/storage-board-fixture.ts", "test/storage/storage-board-transactions.test.ts"],
		] as const) {
			put(dir, fixture, "// fixture");
			const output = run(dir, process.execPath, [script]);
			assert.ok(output.includes(expected), fixture);
			assert.ok(!output.includes(`${fixture}: 未识别`), fixture);
			rmSync(join(dir, fixture));
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
