// Must match the reserved choices in pi-extensions/ask-user-question/src/core.ts and dialogs.ts.
export const ASK_OTHER_CHOICE = "Other…";
export const ASK_SKIP_CHOICE = "Skip";
const ASK_DISCUSS_CHOICE = "Discuss this…";
const ASK_CHAT_CHOICE = "Chat about this";
const RESERVED = new Set([ASK_OTHER_CHOICE, ASK_SKIP_CHOICE, ASK_DISCUSS_CHOICE, ASK_CHAT_CHOICE]);

export interface AskSelectLayout {
	/** Model-authored options only. */
	options: string[];
	skippable: boolean;
}

/** Recognizes an `ask_user_question` select (options + reserved choices); null for other select dialogs. */
export function askSelectLayout(options: readonly string[] | undefined): AskSelectLayout | null {
	if (!options?.includes(ASK_OTHER_CHOICE) || !options.includes(ASK_CHAT_CHOICE)) return null;
	return {
		options: options.filter((opt) => !RESERVED.has(opt)),
		skippable: options.includes(ASK_SKIP_CHOICE),
	};
}
