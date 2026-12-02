import { defineServerExtension } from "@pa/extension-api/server";

export const ASK_USER_QUESTION_TOOLS = ["ask_user_question"] as const;

export default defineServerExtension({
	name: "ask-user-question",
	title: "人工澄清与决策提问",
	description: "通过 Pi 原生对话向用户提出结构化问题。",
	kind: "builtin-pi",
	tools: ASK_USER_QUESTION_TOOLS,
	builtinPiEntry: "pi-extensions/ask-user-question/index.ts",
	interactiveTools: ASK_USER_QUESTION_TOOLS,
});
