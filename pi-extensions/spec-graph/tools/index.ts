/**
 * Eight thin Pi tool wrappers over `pi-extensions/spec-graph/core`.
 * Read/validate (5): spec_search, spec_grep, spec_get, spec_graph, spec_validate.
 * Manage (3): spec_create, spec_update (frontmatter-only), spec_delete.
 * Zero `@pa/*` dependencies.
 */

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
	ensurePaContextGitExcluded,
	type FrontmatterPatch,
	type GraphSliceMode,
	getSpecIndex,
	grepSpecs,
	isPaContextGitTracked,
	PA_CONTEXT_REL_DIR,
	resolveSpecPath,
	searchSpecs,
	serializeSpecFrontmatter,
	sliceGraph,
	updateFrontmatterText,
	validateSpecs,
} from "../core/index.ts";

export const SPEC_READ_TOOLS = ["spec_search", "spec_grep", "spec_get", "spec_graph", "spec_validate"] as const;
export const SPEC_WRITE_TOOLS = ["spec_create", "spec_update", "spec_delete"] as const;
export const SPEC_ALL_TOOLS = [...SPEC_READ_TOOLS, ...SPEC_WRITE_TOOLS] as const;

export interface SpecToolResult {
	content: Array<{ type: "text"; text: string }>;
	details: unknown;
}

export interface SpecToolExecContext {
	cwd?: string;
}

export interface SpecExtensionApi {
	on?(
		event: string,
		handler: (
			event: {
				systemPromptOptions?: {
					sections?: Record<string, string>;
				};
			},
			ctx?: SpecToolExecContext,
		) => undefined | Promise<undefined>,
	): void;
	getActiveTools?(): string[];
	registerTool(tool: {
		name: string;
		label: string;
		description: string;
		promptSnippet?: string;
		parameters: Record<string, unknown>;
		execute(
			callId: string,
			args: Record<string, unknown>,
			signal?: AbortSignal,
			onUpdate?: unknown,
			ctx?: SpecToolExecContext,
		): Promise<SpecToolResult>;
	}): void;
}

function getCwd(ctx?: SpecToolExecContext): string {
	return ctx?.cwd?.trim() ? resolve(ctx.cwd) : process.cwd();
}

function okResult(text: string, details: unknown): SpecToolResult {
	return {
		content: [{ type: "text", text }],
		details,
	};
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	return value
		.filter((item): item is string => typeof item === "string")
		.map((s) => s.trim())
		.filter(Boolean);
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function resolveTargetNode(cwd: string, args: Record<string, unknown>) {
	const index = getSpecIndex(cwd);
	const graph = index.getGraph();
	const id = asString(args.id);
	const rawPath = asString(args.path);
	if (id) {
		const node = graph.byId.get(id);
		if (!node) throw new Error(`Spec not found for id "${id}"`);
		return { graph, node, absPath: resolve(cwd, node.path) };
	}
	if (rawPath) {
		const { absPath, relPath } = resolveSpecPath(cwd, rawPath);
		const node = graph.byPath.get(relPath);
		if (!node) throw new Error(`No valid spec found at path "${relPath}"`);
		return { graph, node, absPath };
	}
	throw new Error("Provide either `id` or `path`");
}

/** Register all 8 `spec_*` tools on a Pi ExtensionAPI. */
export function registerSpecTools(pi: SpecExtensionApi): void {
	pi.registerTool({
		name: "spec_search",
		label: "Search Specs",
		promptSnippet: "Search project specs by ranked sections (BM25F over title, headings, body)",
		description:
			"Find the governing spec sections that answer a question, ranked by BM25F. Accepts a single query or an array of phrasings (fused via RRF). Excludes finished task-specs unless type='task-spec'.",
		parameters: {
			type: "object",
			properties: {
				query: {
					oneOf: [{ type: "string" }, { type: "array", items: { type: "string" }, minItems: 1 }],
					description: "Search query or list of alternative phrasings.",
				},
				type: { type: "string", description: "Optional spec type filter." },
				status: { type: "string", description: "Optional status filter (draft/active/done/deprecated)." },
				tag: { type: "string", description: "Optional tag filter." },
				parent: { type: "string", description: "Optional parent spec id filter." },
				limit: { type: "number", description: "Max hits to return (default 10, max 50)." },
			},
			required: ["query"],
			additionalProperties: false,
		},
		async execute(_callId, args, _signal, _onUpdate, ctx) {
			const cwd = getCwd(ctx);
			const rawQuery = args.query;
			const query =
				typeof rawQuery === "string"
					? rawQuery
					: Array.isArray(rawQuery)
						? rawQuery.filter((q): q is string => typeof q === "string")
						: "";
			const graph = getSpecIndex(cwd).getGraph();
			const hits = searchSpecs(graph, {
				query,
				type: asString(args.type),
				status: asString(args.status),
				tag: asString(args.tag),
				parent: asString(args.parent),
				limit: asNumber(args.limit),
			});
			const summary =
				hits.length === 0
					? "No matching spec sections found."
					: hits
							.map(
								(h, idx) =>
									`${idx + 1}. [${h.specId}] ${h.path}:${h.startLine}-${h.endLine} (${h.headingTrail.join(" > ") || h.title})\n   ${h.snippet}`,
							)
							.join("\n");
			return okResult(summary, { hits });
		},
	});

	pi.registerTool({
		name: "spec_grep",
		label: "Grep Specs",
		promptSnippet: "Regex grep across project specs with metadata filters and pagination",
		description:
			"Match a regular expression across spec files, optionally narrowed by type/status/tag/parent. Excludes finished task-specs unless type='task-spec'.",
		parameters: {
			type: "object",
			properties: {
				pattern: { type: "string", description: "Regular expression pattern." },
				caseSensitive: { type: "boolean", description: "Case-sensitive match (default false)." },
				type: { type: "string" },
				status: { type: "string" },
				tag: { type: "string" },
				parent: { type: "string" },
				offset: { type: "number", description: "Zero-based match offset for pagination." },
				limit: { type: "number", description: "Max matches to return (default 50)." },
				maxBytes: { type: "number", description: "Optional formatted byte budget." },
			},
			required: ["pattern"],
			additionalProperties: false,
		},
		async execute(_callId, args, _signal, _onUpdate, ctx) {
			const cwd = getCwd(ctx);
			const pattern = asString(args.pattern);
			if (!pattern) throw new Error("`pattern` must be a non-empty string");
			const graph = getSpecIndex(cwd).getGraph();
			const res = grepSpecs(graph, {
				pattern,
				caseSensitive: args.caseSensitive === true,
				type: asString(args.type),
				status: asString(args.status),
				tag: asString(args.tag),
				parent: asString(args.parent),
				offset: asNumber(args.offset),
				limit: asNumber(args.limit),
				maxBytes: asNumber(args.maxBytes),
			});
			const lines = res.matches.map((m) => `${m.path}:${m.line} [${m.specId}] ${m.text}`);
			if (res.hasMore && res.nextOffset !== null) {
				lines.push(`... more matches available (nextOffset: ${res.nextOffset}, total: ${res.totalMatched})`);
			}
			return okResult(lines.length > 0 ? lines.join("\n") : "No grep matches in specs.", res);
		},
	});

	pi.registerTool({
		name: "spec_get",
		label: "Get Spec Metadata",
		promptSnippet: "Inspect a spec node's frontmatter, resolved links, and path (no body)",
		description:
			"Return a spec node's frontmatter, resolved parent/children/DAG links, and path without body prose (use read tool for prose).",
		parameters: {
			type: "object",
			properties: {
				id: { type: "string", description: "Spec id." },
				path: { type: "string", description: "Workspace-relative path to the spec file." },
			},
			additionalProperties: false,
		},
		async execute(_callId, args, _signal, _onUpdate, ctx) {
			const cwd = getCwd(ctx);
			const { graph, node } = resolveTargetNode(cwd, args);
			const details = {
				id: node.id,
				type: node.type,
				status: node.status,
				title: node.title,
				path: node.path,
				parent: node.parent ?? null,
				children: graph.childrenById.get(node.id) ?? [],
				"depends-on": node["depends-on"],
				dependents: graph.dependentsById.get(node.id) ?? [],
				references: node.references,
				referencedBy: graph.referencedById.get(node.id) ?? [],
				implements: node.implements,
				implementedBy: graph.implementedById.get(node.id) ?? [],
				covers: node.covers,
				tags: node.tags,
			};
			return okResult(JSON.stringify(details, null, 2), details);
		},
	});

	pi.registerTool({
		name: "spec_graph",
		label: "Slice Spec Graph",
		promptSnippet: "Inspect a bounded subtree, ancestors, or neighbors slice of the spec graph",
		description:
			"Return a bounded slice of the spec graph (subtree, ancestors, or neighbors). Omit `id` for a top-level overview.",
		parameters: {
			type: "object",
			properties: {
				id: { type: "string", description: "Optional root spec id (omit for top-level overview)." },
				mode: { type: "string", enum: ["subtree", "ancestors", "neighbors"], description: "Slice mode." },
				depth: { type: "number", description: "Traversal depth (default 2, max 10)." },
				includeDoneTasks: { type: "boolean", description: "Include status='done' task-specs (default false)." },
			},
			additionalProperties: false,
		},
		async execute(_callId, args, _signal, _onUpdate, ctx) {
			const cwd = getCwd(ctx);
			const graph = getSpecIndex(cwd).getGraph();
			const rawMode = asString(args.mode);
			const mode: GraphSliceMode =
				rawMode === "ancestors" || rawMode === "neighbors" || rawMode === "subtree" ? rawMode : "subtree";
			const slice = sliceGraph(graph, {
				id: asString(args.id),
				mode,
				depth: asNumber(args.depth),
				includeDoneTasks: args.includeDoneTasks === true,
			});
			const text =
				slice.nodes.length === 0
					? "Spec graph is empty."
					: slice.nodes
							.map((n) => `${"  ".repeat(n.depth)}- [${n.id}] (${n.type}, ${n.status}) ${n.title} — ${n.path}`)
							.join("\n");
			return okResult(text, slice);
		},
	});

	pi.registerTool({
		name: "spec_validate",
		label: "Validate Spec Graph",
		promptSnippet: "Check spec graph integrity (duplicate IDs, dangling links, parent cycles)",
		description: "Validate the workspace spec graph for duplicate IDs, dangling links, and parent cycles.",
		parameters: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
		async execute(_callId, _args, _signal, _onUpdate, ctx) {
			const cwd = getCwd(ctx);
			const graph = getSpecIndex(cwd).getGraph();
			const result = validateSpecs(graph);
			const text = result.ok
				? `Spec graph valid (${result.nodeCount} specs, 0 issues).`
				: `Spec graph has ${result.issues.length} issue(s):\n${result.issues.map((i) => `- [${i.kind}] ${i.message}`).join("\n")}`;
			return okResult(text, result);
		},
	});

	pi.registerTool({
		name: "spec_create",
		label: "Create Spec",
		promptSnippet: "Create a new spec file with canonical frontmatter (prepares .pa/.gitignore for task-specs)",
		description:
			"Create a new spec markdown file with canonical frontmatter. Rejects ignored directories, existing files, and duplicate IDs. Prepares .pa/.gitignore when creating task-specs; preserves existing rules.",
		parameters: {
			type: "object",
			properties: {
				path: {
					type: "string",
					description: "Workspace-relative .md path (e.g. packages/foo/SPEC.md or .pa/context/TASK-x.md).",
				},
				id: { type: "string", description: "Unique spec id." },
				type: {
					type: "string",
					description:
						"Spec type (e.g. goal-and-requirements, architecture-design, module-design, submodule-design, task-spec).",
				},
				title: { type: "string", description: "Human-readable title." },
				status: { type: "string", description: "Initial status (default: draft)." },
				parent: { type: "string", description: "Optional parent spec id." },
				"depends-on": { type: "array", items: { type: "string" } },
				references: { type: "array", items: { type: "string" } },
				implements: { type: "array", items: { type: "string" } },
				covers: { type: "array", items: { type: "string" } },
				tags: { type: "array", items: { type: "string" } },
				body: { type: "string", description: "Optional initial markdown body." },
			},
			required: ["path", "id", "type"],
			additionalProperties: false,
		},
		async execute(_callId, args, _signal, _onUpdate, ctx) {
			const cwd = getCwd(ctx);
			const rawPath = asString(args.path);
			const id = asString(args.id);
			const type = asString(args.type);
			if (!rawPath || !id || !type) {
				throw new Error("`path`, `id`, and `type` are required non-empty strings");
			}
			const { absPath, relPath } = resolveSpecPath(cwd, rawPath);
			if (existsSync(absPath)) {
				throw new Error(`Spec file already exists: ${relPath}`);
			}
			const index = getSpecIndex(cwd);
			const graph = index.getGraph();
			if (graph.byId.has(id)) {
				throw new Error(`Duplicate spec id "${id}" (already owned by ${graph.byId.get(id)!.path})`);
			}

			let gitExcluded = false;
			if (relPath === PA_CONTEXT_REL_DIR || relPath.startsWith(`${PA_CONTEXT_REL_DIR}/`)) {
				const trackingContext = isPaContextGitTracked(cwd);
				gitExcluded = ensurePaContextGitExcluded(cwd, { excludeContext: !trackingContext });
			}

			const frontmatter = serializeSpecFrontmatter({
				id,
				type,
				status: asString(args.status) ?? "draft",
				title: asString(args.title),
				parent: asString(args.parent),
				"depends-on": asStringArray(args["depends-on"]),
				references: asStringArray(args.references),
				implements: asStringArray(args.implements),
				covers: asStringArray(args.covers),
				tags: asStringArray(args.tags),
			});
			const body =
				typeof args.body === "string" && args.body.length > 0 ? `\n\n${args.body.replace(/^\r?\n+/, "")}` : "\n";
			const content = `${frontmatter}${body.endsWith("\n") ? body : `${body}\n`}`;

			mkdirSync(dirname(absPath), { recursive: true });
			writeFileSync(absPath, content, "utf8");
			index.getGraph();

			return okResult(`Created spec [${id}] at ${relPath}`, {
				id,
				type,
				path: relPath,
				gitExcluded,
			});
		},
	});

	pi.registerTool({
		name: "spec_update",
		label: "Update Spec Frontmatter",
		promptSnippet: "Losslessly update a spec's YAML frontmatter in place (never edits prose)",
		description:
			"Update a spec file's YAML frontmatter in place while preserving field order, comments, line endings, and leaving every byte of the body untouched. Never edits prose.",
		parameters: {
			type: "object",
			properties: {
				id: { type: "string", description: "Target spec id." },
				path: { type: "string", description: "Target spec path (if id omitted)." },
				newId: { type: "string", description: "Optional renamed id." },
				type: { type: "string" },
				status: { type: ["string", "null"] },
				title: { type: ["string", "null"] },
				parent: { type: ["string", "null"] },
				"depends-on": { type: ["array", "null"], items: { type: "string" } },
				references: { type: ["array", "null"], items: { type: "string" } },
				implements: { type: ["array", "null"], items: { type: "string" } },
				covers: { type: ["array", "null"], items: { type: "string" } },
				tags: { type: ["array", "null"], items: { type: "string" } },
			},
			additionalProperties: false,
		},
		async execute(_callId, args, _signal, _onUpdate, ctx) {
			const cwd = getCwd(ctx);
			const { node, absPath } = resolveTargetNode(cwd, args);
			const patch: FrontmatterPatch = {};
			if (args.newId !== undefined) patch.id = args.newId as string | null;
			for (const key of [
				"type",
				"status",
				"title",
				"parent",
				"depends-on",
				"references",
				"implements",
				"covers",
				"tags",
			] as const) {
				if (args[key] !== undefined) {
					patch[key] = args[key] as string | string[] | null;
				}
			}

			const currentText = readFileSync(absPath, "utf8");
			const updatedText = updateFrontmatterText(currentText, patch);
			writeFileSync(absPath, updatedText, "utf8");
			getSpecIndex(cwd).getGraph();

			return okResult(`Updated frontmatter for [${node.id}] at ${node.path}`, {
				id: asString(args.newId) ?? node.id,
				path: node.path,
			});
		},
	});

	pi.registerTool({
		name: "spec_delete",
		label: "Delete Spec",
		promptSnippet: "Delete a spec file by id or path",
		description: "Delete an existing spec markdown file from the workspace by `id` or `path`.",
		parameters: {
			type: "object",
			properties: {
				id: { type: "string", description: "Target spec id." },
				path: { type: "string", description: "Target spec path (if id omitted)." },
			},
			additionalProperties: false,
		},
		async execute(_callId, args, _signal, _onUpdate, ctx) {
			const cwd = getCwd(ctx);
			const { node, absPath } = resolveTargetNode(cwd, args);
			unlinkSync(absPath);
			getSpecIndex(cwd).getGraph();
			return okResult(`Deleted spec [${node.id}] at ${node.path}`, {
				id: node.id,
				path: node.path,
			});
		},
	});
}
