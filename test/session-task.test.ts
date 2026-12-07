import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { UnifiedTaskRunRecord } from "../packages/server/src/orchestrator/unified/run-state-rows.ts";
import { firstSessionUserText, withDelegationTask } from "../packages/server/src/orchestrator/unified/session-task.ts";

test("an older delegation run recovers its task from the first session user message", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pa-session-task-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "session.jsonl");
	writeFileSync(
		file,
		[
			JSON.stringify({ type: "session", id: "s1" }),
			JSON.stringify({
				type: "message",
				message: { role: "system", content: "You are a coding assistant." },
			}),
			JSON.stringify({
				type: "message",
				message: { role: "user", content: [{ type: "text", text: "Audit legacy/demo-vuln." }] },
			}),
			"",
		].join("\n"),
	);
	assert.equal(firstSessionUserText(file), "Audit legacy/demo-vuln.");
	const run = {
		triggerSource: "main_delegation",
		promptText: undefined,
		piSessionFile: file,
		title: "安全审计",
	} as UnifiedTaskRunRecord;
	assert.equal(withDelegationTask(run).promptText, "Audit legacy/demo-vuln.");
	assert.equal(withDelegationTask({ ...run, promptText: "already stored" }).promptText, "already stored");
});
