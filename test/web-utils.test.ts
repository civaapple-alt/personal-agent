import assert from "node:assert/strict";
import test from "node:test";
import { getApiBaseUrl, resolveApiUrl, setApiBaseUrl } from "../apps/web/src/api/client.ts";
import {
	createPastedTextAttachment,
	isSupportedImageDescriptor as isSupportedImageFile,
	prepareComposerTextFiles as prepareComposerFiles,
	shouldFoldPastedText,
} from "../apps/web/src/textAttachments.ts";
import {
	formatByteSize,
	formatElapsedDuration,
	inferDelegationMood,
	stripMarkdownFormatting,
} from "../apps/web/src/utils.ts";

test("API client base URL resolution defaults to same-origin and normalizes explicit bases", () => {
	const prev = getApiBaseUrl();
	try {
		setApiBaseUrl("");
		assert.equal(resolveApiUrl("/api/bootstrap"), "/api/bootstrap");
		setApiBaseUrl("http://127.0.0.1:4310/");
		assert.equal(resolveApiUrl("/api/bootstrap"), "http://127.0.0.1:4310/api/bootstrap");
	} finally {
		setApiBaseUrl(prev);
	}
});

test("text attachment helpers fold long pastes and validate text/image descriptors", async () => {
	assert.equal(shouldFoldPastedText("short line"), false);
	assert.equal(shouldFoldPastedText("line\n".repeat(12)), true);
	const pasted = createPastedTextAttachment("alpha\nbeta\ngamma", 0);
	assert.equal(pasted.kind, "pasted_text");
	assert.equal(pasted.lineCount, 3);
	assert.equal(isSupportedImageFile({ name: "a.png", type: "image/png" }), true);
	assert.equal(isSupportedImageFile({ name: "a.exe", type: "application/octet-stream" }), false);

	const prepared = await prepareComposerFiles(
		[
			{
				name: "notes.md",
				type: "text/markdown",
				size: 12,
				arrayBuffer: async () => new TextEncoder().encode("# Hello\nBody").buffer,
			},
		],
		0,
	);
	assert.equal(prepared.attachments.length, 1);
	assert.equal(prepared.attachments[0]?.name, "notes.md");
});

test("formatters strip markdown, format sizes/durations, and infer delegation mood", () => {
	assert.equal(stripMarkdownFormatting("# **Title**\n- `code` item"), "Title code item");
	assert.equal(formatByteSize(512), "512 B");
	assert.equal(formatByteSize(2048), "2.0 KB");
	assert.equal(formatElapsedDuration(45), "45s");
	assert.equal(formatElapsedDuration(125), "2m 5s");
	assert.equal(inferDelegationMood("正在写入代码"), "tool");
	assert.equal(inferDelegationMood("整理最终报告"), "finalizing");
});
