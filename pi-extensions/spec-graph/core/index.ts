/**
 * Public barrel for the pi-free spec-graph core model.
 * Zero `@pa/*` and zero Pi SDK dependencies.
 */

export {
	buildGraph,
	type DuplicateIdRecord,
	isFinishedTaskSpec,
	type SpecFileInput,
	type SpecGraph,
	type SpecNode,
} from "./graph.ts";
export {
	type FrontmatterPatch,
	type FrontmatterPatchValue,
	type ParsedSpecDocument,
	parseSpecDocument,
	SPEC_CANONICAL_FIELD_ORDER,
	SPEC_LIST_FIELDS,
	SPEC_STATUSES,
	SPEC_TYPES,
	type SpecFrontmatter,
	type SpecListField,
	serializeSpecFrontmatter,
	updateFrontmatterText,
} from "./parse.ts";
export {
	type GraphSliceMode,
	type GrepSpecsOptions,
	type GrepSpecsResult,
	grepSpecs,
	matchesFilters,
	type SliceGraphOptions,
	type SpecGraphSliceEdge,
	type SpecGraphSliceResult,
	type SpecGrepMatch,
	type SpecMetadataFilter,
	sliceGraph,
} from "./query.ts";
export {
	type SearchSpecsOptions,
	type SpecSectionHit,
	searchSpecs,
	tokenizeText,
} from "./search.ts";
export { extractSections, type SpecSection } from "./sections.ts";
export {
	compareEntryNamesNfc,
	ensurePaContextGitExcluded,
	evictSpecIndex,
	getSpecIndex,
	IGNORED_SPEC_DIRS,
	isPaContextGitTracked,
	PA_CONTEXT_REL_DIR,
	projectHasSpecs,
	resolveSpecPath,
	SpecIndex,
} from "./store.ts";
export {
	type SpecValidationIssue,
	type SpecValidationIssueKind,
	type SpecValidationResult,
	validateSpecs,
} from "./validate.ts";
