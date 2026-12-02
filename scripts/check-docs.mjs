// Read-only, dependency-free validation of repository Markdown navigation, command references, Spec graph integrity, and living-doc anti-drift.
import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

function parseListValue(raw) {
	const trimmed = raw.trim();
	if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
	const inner = trimmed.slice(1, -1).trim();
	if (!inner) return [];
	return inner
		.split(",")
		.map((item) => item.trim().replace(/^["']|["']$/g, ""))
		.filter(Boolean);
}

/** Parse YAML frontmatter for pi-spec-graph-compatible Spec nodes (`id` + `type`). */
export function parseSpecFrontmatter(source) {
	const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
	if (!match) return null;
	const fields = {};
	for (const line of match[1].split(/\r?\n/)) {
		const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
		if (!kv) continue;
		const [, key, value] = kv;
		if (key === "depends-on" || key === "references" || key === "implements" || key === "covers" || key === "tags") {
			fields[key] = parseListValue(value);
		} else {
			fields[key] = value.trim().replace(/^["']|["']$/g, "");
		}
	}
	if (!fields.id || !fields.type) return null;
	return fields;
}

/** Validate Spec graph nodes: unique IDs, no dangling links, and no parent cycles. */
export function validateSpecGraph(nodes) {
	const byId = new Map();
	for (const node of nodes) {
		assert.ok(
			!byId.has(node.id),
			`Duplicate Spec id "${node.id}": ${byId.get(node.id)?.relPath} and ${node.relPath}`,
		);
		byId.set(node.id, node);
	}
	for (const node of nodes) {
		if (node.parent) {
			assert.ok(byId.has(node.parent), `${node.relPath}: dangling Spec parent "${node.parent}"`);
		}
		for (const field of ["depends-on", "references", "implements"]) {
			for (const targetId of node[field] ?? []) {
				assert.ok(byId.has(targetId), `${node.relPath}: dangling Spec ${field} "${targetId}"`);
			}
		}
	}
	for (const node of nodes) {
		const visited = new Set([node.id]);
		let cursor = node.parent;
		while (cursor) {
			assert.ok(!visited.has(cursor), `${node.relPath}: Spec parent cycle detected at "${cursor}"`);
			visited.add(cursor);
			cursor = byId.get(cursor)?.parent;
		}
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
	const pending = [join(root, "AGENTS.md"), join(root, "README.md")].filter((path) => navigation.has(path));
	while (pending.length) {
		const path = pending.pop();
		if (reached.has(path)) continue;
		reached.add(path);
		pending.push(...navigation.get(path));
	}
	for (const path of files) assert.ok(reached.has(path), `Navigation unreachable from root: ${path}`);
	console.log(`PASS ${files.length} Markdown files, ${links} local links, ${commands} command references`);
	console.log(`PASS Spec graph validated (${specNodes.length} Spec nodes, 0 dangling links, 0 cycles)`);
	console.log(`PASS Living-doc anti-drift gate (${livingDocs} living docs scanned, 0 violations)`);
	console.log(`PASS all ${reached.size} guides reachable from root navigation`);
	console.log("File/command existence only; no commands, remote URLs, diagrams or model requests executed.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	await main();
}
