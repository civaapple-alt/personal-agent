/**
 * Portable Pi extension for `pi-spec-graph`.
 * Registers the 8 `spec_*` tools and contributes a cache-stable `pi-spec-graph` named section
 * via in-place mutation of `event.systemPromptOptions.sections` (never returns `systemPrompt`).
 * Automatically adapts to read-only `--tools` allowlists without any host env vars.
 * Zero `@pa/*` dependencies — works identically in vanilla Pi CLI and RPC hosts.
 */

import {
	registerSpecTools,
	SPEC_ALL_TOOLS,
	SPEC_READ_TOOLS,
	SPEC_WRITE_TOOLS,
	type SpecExtensionApi,
} from "./tools/index.ts";

export const SPEC_SECTION = "pi-spec-graph";

export const SPEC_RULE_FULL = [
	"Specs are this project's ground truth.",
	"- Consult the relevant spec when work is governed by or may alter a documented boundary, contract, invariant, behavior, or architecture decision; localized work need not read unrelated specs.",
	"- spec_search finds the governing sections by words; spec_grep matches an exact pattern.",
	"- Treat applicable decisions and contracts as authoritative; reconcile contradictions instead of diverging.",
	"- When a change alters a boundary, contract, invariant, or decision, update the owning spec as part of that change.",
].join("\n");

export const SPEC_RULE_READONLY = [
	"Specs are this project's ground truth.",
	"- Consult the relevant spec when work is governed by a documented boundary, contract, invariant, behavior, or architecture decision; localized work need not read unrelated specs.",
	"- spec_search finds the governing sections by words; spec_grep matches an exact pattern.",
	"- Treat applicable decisions and contracts as authoritative.",
].join("\n");

export { SPEC_ALL_TOOLS, SPEC_READ_TOOLS, SPEC_WRITE_TOOLS };

const READ_TOOL_SET: ReadonlySet<string> = new Set(SPEC_READ_TOOLS);
const WRITE_TOOL_SET: ReadonlySet<string> = new Set(SPEC_WRITE_TOOLS);

/** Resolve which spec rule (full / read-only / none) matches the session's active tool list. */
export function resolveSpecPromptRule(activeTools: readonly string[] | null | undefined): string | null {
	if (!activeTools) return SPEC_RULE_FULL;
	const hasWrite = activeTools.some((tool) => WRITE_TOOL_SET.has(tool));
	if (hasWrite) return SPEC_RULE_FULL;
	const hasRead = activeTools.some((tool) => READ_TOOL_SET.has(tool));
	if (hasRead) return SPEC_RULE_READONLY;
	return null;
}

export default function specGraphExtension(pi: SpecExtensionApi): void {
	registerSpecTools(pi);

	if (typeof pi.on === "function") {
		pi.on("before_agent_start", (event) => {
			const sections = event?.systemPromptOptions?.sections;
			if (!sections || typeof sections !== "object") return;
			const activeTools = typeof pi.getActiveTools === "function" ? pi.getActiveTools() : null;
			const rule = resolveSpecPromptRule(activeTools);
			if (rule) {
				sections[SPEC_SECTION] = rule;
			}
			// Intentionally return undefined so Pi patches only this named section (preserves Prompt Cache).
		});
	}
}
