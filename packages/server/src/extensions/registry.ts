import type { PaExtensionSummary } from "@pa/contracts/extensions";
import askUserQuestion from "@pa/ext-ask-user-question/server";
import nextSteps from "@pa/ext-next-steps/server";
import selfInspect from "@pa/ext-self-inspect/server";
import skillCapture from "@pa/ext-skill-capture/server";
import space from "@pa/ext-space/server";
import visualize from "@pa/ext-visualize/server";
import webAccess from "@pa/ext-web-access/server";
import workflow from "@pa/ext-workflow/server";
import { type PaServerExtension, summarizeServerExtension } from "@pa/extension-api/server";

export interface ServerExtensionEntry {
	readonly specifier: string;
	readonly extension: PaServerExtension;
}

/** Static registry of all built-in PA server extensions (RPC subprocess assembly + governance). */
export const builtinServerExtensions: readonly ServerExtensionEntry[] = [
	{ specifier: "@pa/ext-space/server", extension: space },
	{ specifier: "@pa/ext-skill-capture/server", extension: skillCapture },
	{ specifier: "@pa/ext-ask-user-question/server", extension: askUserQuestion },
	{ specifier: "@pa/ext-visualize/server", extension: visualize },
	{ specifier: "@pa/ext-next-steps/server", extension: nextSteps },
	{ specifier: "@pa/ext-web-access/server", extension: webAccess },
	{ specifier: "@pa/ext-workflow/server", extension: workflow },
	{ specifier: "@pa/ext-self-inspect/server", extension: selfInspect },
];

export function listServerExtensionSummaries(): PaExtensionSummary[] {
	return builtinServerExtensions.map((entry) => summarizeServerExtension(entry.extension));
}

export function findServerExtension(name: string): PaServerExtension | undefined {
	return builtinServerExtensions.find((entry) => entry.extension.name === name)?.extension;
}
