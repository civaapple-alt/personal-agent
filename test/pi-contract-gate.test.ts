import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	checkPiContract,
	checkPiContractContent,
	isZeroExemptionPath,
	LEGACY_PI_CONTRACT_ALLOWLIST,
} from "../scripts/check-pi-contract.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));

test("repository satisfies Pi contract static gate with 0 exemptions across the entire repo", () => {
	assert.equal(Object.keys(LEGACY_PI_CONTRACT_ALLOWLIST).length, 0, "legacy allowlist must be empty");
	for (const path of Object.keys(LEGACY_PI_CONTRACT_ALLOWLIST)) {
		assert.equal(isZeroExemptionPath(path), false, `legacy allowlist must not include unified path: ${path}`);
	}
	const result = checkPiContract(rootDir);
	assert.ok(result.filesChecked > 100);
	assert.deepEqual(result.violations, []);
});

test("Pi contract gate detects all 5 forbidden patterns", () => {
	const v1 = checkPiContractContent(
		"packages/server/src/orchestrator/unified/runner.ts",
		"const tools = pi.getAllTools(); pi.setActiveTools(tools.map((t) => t.name));",
	);
	assert.deepEqual(
		v1.map((item) => item.rule),
		["no-set-active-tools-get-all"],
	);

	const v2 = checkPiContractContent(
		"packages/server/src/orchestrator/unified/spawn.ts",
		'const args = ["--mode", "rpc", "--tools", "*"];',
	);
	assert.deepEqual(
		v2.map((item) => item.rule),
		["no-wildcard-tools-flag"],
	);

	const v3 = checkPiContractContent(
		"pi-extensions/unified-board/index.ts",
		'pi.on("before_agent_start", () => ({ systemPrompt: "Active tools: " + pi.getActiveTools().join(", ") }));',
	);
	assert.deepEqual(
		v3.map((item) => item.rule),
		["no-before-agent-start-active-tools"],
	);

	const v4 = checkPiContractContent(
		"pi-extensions/unified-board/index.ts",
		"const match = systemPrompt.match(/<available_skills>([\\s\\S]*?)<\\/available_skills>/u);",
	);
	assert.deepEqual(
		v4.map((item) => item.rule),
		["no-available-skills-regex"],
	);

	const v5 = checkPiContractContent(
		"packages/server/src/orchestrator/unified/prompt.ts",
		"export function escapeWebAccessSlashCommand(input: string) { return input; }",
	);
	assert.deepEqual(
		v5.map((item) => item.rule),
		["no-slash-command-rewrite"],
	);
});

test("unified/ paths ignore any allowlist entry and fail checkPiContract if allowlisted", () => {
	const forgedAllowlist = {
		...LEGACY_PI_CONTRACT_ALLOWLIST,
		"packages/server/src/orchestrator/unified/runner.ts": ["no-wildcard-tools-flag"],
	};

	const contentViolations = checkPiContractContent(
		"packages/server/src/orchestrator/unified/runner.ts",
		'args.push("--tools", "*");',
		forgedAllowlist,
	);
	assert.equal(contentViolations.length, 1);
	assert.equal(contentViolations[0]?.rule, "no-wildcard-tools-flag");

	const repoResult = checkPiContract(rootDir, forgedAllowlist);
	assert.ok(repoResult.violations.some((item) => item.rule === "zero-exemption-path"));
});

test("clean Pi-native patterns pass without false positives", () => {
	const cleanCode = `
		const args = ["--mode", "rpc", "--tools", "read,grep,find,ls"];
		function readLog(text: string) {
			if (!text.includes("<available_skills>")) return [];
			return text.split("\\n");
		}
	`;
	assert.deepEqual(checkPiContractContent("packages/server/src/orchestrator/unified/runner.ts", cleanCode), []);
});
