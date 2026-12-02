/**
 * Legacy Pi workflow routing hook removed in P-1004-F3.
 * Workflow Skills are discovered natively via Pi `--skill` without mutating systemPrompt.
 */
export default function workflowPiExtension(): void {
	// Intentionally no-op: never patch systemPrompt at before_agent_start.
}
