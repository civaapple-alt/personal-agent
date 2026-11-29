/** Precedence for the model configuration an owner would use on its next execution (P-0919 S2). */
import type { ModelConfigSource } from "@pa/contracts/model-runs";
import type { ModelSelection } from "@pa/contracts/model-selection";
import type { ThinkingLevel } from "@pa/contracts/thinking-levels";

export interface NextModelInputs {
	/** Board agent override persisted on `matter_board_members`. */
	boardOverride?: ModelSelection | null;
	/** `matter.modelSelection`, only for the matter lead running its own lead turn. */
	matterOverride?: ModelSelection | null;
	/** Enabled organisation AI role override for the executing member. */
	orgOverride?: ModelSelection | null;
	platformDefault?: ModelSelection | null;
}

export interface NextModelResolution {
	source: ModelConfigSource;
	selection: ModelSelection | null;
}

/**
 * Mirrors `resolveWorkerModelSelection`: Board override, then the matter lead override, then the member's
 * organisation role override, then the platform default, and finally Pi's own default (no explicit model).
 * Keeping this in one pure function is what stops the UI from re-deriving precedence on its own.
 */
export function resolveNextModelConfiguration(input: NextModelInputs): NextModelResolution {
	if (input.boardOverride) return { source: "board", selection: input.boardOverride };
	if (input.matterOverride) return { source: "matter", selection: input.matterOverride };
	if (input.orgOverride) return { source: "org", selection: input.orgOverride };
	if (input.platformDefault) return { source: "platform", selection: input.platformDefault };
	return { source: "pi", selection: null };
}

/**
 * Mirrors `resolveWorkerModelSelection` for the level part only: Pi's catalog default is consulted when the
 * configured selection is absent or leaves the level unspecified, and the role template may fill a level only
 * in that same branch. An explicitly configured level always wins over the template.
 */
export function applyNextModelLevels(input: {
	configured: ModelSelection | null;
	piDefault: ModelSelection | null;
	templateThinking?: ThinkingLevel;
}): { selection: ModelSelection | null; thinkingLevelInherited: boolean } {
	let selection = input.configured;
	let thinkingLevelInherited = false;
	if (!input.configured || input.configured.thinkingLevel === undefined) {
		const piDefault = input.piDefault;
		const piDefaultMatches =
			piDefault != null &&
			(input.configured === null ||
				(piDefault.provider === input.configured.provider && piDefault.model === input.configured.model));
		if (!input.configured || piDefaultMatches) {
			selection = piDefault;
			thinkingLevelInherited = piDefaultMatches && piDefault?.thinkingLevel !== undefined;
		}
		if (selection && input.templateThinking) {
			selection = { ...selection, thinkingLevel: input.templateThinking };
			thinkingLevelInherited = false;
		}
	}
	return { selection: selection ?? null, thinkingLevelInherited };
}
