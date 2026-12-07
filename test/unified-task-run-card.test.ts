import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	copyableAgentReply,
	liveRunPlaceholder,
	MAIN_AGGREGATION_TITLE,
	shouldShowUserPromptBubble,
	subagentAssignment,
} from "../apps/web/src/components/unified/unified-task-run-card.ts";

describe("copyable agent reply", () => {
	it("returns the trimmed markdown of a finished reply", () => {
		assert.equal(copyableAgentReply({ status: "completed", outputText: "  结论\n" }), "结论");
		assert.equal(copyableAgentReply({ status: "failed", outputText: "中途失败" }), "中途失败");
		assert.equal(copyableAgentReply({ status: "cancelled", outputText: "已取消前的正文" }), "已取消前的正文");
		assert.equal(copyableAgentReply({ status: "interrupted", outputText: "中断前的正文" }), "中断前的正文");
	});

	it("omits open runs and empty bodies", () => {
		assert.equal(copyableAgentReply({ status: "queued", outputText: "还没开始" }), null);
		assert.equal(copyableAgentReply({ status: "running", outputText: "正在写" }), null);
		assert.equal(copyableAgentReply({ status: "waiting_human", outputText: "等你回答" }), null);
		assert.equal(copyableAgentReply({ status: "completed", outputText: "  \n" }), null);
	});

	it("appends visualize diagrams and comparisons after the prose", () => {
		const text = copyableAgentReply({
			status: "completed",
			outputText: "上图展示了三者关系。",
			toolCards: [
				{
					toolCallId: "viz-diagram",
					toolName: "visualize",
					args: { type: "diagram", title: "关系图", mermaid: "graph TB\n  A-->B" },
				},
				{
					toolCallId: "viz-compare",
					toolName: "visualize",
					args: {
						type: "comparison",
						title: "对比",
						options: [
							{
								name: "TypeScript",
								description: "JS 超集",
								pros: ["编译期抓错"],
								cons: ["需要编译"],
								recommended: true,
							},
						],
					},
				},
				{
					toolCallId: "next",
					toolName: "suggest_next_steps",
					args: { suggestions: [{ label: "继续", prompt: "再写一段" }] },
				},
			],
		});
		assert.equal(
			text,
			[
				"上图展示了三者关系。",
				"关系图\n\n```mermaid\ngraph TB\n  A-->B\n```",
				"对比\n\n### TypeScript · 推荐\nJS 超集\n+ 编译期抓错\n− 需要编译",
			].join("\n\n"),
		);
	});

	it("copies a diagram when the prose is empty", () => {
		assert.equal(
			copyableAgentReply({
				status: "completed",
				outputText: "",
				toolCards: [
					{ toolCallId: "viz", toolName: "visualize", args: { type: "diagram", mermaid: "graph LR\n  A-->B" } },
				],
			}),
			"```mermaid\ngraph LR\n  A-->B\n```",
		);
	});
});

describe("subagent assignment", () => {
	it("shows the role line and the full task for a delegation, and nothing for a user turn", () => {
		assert.deepEqual(
			subagentAssignment({
				triggerSource: "main_delegation",
				title: "安全审计",
				promptText: "Audit legacy/demo-vuln and write the report.",
				roleDescription: "Adversarial security reviewer",
			}),
			{
				description: "Adversarial security reviewer",
				task: "Audit legacy/demo-vuln and write the report.",
			},
		);
		assert.equal(
			subagentAssignment({
				triggerSource: "user_main",
				title: "看看这个技能",
				promptText: "看看这个技能",
			}),
			null,
		);
	});
});

describe("UnifiedTaskRunCard chat bubble gating", () => {
	it("shows a user bubble for real user prompts on main/direct turns", () => {
		assert.equal(
			shouldShowUserPromptBubble({
				triggerSource: "user_main",
				title: "侦察一下技术栈",
			}),
			true,
		);
		assert.equal(
			shouldShowUserPromptBubble({
				triggerSource: "user_direct_subagent",
				title: "补充一下依赖版本",
			}),
			true,
		);
	});

	it("hides the user bubble for aggregation titles and non-user triggers", () => {
		assert.equal(
			shouldShowUserPromptBubble({
				triggerSource: "user_main",
				title: MAIN_AGGREGATION_TITLE,
			}),
			false,
		);
		assert.equal(
			shouldShowUserPromptBubble({
				triggerSource: "main_delegation",
				title: "scout the stack",
			}),
			false,
		);
		assert.equal(
			shouldShowUserPromptBubble({
				triggerSource: "user_main",
				title: "   ",
			}),
			false,
		);
	});

	it("shows the user bubble on the live placeholder built from unified_chat_started", () => {
		const base = { runId: "run_1", chatId: "chat_1", projectId: "proj_1", instanceName: "main" };
		assert.equal(
			shouldShowUserPromptBubble(liveRunPlaceholder({ ...base, title: "看一下目录", triggerSource: "user_main" })),
			true,
		);
		assert.equal(shouldShowUserPromptBubble(liveRunPlaceholder(base)), false);
	});
});
