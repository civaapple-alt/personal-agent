/**
 * Markdown section extraction by ATX headings with exact file line numbers and heading trails.
 * Zero external dependencies.
 */

import type { SpecNode } from "./graph.ts";

export interface SpecSection {
	specId: string;
	specPath: string;
	specTitle: string;
	specType: string;
	specStatus: string;
	/** Heading trail from top-level section down to this heading (empty for preamble). */
	headingTrail: string[];
	/** Leaf heading text (or spec title for preamble). */
	heading: string;
	/** 1-based start line in the original file (including frontmatter). */
	startLine: number;
	/** 1-based end line in the original file (inclusive). */
	endLine: number;
	/** Occurrence index (0-based) among sections sharing the same heading trail in this file. */
	occurrence: number;
	/** Section body text (including heading line if present). */
	text: string;
}

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;
const ATX_HEADING_RE = /^[ \t]{0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*$/;

function cleanHeading(raw: string): string {
	return raw
		.replace(/\s+#+\s*$/, "")
		.replace(/`([^`]+)`/g, "$1")
		.trim();
}

/** Extract heading-delimited sections from a spec node with 1-based file line numbers. */
export function extractSections(node: SpecNode): SpecSection[] {
	const bodyLines = node.body.split(/\r?\n/);
	const sections: SpecSection[] = [];
	const trailStack: Array<{ level: number; text: string }> = [];
	const occurrenceCounts = new Map<string, number>();

	let fenceChar: "`" | "~" | null = null;
	let fenceLen = 0;

	let currentStartOffset = 0;
	let currentHeadingTrail: string[] = [];
	let currentHeading = node.title;
	let currentLines: string[] = [];
	let hasLeadingDocTitle = false;

	const flushSection = (endOffsetExclusive: number): void => {
		const text = currentLines.join("\n").trim();
		if (!text) return;
		const trailKey = currentHeadingTrail.join(" > ");
		const occurrence = occurrenceCounts.get(trailKey) ?? 0;
		occurrenceCounts.set(trailKey, occurrence + 1);
		sections.push({
			specId: node.id,
			specPath: node.path,
			specTitle: node.title,
			specType: node.type,
			specStatus: node.status,
			headingTrail: [...currentHeadingTrail],
			heading: currentHeading,
			startLine: node.bodyStartLine + currentStartOffset,
			endLine: node.bodyStartLine + Math.max(currentStartOffset, endOffsetExclusive - 1),
			occurrence,
			text,
		});
	};

	for (let i = 0; i < bodyLines.length; i += 1) {
		const line = bodyLines[i]!;

		if (fenceChar !== null) {
			currentLines.push(line);
			const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
			if (closeRe.test(line)) {
				fenceChar = null;
				fenceLen = 0;
			}
			continue;
		}

		const fenceMatch = FENCE_OPEN_RE.exec(line);
		if (fenceMatch) {
			const marker = fenceMatch[1]!;
			const info = fenceMatch[2] ?? "";
			// Per CommonMark: backtick fence info string cannot contain backticks.
			if (!(marker[0] === "`" && info.includes("`"))) {
				fenceChar = marker[0] as "`" | "~";
				fenceLen = marker.length;
				currentLines.push(line);
				continue;
			}
		}

		const headingMatch = ATX_HEADING_RE.exec(line);
		if (headingMatch) {
			const level = headingMatch[1]!.length;
			const text = cleanHeading(headingMatch[2] ?? "");

			// Treat a lone leading `# Title` as document title (not part of nested heading trail).
			if (level === 1 && sections.length === 0 && currentLines.every((l) => !l.trim()) && !hasLeadingDocTitle) {
				hasLeadingDocTitle = true;
				currentStartOffset = i;
				currentHeading = text || node.title;
				currentHeadingTrail = [];
				currentLines = [line];
				continue;
			}

			flushSection(i);

			while (trailStack.length > 0 && trailStack[trailStack.length - 1]!.level >= level) {
				trailStack.pop();
			}
			if (text) {
				trailStack.push({ level, text });
			}
			currentStartOffset = i;
			currentHeadingTrail = trailStack.map((item) => item.text);
			currentHeading = text || node.title;
			currentLines = [line];
			continue;
		}

		currentLines.push(line);
	}

	flushSection(bodyLines.length);
	return sections;
}
