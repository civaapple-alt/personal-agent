/**
 * PA workflow routing extension (`pa-extensions/workflow/pi`).
 * Contributes a 3-line, byte-stable `pa-workflow` named section via in-place mutation of
 * `event.systemPromptOptions.sections` (never returns `systemPrompt` — preserves Prompt Cache).
 * Strictly skipped for `subagent` sessions so board workers are never hijacked by the root router.
 */

export const WORKFLOW_SECTION = "pa-workflow";

export const WORKFLOW_RULE = [
	"At the start of a new piece of work, read the pa-choosing-a-workflow skill before any other tool call for project spec onboarding, any change to what the product does (a feature, behavior change, or bug fix, however small), multi-specialist board collaboration or independent review, formal Git Space deliverables, or reusable skill capture.",
	"Questions, explanations, read-only checks, and edits that change no behavior (typos, documentation or configuration only, mechanical refactors) proceed directly without loading or announcing a workflow.",
	"Continue work already routed to a workflow without routing it again; if that workflow's SKILL.md text is no longer in your context (for example after compaction), read its SKILL.md again before the next step. When concrete repeated evidence suggests reusable knowledge, suggest inspecting existing Skills and following pa-capturing-skills; do not suggest capture for routine one-off work.",
].join("\n");

export interface WorkflowPiExtensionApi {
	on?(
		event: string,
		handler: (event: {
			systemPromptOptions?: {
				sections?: Record<string, string>;
			};
		}) => undefined | Promise<undefined>,
	): void;
}

export default function workflowPiExtension(pi: WorkflowPiExtensionApi): void {
	const role = (process.env.PA_UNIFIED_ROLE?.trim() || "main").toLowerCase();
	if (role === "subagent") return;
	if (typeof pi.on !== "function") return;

	pi.on("before_agent_start", (event) => {
		const sections = event?.systemPromptOptions?.sections;
		if (!sections || typeof sections !== "object") return;
		sections[WORKFLOW_SECTION] = WORKFLOW_RULE;
		// Intentionally return undefined so Pi patches only this named section (zero Prompt Cache bust).
	});
}
