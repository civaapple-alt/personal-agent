import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	addSpaceDocRef,
	composePromptWithSpaceDocs,
	splitPromptSpaceDocs,
} from "../apps/web/src/components/unified/space-doc-refs.ts";
import { openUnifiedDatabase, UnifiedRunStore } from "../packages/server/src/orchestrator/unified/index.ts";
import { openPersonalAgentDatabase } from "../packages/server/src/storage/database.ts";

const doc = {
	id: "doc_1",
	title: "backend 边界侦察报告",
	ownerDir: "agents/scout-backend",
	filePath: "agents/scout-backend/docs/doc_1.md",
};

describe("Space doc references in the composer", () => {
	it("adds a doc once", () => {
		assert.equal(addSpaceDocRef(addSpaceDocRef([], doc), doc).length, 1);
	});

	it("appends read_space pointers instead of content", () => {
		assert.equal(composePromptWithSpaceDocs("细化 backend", []), "细化 backend");
		assert.equal(
			composePromptWithSpaceDocs("细化 backend", [doc]),
			"细化 backend\n\n引用的 Space 文档（请用 read_space 按 pageId 阅读）：\n- backend 边界侦察报告 pageId=doc_1 path=agents/scout-backend/docs/doc_1.md",
		);
		assert.match(composePromptWithSpaceDocs("", [doc]), /^引用的 Space 文档/);
	});

	it("splits a composed prompt back into the user text and doc references", () => {
		const composed = composePromptWithSpaceDocs("这个是之前 scout 总结的文档", [doc]);
		assert.deepEqual(splitPromptSpaceDocs(composed), {
			body: "这个是之前 scout 总结的文档",
			refs: [{ id: "doc_1", title: "backend 边界侦察报告", filePath: "agents/scout-backend/docs/doc_1.md" }],
		});
		assert.deepEqual(splitPromptSpaceDocs("普通问题"), { body: "普通问题", refs: [] });
		const broken = "引用的 Space 文档（请用 read_space 按 pageId 阅读）：\n随便写的";
		assert.deepEqual(splitPromptSpaceDocs(broken), { body: broken, refs: [] });
	});
});

describe("TaskRun promptText", () => {
	for (const [name, open] of [
		["unified DB", () => openUnifiedDatabase(":memory:")],
		["personal-agent DB", () => openPersonalAgentDatabase(":memory:")],
	] as const) {
		it(`persists the full prompt next to the 80-char title (${name})`, () => {
			const db = open();
			try {
				const store = new UnifiedRunStore(db);
				const prompt = `${"长".repeat(90)}\n\n${composePromptWithSpaceDocs("", [doc])}`;
				const chat = store.createChat({ projectId: null, ownerUserId: "u1", chatRole: "main", title: "c" });
				const run = store.createTaskRun({
					chatId: chat.id,
					projectId: null,
					instanceName: "main",
					tools: [],
					title: prompt.slice(0, 80),
					promptText: prompt,
				});
				const bare = store.createTaskRun({ chatId: chat.id, projectId: null, instanceName: "main", tools: [] });
				assert.equal(store.getTaskRun(run.id)?.promptText, prompt);
				assert.equal(store.getTaskRun(run.id)?.title?.length, 80);
				assert.equal("promptText" in (store.getTaskRun(bare.id) ?? {}), false);
			} finally {
				db.close();
			}
		});
	}
});
