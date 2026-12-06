import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addSpaceDocRef, composePromptWithSpaceDocs } from "../apps/web/src/components/unified/space-doc-refs.ts";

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
});
