/** Real Pi RPC unified runtime smoke script (`npm run demo:unified`, P-1005 S4). */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UnifiedChatRuntime } from "../orchestrator/unified/unified-runtime.ts";
import { DialogBroker } from "../server/dialog-broker.ts";
import { openPersonalAgentDatabase } from "../storage/database.ts";
import { PersonalAgentStore } from "../storage/repositories.ts";

function printHelp(): void {
	console.log(`Usage: npm run demo:unified -- [--keep] [--help]

Runs a real local Pi RPC unified turn (UnifiedChatRuntime + save_space_page + real model)
in an isolated temporary directory without touching .data/.

Options:
  --keep   Preserve the temporary directory after exit
  --help   Show this help message without invoking any model
`);
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	if (args.includes("--help") || args.includes("-h")) {
		printHelp();
		return;
	}
	const keep = args.includes("--keep");
	const dir = mkdtempSync(join(tmpdir(), "pa-demo-unified-"));
	const db = openPersonalAgentDatabase(join(dir, "pa.db"));
	const store = new PersonalAgentStore(db, { spacesDir: join(dir, "spaces") });
	const dialogBroker = new DialogBroker();
	const events: string[] = [];

	const runtime = new UnifiedChatRuntime({
		store,
		dialogBroker,
		defaultCwd: dir,
		sessionsDir: join(dir, "sessions"),
		broadcast: (eventName) => {
			events.push(eventName);
		},
	});

	try {
		const owner = store.ensureLocalBootstrapAdmin("Local Owner");
		const space = store.spaces.createCustomSpace({
			name: "Unified Demo Space",
			orgId: null,
			ownerUserId: owner.id,
			visibility: "private",
			createdBy: owner.id,
		});
		const { project, mainChat } = store.unified.createProject({
			name: "Unified Smoke Project",
			sharedSpaceId: space.id,
			createdByUserId: owner.id,
		});

		await runtime.startTurn({
			chatId: mainChat.id,
			userId: owner.id,
			prompt:
				"请简短回复「UNIFIED_SMOKE_OK」并用 save_space_page 保存一篇标题为「Unified Smoke Note」的 docs 文档，正文包含 UNIFIED_SPACE_OK。",
		});
		await runtime.waitForIdle(mainChat.id);

		const runs = runtime.listChatRuns(mainChat.id);
		const docs = store.spaces.listDocuments({ spaceId: space.id });
		console.log(
			JSON.stringify(
				{
					projectId: project.id,
					runCount: runs.length,
					status: runs.at(-1)?.status ?? null,
					actualModel: runs.at(-1)?.actualModel ?? null,
					outputPreview: (runs.at(-1)?.outputText ?? "").slice(0, 200),
					savedDocs: docs.map((d) => ({ id: d.id, title: d.title, revision: d.revision })),
					sseEventCount: events.length,
				},
				null,
				2,
			),
		);
	} finally {
		runtime.closeAll();
		dialogBroker.cancelAll();
		db.close();
		if (!keep) rmSync(dir, { recursive: true, force: true });
	}
}

void main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
