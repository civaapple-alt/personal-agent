// Read-only, dependency-free validation of repository Markdown navigation, command references, Spec graph integrity, and living-doc anti-drift.
import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGraph, parseSpecDocument, validateSpecs } from "../pi-extensions/spec-graph/core/index.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const ignored = new Set(["node_modules", "dist", ".git", ".data", ".pi", "playwright-report", "test-results"]);

const HISTORICAL_PREFIXES = ["docs/releases/", "docs/proposed/", "docs/history/", "docs/validation/"];
const HISTORICAL_FILES = new Set(["CHANGELOG.md", "THIRD_PARTY_NOTICES.md"]);

const ANTI_DRIFT_TERMS = [
	// Physically removed 0.9.x code, table, extension, and script identifiers
	"TeamOrchestrator",
	"delegation-runner",
	"board-runner",
	"dispatch-runner",
	"team-tool-bridge",
	"matter_board_posts",
	"matter_messages",
	"team_members",
	"worker_sessions",
	"organization_ai_roles",
	"ChatStage",
	"MatterRightPane",
	"MatterBoardPane",
	"matterRuntimeStore",
	"pa-extensions/worker-runtime",
	"pi-extensions/role-skills",
	"pi-extensions/skill-catalog",
	"pi-extensions/team-extension",
	"architect-aux",
	"npm(0.9.x)",
	// Retired unified-runtime APIs and removed tables
	"propose_skill",
	"board_spawn",
	"space_document_feedback",
	"SkillTrustPolicy",
	// Retired 0.9.x product proper nouns (generic Chinese words like "事项"/"角色" are intentionally excluded)
	"Pi Default",
	"Role Architect",
	"角色架构师",
	"Lead/Board",
	"旁听席",
];

function toPosix(p) {
	return p.replaceAll("\\", "/");
}

function isHistoricalDoc(relPath) {
	if (HISTORICAL_FILES.has(relPath)) return true;
	return HISTORICAL_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

function isLivingDoc(relPath) {
	if (isHistoricalDoc(relPath)) return false;
	if (!relPath.includes("/")) return true;
	return (
		relPath === "docs/README.md" ||
		relPath.startsWith("docs/concepts/") ||
		relPath.startsWith("docs/guides/") ||
		relPath.startsWith("docs/tutorials/") ||
		relPath.startsWith("docs/reference/") ||
		relPath.endsWith("/SPEC.md") ||
		relPath.endsWith("/README.md")
	);
}

/** Parse YAML frontmatter for pi-spec-graph-compatible Spec nodes (`id` + `type`), delegating to `spec-graph/core`. */
export function parseSpecFrontmatter(source) {
	const parsed = parseSpecDocument(source);
	if (!parsed) return null;
	const fm = parsed.frontmatter;
	return {
		id: fm.id,
		type: fm.type,
		...(fm.status ? { status: fm.status } : {}),
		...(fm.title ? { title: fm.title } : {}),
		...(fm.parent ? { parent: fm.parent } : {}),
		...(fm["depends-on"].length > 0 ? { "depends-on": fm["depends-on"] } : {}),
		...(fm.references.length > 0 ? { references: fm.references } : {}),
		...(fm.implements.length > 0 ? { implements: fm.implements } : {}),
		...(fm.covers.length > 0 ? { covers: fm.covers } : {}),
		...(fm.tags.length > 0 ? { tags: fm.tags } : {}),
		...fm.extra,
	};
}

/** Validate Spec graph nodes via `pi-extensions/spec-graph/core` (unique IDs, no dangling links, no parent cycles). */
export function validateSpecGraph(nodes) {
	const files = nodes.map((node) => ({
		path: node.relPath ?? `${node.id}.md`,
		content: "",
		parsed: {
			frontmatter: {
				id: node.id,
				type: node.type,
				status: node.status,
				title: node.title,
				parent: node.parent,
				"depends-on": node["depends-on"] ?? [],
				references: node.references ?? [],
				implements: node.implements ?? [],
				covers: node.covers ?? [],
				tags: node.tags ?? [],
				extra: {},
			},
			body: "",
			bodyStartLine: 1,
			rawFrontmatter: "",
			eol: "\n",
		},
	}));
	const result = validateSpecs(buildGraph(files));
	if (!result.ok) {
		assert.fail(result.issues[0]?.message ?? "Spec graph validation failed");
	}
}

/** Check a living doc against retired 0.9.x identifiers and product proper nouns. */
export function findAntiDriftViolations(relPath, source) {
	if (!isLivingDoc(relPath)) return [];
	const violations = [];
	const lines = source.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		for (const term of ANTI_DRIFT_TERMS) {
			if (line.includes(term)) {
				violations.push(`${relPath}:${i + 1}: retired 0.9.x term "${term}" in living doc`);
			}
		}
	}
	return violations;
}

async function markdownFiles(directory) {
	const paths = [];
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		if (entry.name.startsWith(".") || ignored.has(entry.name)) continue;
		const path = join(directory, entry.name);
		if (entry.isDirectory()) paths.push(...(await markdownFiles(path)));
		else if (entry.isFile() && entry.name.endsWith(".md")) paths.push(path);
	}
	return paths;
}

function headings(source) {
	const seen = new Map();
	return [...source.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => {
		// This checker supports plain Markdown heading anchors used by the local guides.
		const base = match[1]
			.toLowerCase()
			.replace(/[^\p{L}\p{N}\p{M}_ -]/gu, "")
			.replace(/ /g, "-");
		const index = seen.get(base) ?? 0;
		seen.set(base, index + 1);
		return index ? `${base}-${index}` : base;
	});
}

async function main() {
	const { scripts } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
	let links = 0;
	let commands = 0;
	let livingDocs = 0;
	const files = await markdownFiles(root);
	const navigation = new Map(files.map((path) => [path, []]));
	const specNodes = [];
	const antiDriftViolations = [];

	for (const path of files) {
		const relPath = toPosix(relative(root, path));
		const source = await readFile(path, "utf8");
		assert.ok(!source.includes("file://"), `${path}: use repository-relative links`);

		const spec = parseSpecFrontmatter(source);
		if (spec) specNodes.push({ ...spec, relPath });

		if (isLivingDoc(relPath)) {
			livingDocs++;
			antiDriftViolations.push(...findAntiDriftViolations(relPath, source));
		}

		for (const match of source.matchAll(/\bnpm run ([\w:.-]+)/g)) {
			assert.ok(Object.hasOwn(scripts, match[1]), `${path}: missing npm script ${match[1]}`);
			commands++;
		}
		for (const match of source.matchAll(/\bnpm (test|start)\b/g)) {
			assert.ok(Object.hasOwn(scripts, match[1]), `${path}: missing npm script ${match[1]}`);
			commands++;
		}
		for (const match of source.matchAll(/\bnode (?:--test )?([^\n`]+)/g)) {
			for (const argument of match[1]
				.trim()
				.split(/\s+/)
				.filter((arg) => /\.(?:ts|mjs|js)$/.test(arg))) {
				// All commands run from the root. Dist paths are checked against the source without requiring a build.
				const entry = argument.startsWith("apps/cli/dist/")
					? argument.replace(/^apps\/cli\/dist\//, "apps/cli/src/").replace(/\.js$/, ".ts")
					: argument.startsWith("dist/")
						? argument.replace(/^dist\//, "packages/server/src/").replace(/\.js$/, ".ts")
						: argument;
				assert.ok((await stat(resolve(root, entry))).isFile(), `${path}: missing Node entry ${entry}`);
				commands++;
			}
		}
		const prose = source.replace(/```[\s\S]*?```/g, "");
		const historicalSource = isHistoricalDoc(relPath);
		if (historicalSource) continue;
		for (const match of prose.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
			const target = match[1];
			if (/^https?:\/\//.test(target)) continue;
			assert.ok(!/^[a-z][a-z\d+.-]*:/i.test(target), `${path}: unsupported link ${target}`);
			const [local, fragment] = target.split("#");
			const destination = local ? resolve(dirname(path), decodeURIComponent(local)) : path;
			const info = await stat(destination);
			if (navigation.has(destination)) navigation.get(path).push(destination);
			if (fragment && !historicalSource) {
				assert.ok(info.isFile(), `${path}: anchor needs a file: ${target}`);
				const text = (await readFile(destination, "utf8")).replace(/```[\s\S]*?```/g, "");
				assert.ok(headings(text).includes(decodeURIComponent(fragment)), `${path}: missing anchor ${target}`);
			}
			links++;
		}
	}

	validateSpecGraph(specNodes);
	assert.equal(
		antiDriftViolations.length,
		0,
		`Living-doc anti-drift violations (${antiDriftViolations.length}):\n${antiDriftViolations.join("\n")}`,
	);

	const reached = new Set();
	const pending = [join(root, "AGENTS.md"), join(root, "README.md"), join(root, "docs/README.md")].filter((path) =>
		navigation.has(path),
	);
	while (pending.length) {
		const path = pending.pop();
		if (reached.has(path)) continue;
		reached.add(path);
		pending.push(...navigation.get(path));
	}
	for (const path of files) {
		const relPath = toPosix(relative(root, path));
		if (!isLivingDoc(relPath)) continue;
		if (relPath.includes("/") && !relPath.startsWith("docs/")) continue;
		assert.ok(reached.has(path), `Navigation unreachable from root: ${path}`);
	}
	console.log(`PASS ${files.length} Markdown files, ${links} local links, ${commands} command references`);
	console.log(`PASS Spec graph validated (${specNodes.length} Spec nodes, 0 dangling links, 0 cycles)`);
	console.log(`PASS Living-doc anti-drift gate (${livingDocs} living docs scanned, 0 violations)`);
	console.log(`PASS all ${reached.size} guides reachable from root navigation`);
	console.log("File/command existence only; no commands, remote URLs, diagrams or model requests executed.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	await main();
}
