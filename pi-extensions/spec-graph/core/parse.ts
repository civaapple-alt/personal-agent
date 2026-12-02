/**
 * Frontmatter parsing, canonical serialization, and lossless in-place YAML updates.
 * Zero external dependencies — portable across vanilla Pi and host runtimes.
 */

export const SPEC_LIST_FIELDS = ["depends-on", "references", "implements", "covers", "tags"] as const;
export type SpecListField = (typeof SPEC_LIST_FIELDS)[number];

export const SPEC_CANONICAL_FIELD_ORDER = [
	"id",
	"type",
	"status",
	"title",
	"parent",
	"depends-on",
	"references",
	"implements",
	"covers",
	"tags",
] as const;

export const SPEC_TYPES = [
	"goal-and-requirements",
	"architecture-design",
	"module-design",
	"submodule-design",
	"task-spec",
	"decision",
	"reference",
] as const;

export const SPEC_STATUSES = ["draft", "active", "done", "deprecated"] as const;

export interface SpecFrontmatter {
	id: string;
	type: string;
	status?: string;
	title?: string;
	parent?: string;
	"depends-on": string[];
	references: string[];
	implements: string[];
	covers: string[];
	tags: string[];
	/** Any extra top-level scalar or list fields preserved for inspection. */
	extra: Record<string, string | string[]>;
}

export interface ParsedSpecDocument {
	frontmatter: SpecFrontmatter;
	body: string;
	/** 1-based line number where body starts (right after closing `---`). */
	bodyStartLine: number;
	/** Raw frontmatter YAML text (between `---` delimiters). */
	rawFrontmatter: string;
	/** Line ending used in frontmatter (`\n` or `\r\n`). */
	eol: "\n" | "\r\n";
}

export type FrontmatterPatchValue = string | string[] | null | undefined;
export type FrontmatterPatch = Record<string, FrontmatterPatchValue>;

const LIST_FIELD_SET: ReadonlySet<string> = new Set(SPEC_LIST_FIELDS);
const FRONTMATTER_RE = /^---(\r?\n)([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function unquoteYamlScalar(raw: string): string {
	const trimmed = raw.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed
			.slice(1, -1)
			.replace(/\\"/g, '"')
			.replace(/\\n/g, "\n")
			.replace(/\\r/g, "\r")
			.replace(/\\t/g, "\t")
			.replace(/\\\\/g, "\\");
	}
	if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
		return trimmed.slice(1, -1).replace(/''/g, "'");
	}
	// Strip trailing inline comment on unquoted scalars (only after whitespace).
	const commentIdx = trimmed.search(/\s+#/);
	return (commentIdx >= 0 ? trimmed.slice(0, commentIdx) : trimmed).trim();
}

function splitInlineYamlItems(inner: string): string[] {
	const items: string[] = [];
	let current = "";
	let quote: '"' | "'" | null = null;
	let escaped = false;
	for (let i = 0; i < inner.length; i += 1) {
		const ch = inner[i]!;
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (quote === '"' && ch === "\\") {
			current += ch;
			escaped = true;
			continue;
		}
		if (quote) {
			current += ch;
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === ",") {
			const parsed = unquoteYamlScalar(current);
			if (parsed) items.push(parsed);
			current = "";
			continue;
		}
		current += ch;
	}
	const tail = unquoteYamlScalar(current);
	if (tail) items.push(tail);
	return items;
}

function parseInlineList(raw: string): string[] | null {
	const trimmed = raw.trim();
	// Strip trailing comment after closing bracket.
	const closeIdx = trimmed.lastIndexOf("]");
	if (!trimmed.startsWith("[") || closeIdx < 1) return null;
	const trailing = trimmed.slice(closeIdx + 1).trim();
	if (trailing && !trailing.startsWith("#")) return null;
	const inner = trimmed.slice(1, closeIdx).trim();
	if (!inner) return [];
	return splitInlineYamlItems(inner);
}

function formatYamlScalar(value: string): string {
	const needsQuotes =
		value === "" ||
		/^\s|\s$/.test(value) ||
		/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) ||
		/:\s|#|\n|\r/.test(value) ||
		/^(?:true|false|null|~)$/i.test(value);
	if (!needsQuotes) return value;
	const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r");
	return `"${escaped}"`;
}

function formatInlineList(values: readonly string[]): string {
	if (values.length === 0) return "[]";
	return `[${values.map((v) => formatYamlScalar(v)).join(", ")}]`;
}

function formatFieldLine(key: string, value: string | readonly string[]): string {
	if (Array.isArray(value)) {
		return `${key}: ${formatInlineList(value)}`;
	}
	return `${key}: ${formatYamlScalar(value as string)}`;
}

/** Parse YAML frontmatter for a spec document. Returns `null` if file does not carry both `id` and `type`. */
export function parseSpecDocument(source: string): ParsedSpecDocument | null {
	const match = FRONTMATTER_RE.exec(source);
	if (!match) return null;
	const eol = match[1] === "\r\n" ? "\r\n" : "\n";
	const rawFrontmatter = match[2] ?? "";
	const rawLines = rawFrontmatter.split(/\r?\n/);

	const parsedFields = new Map<string, string | string[]>();
	let currentBlockListKey: string | null = null;
	let currentBlockListItems: string[] = [];

	const flushBlockList = (): void => {
		if (currentBlockListKey !== null) {
			parsedFields.set(currentBlockListKey, currentBlockListItems);
			currentBlockListKey = null;
			currentBlockListItems = [];
		}
	};

	for (const line of rawLines) {
		if (/^\s*$/.test(line) || /^\s*#/.test(line)) continue;
		if (currentBlockListKey !== null) {
			const itemMatch = /^\s+-\s+(.*)$/.exec(line);
			if (itemMatch) {
				const val = unquoteYamlScalar(itemMatch[1] ?? "");
				if (val) currentBlockListItems.push(val);
				continue;
			}
			// Non-list indented line ends block list capture (nested object ignored).
			if (/^\s+/.test(line)) continue;
			flushBlockList();
		}

		const kvMatch = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
		if (!kvMatch) continue;
		const key = kvMatch[1]!;
		const rawVal = kvMatch[2] ?? "";
		const trimmedVal = rawVal.trim();

		if (trimmedVal === "" || trimmedVal.startsWith("#")) {
			if (LIST_FIELD_SET.has(key)) {
				currentBlockListKey = key;
				currentBlockListItems = [];
			} else {
				parsedFields.set(key, "");
			}
			continue;
		}

		const inlineList = parseInlineList(trimmedVal);
		if (inlineList !== null) {
			parsedFields.set(key, inlineList);
		} else if (LIST_FIELD_SET.has(key)) {
			const scalar = unquoteYamlScalar(trimmedVal);
			parsedFields.set(key, scalar ? [scalar] : []);
		} else {
			parsedFields.set(key, unquoteYamlScalar(trimmedVal));
		}
	}
	flushBlockList();

	const idVal = parsedFields.get("id");
	const typeVal = parsedFields.get("type");
	const id = typeof idVal === "string" ? idVal.trim() : "";
	const type = typeof typeVal === "string" ? typeVal.trim() : "";
	if (!id || !type) return null;

	const asString = (key: string): string | undefined => {
		const v = parsedFields.get(key);
		if (typeof v !== "string") return undefined;
		const trimmed = v.trim();
		return trimmed.length > 0 ? trimmed : undefined;
	};

	const asList = (key: string): string[] => {
		const v = parsedFields.get(key);
		if (Array.isArray(v)) return v.map((item) => item.trim()).filter(Boolean);
		if (typeof v === "string" && v.trim()) return [v.trim()];
		return [];
	};

	const knownKeys = new Set<string>(SPEC_CANONICAL_FIELD_ORDER);
	const extra: Record<string, string | string[]> = {};
	for (const [key, value] of parsedFields.entries()) {
		if (!knownKeys.has(key)) {
			extra[key] = value;
		}
	}

	const frontmatter: SpecFrontmatter = {
		id,
		type,
		status: asString("status"),
		title: asString("title"),
		parent: asString("parent"),
		"depends-on": asList("depends-on"),
		references: asList("references"),
		implements: asList("implements"),
		covers: asList("covers"),
		tags: asList("tags"),
		extra,
	};

	const matchedText = match[0];
	const body = source.slice(matchedText.length);
	const frontmatterLineCount = matchedText.endsWith("\n")
		? matchedText.split(/\r?\n/).length - 1
		: matchedText.split(/\r?\n/).length;

	return {
		frontmatter,
		body,
		bodyStartLine: frontmatterLineCount + 1,
		rawFrontmatter,
		eol,
	};
}

/** Serialize canonical frontmatter for a newly created spec file. */
export function serializeSpecFrontmatter(
	fields: Partial<Record<string, string | readonly string[] | undefined>>,
	eol: "\n" | "\r\n" = "\n",
): string {
	const lines: string[] = ["---"];
	const emitted = new Set<string>();

	const emit = (key: string, raw: string | readonly string[] | undefined): void => {
		if (raw === undefined) return;
		if (typeof raw === "string") {
			const trimmed = raw.trim();
			if (!trimmed) return;
			lines.push(formatFieldLine(key, trimmed));
			emitted.add(key);
			return;
		}
		const cleaned = raw.map((item) => item.trim()).filter(Boolean);
		if (cleaned.length === 0 && key !== "depends-on") return;
		lines.push(formatFieldLine(key, cleaned));
		emitted.add(key);
	};

	for (const key of SPEC_CANONICAL_FIELD_ORDER) {
		emit(key, fields[key]);
	}
	for (const [key, value] of Object.entries(fields)) {
		if (!emitted.has(key)) emit(key, value);
	}

	lines.push("---");
	return lines.join(eol);
}

/**
 * Losslessly update frontmatter fields in place while preserving original field order,
 * comments, nested fields, line endings, and leaving every byte of the body untouched.
 * Throws if the file is not a valid spec or if the patch would remove `id` or `type`.
 */
export function updateFrontmatterText(source: string, patch: FrontmatterPatch): string {
	const match = FRONTMATTER_RE.exec(source);
	if (!match) {
		throw new Error("Document has no YAML frontmatter block");
	}
	const existing = parseSpecDocument(source);
	if (!existing) {
		throw new Error("Document is not a valid spec (requires non-empty id and type)");
	}

	const eol = existing.eol;
	const rawFrontmatter = match[2] ?? "";
	const lines = rawFrontmatter.split(/\r?\n/);

	// Normalize patch entries (ignore `undefined`).
	const pending = new Map<string, string | string[] | null>();
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) continue;
		if (key === "id" || key === "type") {
			if (value === null || typeof value !== "string" || !value.trim()) {
				throw new Error(`Cannot remove or clear required spec field "${key}"`);
			}
			pending.set(key, value.trim());
			continue;
		}
		if (value === null) {
			pending.set(key, null);
		} else if (Array.isArray(value)) {
			pending.set(key, value.map((item) => item.trim()).filter(Boolean));
		} else {
			const trimmed = value.trim();
			pending.set(key, trimmed ? trimmed : null);
		}
	}

	if (pending.size === 0) return source;

	const outLines: string[] = [];
	const handled = new Set<string>();

	let i = 0;
	while (i < lines.length) {
		const line = lines[i]!;
		const kvMatch = /^([a-zA-Z0-9_-]+):(.*)$/.exec(line);
		if (!kvMatch) {
			outLines.push(line);
			i += 1;
			continue;
		}

		const key = kvMatch[1]!;
		// Find extent of indented continuation lines (e.g. block list or nested mapping).
		let blockEnd = i + 1;
		while (blockEnd < lines.length && /^[ \t]+/.test(lines[blockEnd]!)) {
			blockEnd += 1;
		}

		if (!pending.has(key)) {
			for (let j = i; j < blockEnd; j += 1) {
				outLines.push(lines[j]!);
			}
			i = blockEnd;
			continue;
		}

		handled.add(key);
		const nextVal = pending.get(key);
		if (nextVal !== null && nextVal !== undefined) {
			outLines.push(formatFieldLine(key, nextVal));
		}
		i = blockEnd;
	}

	// Append newly introduced fields at the end of frontmatter.
	for (const [key, value] of pending.entries()) {
		if (handled.has(key)) continue;
		if (value === null) continue;
		outLines.push(formatFieldLine(key, value));
	}

	const matchedText = match[0];
	const suffix = matchedText.endsWith("\r\n") ? "\r\n" : matchedText.endsWith("\n") ? "\n" : "";
	const body = source.slice(matchedText.length);
	const rebuilt = `---${eol}${outLines.join(eol)}${eol}---${suffix}${body}`;

	// Guard invariant: never un-spec a file.
	if (!parseSpecDocument(rebuilt)) {
		throw new Error("Frontmatter update would produce an invalid spec");
	}
	return rebuilt;
}
