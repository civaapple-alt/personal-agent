/**
 * Ranked section search (BM25F over spec title/id, heading trail, and body + RRF fusion).
 * Supports English words (with camelCase splitting & light stemming) and CJK bigrams/chars.
 * Zero external dependencies.
 */

import type { SpecGraph } from "./graph.ts";
import { matchesFilters, type SpecMetadataFilter } from "./query.ts";
import { extractSections, type SpecSection } from "./sections.ts";

export interface SearchSpecsOptions extends SpecMetadataFilter {
	/** Single query string or multiple alternative phrasings fused by reciprocal rank. */
	query: string | readonly string[];
	limit?: number;
}

export interface SpecSectionHit {
	specId: string;
	path: string;
	title: string;
	type: string;
	status: string;
	headingTrail: string[];
	heading: string;
	startLine: number;
	endLine: number;
	occurrence: number;
	score: number;
	snippet: string;
}

const STOPWORDS = new Set([
	"a",
	"an",
	"and",
	"are",
	"as",
	"at",
	"be",
	"by",
	"for",
	"from",
	"in",
	"into",
	"is",
	"it",
	"of",
	"on",
	"or",
	"that",
	"the",
	"this",
	"to",
	"was",
	"were",
	"will",
	"with",
]);

function lightStem(word: string): string {
	if (word.length <= 3 || !/^[a-z]+$/.test(word)) return word;
	if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
	if (word.endsWith("ing") && word.length > 5) return word.slice(0, -3);
	if (word.endsWith("ed") && word.length > 4) return word.slice(0, -2);
	if (word.endsWith("es") && word.length > 4) return word.slice(0, -2);
	if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) return word.slice(0, -1);
	return word;
}

function foldAscii(text: string): string {
	return text
		.normalize("NFKD")
		.replace(/\p{M}+/gu, "")
		.toLowerCase();
}

/** Tokenize English words (with camelCase/snake/kebab parts + light stem) and CJK characters/bigrams. */
export function tokenizeText(text: string): string[] {
	const tokens: string[] = [];

	// 1. Latin/numeric words and camelCase/kebab/snake identifiers
	for (const match of text.matchAll(/[A-Za-z0-9_]+/g)) {
		const raw = match[0];
		const whole = foldAscii(raw).replace(/_/g, "");
		if (whole.length >= 2 && !STOPWORDS.has(whole)) {
			tokens.push(lightStem(whole));
		}
		// Split camelCase / snake_case parts
		const parts = raw
			.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
			.replace(/_/g, " ")
			.split(/\s+/);
		if (parts.length > 1) {
			for (const part of parts) {
				const folded = foldAscii(part);
				if (folded.length >= 2 && !STOPWORDS.has(folded)) {
					tokens.push(lightStem(folded));
				}
			}
		}
	}

	// 2. CJK runs: emit bigrams plus individual chars for 1-char queries
	for (const match of text.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)) {
		const run = match[0];
		if (run.length === 1) {
			tokens.push(run);
			continue;
		}
		for (let i = 0; i < run.length; i += 1) {
			tokens.push(run[i]!);
			if (i + 1 < run.length) {
				tokens.push(run.slice(i, i + 2));
			}
		}
	}

	return tokens;
}

function countTerms(tokens: readonly string[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const token of tokens) {
		counts.set(token, (counts.get(token) ?? 0) + 1);
	}
	return counts;
}

function buildSnippet(section: SpecSection, queryTerms: ReadonlySet<string>, phrase: string): string {
	const lines = section.text
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);
	let bestLine = lines[0] ?? section.heading;
	let bestScore = -1;
	const lowerPhrase = phrase.trim().toLowerCase();

	for (const line of lines) {
		const tokens = tokenizeText(line);
		let distinct = 0;
		const seen = new Set<string>();
		for (const t of tokens) {
			if (queryTerms.has(t) && !seen.has(t)) {
				seen.add(t);
				distinct += 1;
			}
		}
		const hasPhrase = lowerPhrase.length >= 3 && line.toLowerCase().includes(lowerPhrase) ? 2 : 0;
		const score = distinct * 3 + hasPhrase;
		if (score > bestScore) {
			bestScore = score;
			bestLine = line;
		}
	}

	const cleaned = bestLine
		.replace(/^#+\s*/, "")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/\*\*([^*]+)\*\*/g, "$1");
	return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

interface IndexedSectionDoc {
	section: SpecSection;
	titleCounts: Map<string, number>;
	headingCounts: Map<string, number>;
	bodyCounts: Map<string, number>;
	allTerms: Set<string>;
	weightedLen: number;
	lowerText: string;
}

function rankSingleQuery(
	docs: readonly IndexedSectionDoc[],
	df: ReadonlyMap<string, number>,
	avgLen: number,
	rawQuery: string,
): Array<{ idx: number; score: number; snippet: string }> {
	const queryTokens = [...new Set(tokenizeText(rawQuery))];
	if (queryTokens.length === 0) return [];

	const N = docs.length;
	const k1 = 1.2;
	const b = 0.75;
	const idfMap = new Map<string, number>();
	let totalIdf = 0;

	for (const term of queryTokens) {
		const n = df.get(term) ?? 0;
		const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
		idfMap.set(term, idf);
		totalIdf += idf;
	}

	const lowerPhrase = rawQuery.trim().toLowerCase();
	const querySet = new Set(queryTokens);
	const scored: Array<{ idx: number; score: number; snippet: string }> = [];

	for (let i = 0; i < docs.length; i += 1) {
		const doc = docs[i]!;
		let bm25 = 0;
		let matchedIdf = 0;

		for (const term of queryTokens) {
			const tf =
				(doc.titleCounts.get(term) ?? 0) * 3 +
				(doc.headingCounts.get(term) ?? 0) * 2 +
				(doc.bodyCounts.get(term) ?? 0);
			if (tf <= 0) continue;
			const idf = idfMap.get(term) ?? 0;
			matchedIdf += idf;
			bm25 += (idf * (tf * (k1 + 1))) / (tf + k1 * (1 - b + (b * doc.weightedLen) / Math.max(1, avgLen)));
		}

		if (bm25 <= 0) continue;

		// Favor sections matching more of the query's information content.
		const coverage = totalIdf > 0 ? matchedIdf / totalIdf : 1;
		let score = bm25 * (0.25 + 0.75 * coverage * coverage);
		if (lowerPhrase.length >= 3 && doc.lowerText.includes(lowerPhrase)) {
			score *= 1.8;
		}

		scored.push({
			idx: i,
			score,
			snippet: buildSnippet(doc.section, querySet, rawQuery),
		});
	}

	scored.sort((a, bItem) => {
		if (bItem.score !== a.score) return bItem.score - a.score;
		const secA = docs[a.idx]!.section;
		const secB = docs[bItem.idx]!.section;
		// Durable specs tie-break ahead of task-specs, then path, then line.
		const taskA = secA.specType === "task-spec" ? 1 : 0;
		const taskB = secB.specType === "task-spec" ? 1 : 0;
		if (taskA !== taskB) return taskA - taskB;
		if (secA.specPath !== secB.specPath) return secA.specPath < secB.specPath ? -1 : 1;
		return secA.startLine - secB.startLine;
	});

	return scored;
}

/** Ranked section search over a spec graph using BM25F and optional multi-phrasing RRF fusion. */
export function searchSpecs(graph: SpecGraph, options: SearchSpecsOptions): SpecSectionHit[] {
	const rawQueries = (Array.isArray(options.query) ? options.query : [options.query])
		.map((q) => q.trim())
		.filter(Boolean);
	if (rawQueries.length === 0) return [];

	const limit = Math.max(1, Math.min(50, Math.trunc(options.limit ?? 10)));
	const docs: IndexedSectionDoc[] = [];
	const df = new Map<string, number>();
	let totalLen = 0;

	for (const node of graph.nodes) {
		if (!matchesFilters(node, options)) continue;
		const sections = extractSections(node);
		const titleTokens = tokenizeText(`${node.title} ${node.id} ${node.tags.join(" ")} ${node.covers.join(" ")}`);
		const titleCounts = countTerms(titleTokens);

		for (const section of sections) {
			const headingTokens = tokenizeText(`${section.headingTrail.join(" ")} ${section.heading}`);
			const bodyTokens = tokenizeText(section.text);
			const headingCounts = countTerms(headingTokens);
			const bodyCounts = countTerms(bodyTokens);
			const allTerms = new Set<string>([...titleCounts.keys(), ...headingCounts.keys(), ...bodyCounts.keys()]);
			for (const term of allTerms) {
				df.set(term, (df.get(term) ?? 0) + 1);
			}
			const weightedLen = titleTokens.length * 3 + headingTokens.length * 2 + bodyTokens.length;
			totalLen += weightedLen;
			docs.push({
				section,
				titleCounts,
				headingCounts,
				bodyCounts,
				allTerms,
				weightedLen,
				lowerText: `${node.title}\n${section.headingTrail.join(" ")}\n${section.text}`.toLowerCase(),
			});
		}
	}

	if (docs.length === 0) return [];
	const avgLen = totalLen / docs.length;

	if (rawQueries.length === 1) {
		const ranked = rankSingleQuery(docs, df, avgLen, rawQueries[0]!);
		return ranked.slice(0, limit).map((item) => {
			const sec = docs[item.idx]!.section;
			return {
				specId: sec.specId,
				path: sec.specPath,
				title: sec.specTitle,
				type: sec.specType,
				status: sec.specStatus,
				headingTrail: sec.headingTrail,
				heading: sec.heading,
				startLine: sec.startLine,
				endLine: sec.endLine,
				occurrence: sec.occurrence,
				score: Number(item.score.toFixed(4)),
				snippet: item.snippet,
			};
		});
	}

	// Reciprocal Rank Fusion (k = 60) across multiple phrasings.
	const k = 60;
	const fused = new Map<number, { rrf: number; bestRank: number; snippet: string }>();
	for (const q of rawQueries) {
		const ranked = rankSingleQuery(docs, df, avgLen, q);
		for (let rank = 0; rank < ranked.length; rank += 1) {
			const item = ranked[rank]!;
			const contrib = 1 / (k + rank + 1);
			const prev = fused.get(item.idx);
			if (!prev) {
				fused.set(item.idx, { rrf: contrib, bestRank: rank, snippet: item.snippet });
			} else {
				prev.rrf += contrib;
				if (rank < prev.bestRank) {
					prev.bestRank = rank;
					prev.snippet = item.snippet;
				}
			}
		}
	}

	return [...fused.entries()]
		.sort((a, bItem) => {
			if (bItem[1].rrf !== a[1].rrf) return bItem[1].rrf - a[1].rrf;
			const secA = docs[a[0]]!.section;
			const secB = docs[bItem[0]]!.section;
			const taskA = secA.specType === "task-spec" ? 1 : 0;
			const taskB = secB.specType === "task-spec" ? 1 : 0;
			if (taskA !== taskB) return taskA - taskB;
			if (secA.specPath !== secB.specPath) return secA.specPath < secB.specPath ? -1 : 1;
			return secA.startLine - secB.startLine;
		})
		.slice(0, limit)
		.map(([idx, entry]) => {
			const sec = docs[idx]!.section;
			return {
				specId: sec.specId,
				path: sec.specPath,
				title: sec.specTitle,
				type: sec.specType,
				status: sec.specStatus,
				headingTrail: sec.headingTrail,
				heading: sec.heading,
				startLine: sec.startLine,
				endLine: sec.endLine,
				occurrence: sec.occurrence,
				score: Number(entry.rrf.toFixed(6)),
				snippet: entry.snippet,
			};
		});
}
