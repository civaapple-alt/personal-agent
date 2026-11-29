import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { groups, rules } from "./verification-catalog.mjs";

function git(args) {
	return execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
		.split("\0")
		.filter(Boolean);
}

function changedFiles(base) {
	const commit = execFileSync("git", ["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`], {
		encoding: "utf8",
	}).trim();
	const diff = (args) => git(["diff", "--name-only", "--no-renames", "-z", ...args, "--"]);
	return [
		...new Set([
			...diff([commit]),
			...diff(["--cached"]),
			...diff([]),
			...git(["ls-files", "--others", "--exclude-standard", "-z"]),
		]),
	].sort();
}

export function recommend(files) {
	const selected = new Set();
	const tests = new Set();
	const e2e = new Set();
	const unknown = [];
	const reasons = [];
	let docs = false;
	let full = false;
	let caution = false;
	let startup = false;
	let code = false;
	for (const file of files) {
		if (file.endsWith("/README.md")) {
			docs = true;
			reasons.push(`${file}: 模块文档`);
			continue;
		}
		if (file.startsWith("test/") && file.endsWith(".test.ts")) {
			const selectable = existsSync(file) && /^[a-zA-Z0-9_./-]+$/.test(file);
			if (selectable) tests.add(file);
			else {
				full = true;
				caution = true;
			}
			reasons.push(`${file}: 测试文件${selectable ? "（直接运行）" : "无法直接选择，核查覆盖并运行全量"}`);
			code = true;
			continue;
		}
		const rule = rules.find((item) => item.exact?.includes(file) || (item.prefix && file.startsWith(item.prefix)));
		if (!rule) {
			unknown.push(file);
			full = true;
			code = true;
			continue;
		}
		reasons.push(`${file}: ${rule.label}`);
		docs ||= Boolean(rule.docs);
		code ||= !rule.docs;
		full ||= Boolean(rule.full);
		caution ||= Boolean(rule.caution);
		startup ||= Boolean(rule.startup);
		for (const group of rule.groups ?? []) selected.add(group);
	}
	for (const group of selected) {
		for (const name of groups[group].tests) tests.add(`test/${name}.test.ts`);
		for (const name of groups[group].e2e ?? []) e2e.add(name);
	}
	return {
		selected: [...selected].sort(),
		tests: [...tests].sort(),
		e2e: [...e2e].sort(),
		reasons,
		unknown,
		docs,
		full,
		caution,
		startup,
		code,
	};
}

function main(args) {
	if (args.includes("--help")) {
		console.log(
			"用法: npm run verify:recommend -- [--base <git-ref>]\n默认汇总 HEAD 相对工作区、暂存区和未跟踪文件；不运行测试。",
		);
		return;
	}
	if (args.length && (args.length !== 2 || args[0] !== "--base" || !args[1]))
		throw new Error("用法: --base <git-ref>");
	const files = changedFiles(args[1] ?? "HEAD");
	if (!files.length) {
		console.log("没有检测到改动；指定 --base 可比较其他提交。");
		return;
	}
	const result = recommend(files);
	console.log("改动与匹配：");
	for (const reason of result.reasons) console.log(`  ${reason}`);
	for (const file of result.unknown) console.log(`  ${file}: 未识别，建议全量验证`);
	console.log("\n建议（检查调用方和跨模块影响后确认）：");
	if (result.docs) console.log("  npm run check:docs");
	if (result.code) console.log("  npm run check");
	if (result.full) console.log("  npm run build && npm test  # 共享边界或未知范围");
	else if (result.tests.length) {
		console.log("  npm run build:web  # 若测试依赖网页资源，先构建");
		console.log(`  npm test -- ${result.tests.map((file) => `--file ${file}`).join(" ")}`);
	}
	if (result.startup) console.log("  npm run build && npm run check:startup");
	if (result.e2e.length)
		console.log(`  npm run e2e -- ${result.e2e.map((file) => `e2e/${file}`).join(" ")}  # 涉及相应交互时运行`);
	if (result.caution)
		console.log("  注意：路径映射不追踪依赖；核查跨模块调用、数据迁移和真实 Pi 需求，必要时运行全量验证。");
	console.log("  提交、CI 和发布门禁见 docs/guides/development.md；推荐结果不是门禁或覆盖保证。");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	try {
		main(process.argv.slice(2));
	} catch (error) {
		console.error(`验证推荐失败: ${error.message}`);
		process.exitCode = 1;
	}
}
