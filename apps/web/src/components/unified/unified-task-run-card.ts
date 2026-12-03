import type { UnifiedTaskRunDto } from "../../api/unified.ts";

/** Fixed Main aggregation title — not a user prompt bubble. */
export const MAIN_AGGREGATION_TITLE = "汇总子代理结果";

export function shouldShowUserPromptBubble(run: Pick<UnifiedTaskRunDto, "triggerSource" | "title">): boolean {
	if (run.triggerSource !== "user_main" && run.triggerSource !== "user_direct_subagent") return false;
	const title = run.title?.trim();
	if (!title || title === MAIN_AGGREGATION_TITLE) return false;
	return true;
}
