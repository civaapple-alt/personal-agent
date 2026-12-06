import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { askSelectLayout } from "../apps/web/src/components/chat/ask-dialog-options.ts";
import { DialogBroker } from "../packages/server/src/server/dialog-broker.ts";

interface AskAnswerView {
	questionIndex: number;
	answer: string | null;
}
type AskOutcomeView = { kind: string; result?: { answers: AskAnswerView[]; cancelled: boolean } };

// Loaded by path: the extension's Pi type package is not installed for the root typecheck.
const extDir = "../pi-extensions/ask-user-question/src";
const { askWithDialogs } = (await import(`${extDir}/dialogs.ts`)) as {
	askWithDialogs: (request: unknown) => Promise<AskOutcomeView>;
};
const { buildQuestionnaireResponse } = (await import(`${extDir}/core.ts`)) as {
	buildQuestionnaireResponse: (result: unknown, args: unknown) => { content: { text: string }[] };
};

const questions = [
	{ header: "范围", question: "先做哪个模块？", options: [{ label: "backend", description: "" }] },
	{ header: "粒度", question: "spec 粒度？", options: [{ label: "真实边界", description: "" }] },
];

describe("ask card options", () => {
	it("Skip leaves only the current question unanswered", async () => {
		const replies = ["Skip", "真实边界"];
		const ctx = {
			ui: {
				select: async (_title: string, choices: string[]) => {
					assert.ok(choices.includes("Skip"));
					return replies.shift();
				},
				input: async () => undefined,
			},
		};
		const outcome = await askWithDialogs({ toolCallId: "call_1", args: { questions }, signal: undefined, ctx });
		assert.equal(outcome.kind, "answered");
		if (!outcome.result) return;
		assert.equal(outcome.result.cancelled, false);
		assert.deepEqual(
			outcome.result.answers.map((a) => [a.questionIndex, a.answer]),
			[[1, "真实边界"]],
		);
		const text = buildQuestionnaireResponse(outcome.result, { questions }).content[0]!.text;
		assert.match(text, /The user declined to answer: "先做哪个模块？"/);
	});

	it("recognizes the ask select and hides reserved choices", () => {
		assert.deepEqual(askSelectLayout(["A — x", "B — y", "Other…", "Discuss this…", "Chat about this", "Skip"]), {
			options: ["A — x", "B — y"],
			skippable: true,
		});
		assert.equal(askSelectLayout(["允许", "拒绝"]), null);
	});

	it("answers the next input dialog with the inline「其他」text without showing it", async () => {
		const broker = new DialogBroker();
		const member = { id: "main", displayName: "Main Agent" };
		const shown: string[] = [];
		broker.onEvent((ev) => {
			if (ev.type === "dialog_requested") shown.push(ev.dialog.request.method);
		});
		const select = broker.requestApproval({
			matterId: "chat_1",
			member,
			request: { type: "extension_ui_request", id: "d1", method: "select", title: "Q", options: ["Other…"] },
		});
		assert.equal(broker.respond("d1", { value: "Other…" }, "1 和 2 都可以"), true);
		assert.deepEqual(await select, { value: "Other…" });

		const input = await broker.requestApproval({
			matterId: "chat_1",
			member,
			request: { type: "extension_ui_request", id: "d2", method: "input", title: "Q" },
		});
		assert.deepEqual(input, { value: "1 和 2 都可以" });
		assert.deepEqual(shown, ["select"]);

		const sel2 = broker.requestApproval({
			matterId: "chat_1",
			member,
			request: { type: "extension_ui_request", id: "d3", method: "select", title: "Q2", options: ["Other…"] },
		});
		assert.equal(broker.listPending("chat_1").length, 1, "non-input dialogs are always shown");
		broker.cancelForMatter("chat_1");
		await sel2;
	});
});
