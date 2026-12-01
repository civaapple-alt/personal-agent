#!/usr/bin/env node
// Pi contract static gate (P-1004-A §5.2): enforces lightweight, native-Pi discipline with 0 exemptions for unified/.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCAN_ROOTS = ["apps", "packages", "pa-extensions", "pi-extensions"];
const EXT_RE = /\.(?:ts|tsx|js|mjs)$/;

/** Paths where exemptions are strictly forbidden (unified runtime and new unified extensions). */
const ZERO_EXEMPTION_RE = /(?:^|\/)unified(?:-[^/]+)?(?:\/|$)/;

/**
 * Explicit temporary allowlist for 0.9.x legacy files scheduled for removal in P-1004 Stage 5.
 * Never add `unified/` or new extension paths here.
 */
export const LEGACY_PI_CONTRACT_ALLOWLIST = Object.freeze({
	"pa-extensions/worker-runtime/pi/index.ts": ["no-set-active-tools-get-all", "no-before-agent-start-active-tools"],
	"packages/server/src/orchestrator/execution/worker-runner.ts": [
		"no-wildcard-tools-flag",
		"no-slash-command-rewrite",
	],
	"packages/server/src/extensions/web-access/runtime.ts": ["no-slash-command-rewrite"],
	"pi-extensions/skill-catalog/index.ts": ["no-available-skills-regex"],
});

export function isZeroExemptionPath(fileRel) {
	const normalized = fileRel.replaceAll("\\", "/");
	return ZERO_EXEMPTION_RE.test(normalized);
}

const RULES = [
	{
		id: "no-set-active-tools-get-all",
		reason: "禁止组合调用 setActiveTools(...) 与 getAllTools(...) 覆盖启动 --tools 白名单",
		test(source) {
			return /\bsetActiveTools\s*\(/.test(source) && /\bgetAllTools\s*\(/.test(source);
		},
	},
	{
		id: "no-wildcard-tools-flag",
		reason: '禁止在启动参数中硬写 "--tools", "*" 全开工具',
		test(source) {
			return (
				/["']--tools["']\s*,\s*["']\*["']/.test(source) ||
				/["']--tools=\*["']/.test(source) ||
				/`--tools=\*`/.test(source)
			);
		},
	},
	{
		id: "no-before-agent-start-active-tools",
		reason: '禁止在 before_agent_start 中拼接动态 "Active tools:" 清单破坏 Prompt Cache',
		test(source) {
			return /\bbefore_agent_start\b/.test(source) && /["'`]Active tools:/.test(source);
		},
	},
	{
		id: "no-available-skills-regex",
		reason: "禁止正则解析 <available_skills> 绕过 disable-model-invocation: true",
		test(source) {
			return (
				/\/[^/\n]*<available_skills>[^/\n]*\//.test(source) ||
				/new\s+RegExp\s*\([^)]*<available_skills>/.test(source)
			);
		},
	},
	{
		id: "no-slash-command-rewrite",
		reason: "禁止拦截或改写用户输入开头的 / 原生斜杠命令",
		test(source) {
			if (/\bescapeWebAccessSlashCommand\b/.test(source)) return true;
			if (/\b(?:escape|rewrite|sanitize)[A-Za-z0-9_]*SlashCommand\b/.test(source)) return true;
			if (
				/\b(?:prompt|message|userInput|input)\b[\s\S]{0,160}\.replace\(\s*\/\^\\\//.test(source) &&
				/\bslash/i.test(source)
			) {
				return true;
			}
			return false;
		},
	},
];

function collectFiles(dir, results = []) {
	let entries;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return results;
	}
	for (const entry of entries) {
		if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			collectFiles(full, results);
		} else if (entry.isFile() && EXT_RE.test(entry.name)) {
			results.push(full);
		}
	}
	return results;
}

/**
 * Checks a single file's source text against all 5 Pi contract rules.
 * Paths under zero-exemption roots (`orchestrator/unified/`, `pi-extensions/unified-board/`) ignore any allowlist.
 */
export function checkPiContractContent(fileRel, source, allowlist = LEGACY_PI_CONTRACT_ALLOWLIST) {
	const normalized = fileRel.replaceAll("\\", "/");
	const zeroExemption = isZeroExemptionPath(normalized);
	const allowed = zeroExemption ? [] : (allowlist[normalized] ?? []);
	const violations = [];

	for (const rule of RULES) {
		if (!rule.test(source)) continue;
		if (allowed.includes(rule.id)) continue;
		violations.push({
			file: normalized,
			rule: rule.id,
			reason: rule.reason,
		});
	}

	return violations;
}

/** Scans the repository for Pi contract violations. */
export function checkPiContract(rootDir, allowlist = LEGACY_PI_CONTRACT_ALLOWLIST) {
	const resolvedRoot = resolve(rootDir);
	const violations = [];

	for (const allowlistedPath of Object.keys(allowlist)) {
		if (isZeroExemptionPath(allowlistedPath)) {
			violations.push({
				file: allowlistedPath,
				rule: "zero-exemption-path",
				reason: "unified/ 与新增统一扩展路径禁止出现在临时豁免白名单中",
			});
		}
	}

	const allFiles = [];
	for (const root of SCAN_ROOTS) {
		collectFiles(join(resolvedRoot, root), allFiles);
	}

	for (const file of allFiles.sort()) {
		const rel = relative(resolvedRoot, file).replaceAll("\\", "/");
		const content = readFileSync(file, "utf8");
		violations.push(...checkPiContractContent(rel, content, allowlist));
	}

	return {
		filesChecked: allFiles.length,
		allowlistedFiles: Object.keys(allowlist).length,
		violations,
	};
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
	const result = checkPiContract(process.cwd());
	if (result.violations.length > 0) {
		console.error(`FAIL check:pi-contract (${result.violations.length} violation(s)):`);
		for (const item of result.violations) {
			console.error(`  - ${item.file} [${item.rule}]: ${item.reason}`);
		}
		process.exitCode = 1;
	} else {
		console.log(
			`PASS pi-contract (${result.filesChecked} files checked, ${result.allowlistedFiles} legacy allowlisted, unified/ 0 exemptions)`,
		);
	}
}
