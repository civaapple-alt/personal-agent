import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("test runner isolates PA runtime variables and keeps unrelated environment", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-test-runner-"));
	try {
		const env = { ...process.env };
		delete env.NODE_TEST_CONTEXT;
		mkdirSync(join(dir, "test"));
		mkdirSync(join(dir, "test", "board"));
		writeFileSync(
			join(dir, "test", "board", "environment.test.ts"),
			`
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import test from "node:test";
test("isolated environment", () => {
  assert.equal(process.env.PA_WEB_SEARCH_PROVIDER, undefined);
  assert.equal(process.env.PA_ATTACHED_CONTEXT_FILES_JSON, undefined);
  assert.equal(process.env.PA_UNKNOWN_FUTURE_SETTING, undefined);
  assert.equal(process.env.RUNNER_TEST_SENTINEL, "preserved");
  assert.ok(process.env.PI_CODING_AGENT_DIR);
  assert.notEqual(process.env.PI_CODING_AGENT_DIR, "original-pi-dir");
  writeFileSync("pi-dir", process.env.PI_CODING_AGENT_DIR);
});
`,
		);
		writeFileSync(
			join(dir, "test", "root.test.ts"),
			'import { writeFileSync } from "node:fs"; import test from "node:test"; test("root", () => writeFileSync("root-ran", "yes"));',
		);
		const result = spawnSync(process.execPath, [resolve("scripts/run-tests.mjs")], {
			cwd: dir,
			encoding: "utf8",
			timeout: 15_000,
			env: {
				...env,
				PA_WEB_SEARCH_PROVIDER: "exa",
				PA_ATTACHED_CONTEXT_FILES_JSON: "[]",
				PA_UNKNOWN_FUTURE_SETTING: "present",
				PI_CODING_AGENT_DIR: "original-pi-dir",
				RUNNER_TEST_SENTINEL: "preserved",
			},
		});
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(join(dir, "root-ran")));
		assert.equal(existsSync(readFileSync(join(dir, "pi-dir"), "utf8")), false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("test runner selects only requested files and rejects unknown paths", () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-test-selection-"));
	try {
		mkdirSync(join(dir, "test"));
		mkdirSync(join(dir, "test", "board"));
		writeFileSync(
			join(dir, "test", "board", "selected.test.ts"),
			`
import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync } from "node:fs";
test("selected", () => {
  assert.equal(process.env.PA_WEB_SEARCH_PROVIDER, undefined);
  assert.ok(process.env.PI_CODING_AGENT_DIR);
  writeFileSync("selected-ran", "yes");
});
`,
		);
		writeFileSync(join(dir, "test", "other.test.ts"), 'throw new Error("unselected test ran");');
		const env: NodeJS.ProcessEnv = { ...process.env, PA_WEB_SEARCH_PROVIDER: "exa" };
		delete env.NODE_TEST_CONTEXT;
		const selected = spawnSync(
			process.execPath,
			[resolve("scripts/run-tests.mjs"), "--file", "test/board/selected.test.ts"],
			{
				cwd: dir,
				encoding: "utf8",
				timeout: 15_000,
				env,
			},
		);
		assert.equal(selected.status, 0, selected.stderr || selected.stdout);
		assert.ok(existsSync(join(dir, "selected-ran")));
		const missing = spawnSync(
			process.execPath,
			[resolve("scripts/run-tests.mjs"), "--file", "test/missing.test.ts"],
			{
				cwd: dir,
				encoding: "utf8",
				timeout: 15_000,
				env,
			},
		);
		assert.notEqual(missing.status, 0);
		assert.match(missing.stderr, /Unknown test file/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
