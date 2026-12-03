import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	MAIN_AGGREGATION_TITLE,
	shouldShowUserPromptBubble,
} from "../apps/web/src/components/unified/unified-task-run-card.ts";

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
});
