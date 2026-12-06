/**
 * Deterministic, local-only Pi session insights engine for Personal Agent.
 * Adapted in spirit from JetBrains ThinkRail's `@thinkrail/pi-session-insights` (Apache-2.0):
 * reads Pi `.jsonl` session transcripts on disk with zero LLM calls and zero network requests,
 * masks secrets/paths, and surfaces fixed-rule operational findings.
 */
import { basename, resolve } from "node:path";
import type {
	SessionInsightBoardSignals,
	SessionInsightFinding,
	SessionInsightsReport,
} from "@pa/contracts/session-insights";
import {
	analyzePiSessionFile,
	type ParsedSession,
	redactInsightText,
	type SessionInsightSource,
	truncateLine,
} from "./session-insights-parser.ts";

export {
	analyzePiSessionFile,
	discoverPiSessionFiles,
	redactInsightText,
	type SessionInsightSource,
} from "./session-insights-parser.ts";

export interface SessionInsightBoardSignalInput {
	matterId: string;
	matterTitle?: string;
	reworkPosts: Array<{
		postNo: number;
		authorId: string;
		mentions: string[];
		summary: string;
		target?: string;
		criteria?: string;
		authorAgentId?: string;
	}>;
	escalatePosts: Array<{
		postNo: number;
		authorId: string;
		mentions: string[];
		summary: string;
	}>;
	monitorAlerts: Array<{
		targetAgentId: string;
		nudgeCount: number;
		reason: string;
	}>;
}

function median(values: number[]): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/** Aggregate deterministic operational insights across one or more Pi session transcripts. */
export function buildSessionInsightsReport(
	sources: SessionInsightSource[],
	scope: {
		matterId?: string | null;
		memberId?: string | null;
		boardInputs?: SessionInsightBoardSignalInput[];
	} = {},
): SessionInsightsReport {
	const seenFiles = new Set<string>();
	const parsedSessions: ParsedSession[] = [];
	for (const source of sources) {
		const normalizedFile = resolve(source.sessionFile);
		if (seenFiles.has(normalizedFile)) continue;
		seenFiles.add(normalizedFile);
		const parsed = analyzePiSessionFile(source);
		if (parsed) parsedSessions.push(parsed);
	}

	parsedSessions.sort((a, b) => (b.summary.updatedAt ?? "").localeCompare(a.summary.updatedAt ?? ""));

	let totalTurns = 0;
	let totalToolCalls = 0;
	let totalToolErrors = 0;
	let totalInput = 0;
	let totalOutput = 0;
	let totalCacheRead = 0;
	let totalCacheWrite = 0;
	let totalCostUsd = 0;

	const toolTotals = new Map<string, { calls: number; errors: number }>();
	const modelTotals = new Map<string, { costUsd: number; calls: number }>();
	const commandAgg = new Map<
		string,
		{ total: number; failures: number; sessions: Set<string>; snippets: Set<string> }
	>();
	const skillListingCounts = new Map<string, number>();
	const skillLoadedAny = new Set<string>();
	const instructionSessions = new Map<string, { sample: string; sessions: Set<string> }>();
	const findings: SessionInsightFinding[] = [];

	for (const session of parsedSessions) {
		const s = session.summary;
		totalTurns += s.turns;
		totalToolCalls += s.toolCalls;
		totalToolErrors += s.toolErrors;
		totalInput += s.inputTokens;
		totalOutput += s.outputTokens;
		totalCacheRead += s.cacheReadTokens;
		totalCacheWrite += s.cacheWriteTokens;
		totalCostUsd += s.costUsd;

		for (const [tool, stat] of session.toolStats) {
			const acc = toolTotals.get(tool) ?? { calls: 0, errors: 0 };
			acc.calls += stat.calls;
			acc.errors += stat.errors;
			toolTotals.set(tool, acc);
		}
		for (const [model, stat] of session.modelStats) {
			const acc = modelTotals.get(model) ?? { costUsd: 0, calls: 0 };
			acc.costUsd += stat.costUsd;
			acc.calls += stat.calls;
			modelTotals.set(model, acc);
		}
		for (const run of session.commandRuns) {
			const acc = commandAgg.get(run.commandKey) ?? {
				total: 0,
				failures: 0,
				sessions: new Set<string>(),
				snippets: new Set<string>(),
			};
			acc.total += 1;
			if (run.isError) {
				acc.failures += 1;
				acc.sessions.add(s.sessionId);
				if (run.errorSnippet) acc.snippets.add(run.errorSnippet);
			}
			commandAgg.set(run.commandKey, acc);
		}
		for (const skill of session.listedSkills) {
			skillListingCounts.set(skill, (skillListingCounts.get(skill) ?? 0) + 1);
		}
		for (const skill of session.loadedSkills) {
			skillLoadedAny.add(skill);
		}
		for (const [filePath, count] of session.fileEdits) {
			if (count >= 5) {
				findings.push({
					id: `rework:${s.sessionId}:${filePath}`,
					kind: "file_rework",
					severity: "warn",
					title: `高频返工：${basename(filePath)} 在单会话内被修改 ${count} 次`,
					detail: `文件 ${filePath} 在会话 ${s.sessionId.slice(0, 8)} 中连续编辑/写入 ${count} 次，建议检查是否缺少前置验证或清晰规约。`,
					evidence: [filePath],
					count,
				});
			}
		}
		if (session.consecutiveRepeatMax) {
			const rep = session.consecutiveRepeatMax;
			findings.push({
				id: `repeat-call:${s.sessionId}:${rep.tool}`,
				kind: "repeated_tool_call",
				severity: "warn",
				title: `连续重复调用：${rep.tool} 连续相同参数执行 ${rep.count} 次`,
				detail: `会话 ${s.sessionId.slice(0, 8)} 出现连续 ${rep.count} 次相同参数调用，可能陷入重试循环。`,
				evidence: [rep.sample],
				count: rep.count,
			});
		}
		if (session.claimedTestsPassedWithoutRun) {
			findings.push({
				id: `unverified-claim:${s.sessionId}`,
				kind: "unverified_claim",
				severity: "warn",
				title: `未经测试执行即宣称测试通过（${s.sessionId.slice(0, 8)}）`,
				detail: "回复中包含“测试通过 / tests pass”表述，但该会话未观察到任何测试命令执行记录（启发式审计）。",
				evidence: [s.memberName ? `${s.memberName} (${s.sessionId.slice(0, 8)})` : s.sessionId.slice(0, 8)],
			});
		}

		const seenInSession = new Set<string>();
		for (const instruction of session.userInstructions) {
			const normKey = instruction
				.toLowerCase()
				.replace(/[^\p{L}\p{N}\s]/gu, " ")
				.replace(/\s+/g, " ")
				.trim()
				.slice(0, 80);
			if (normKey.length < 16 || seenInSession.has(normKey)) continue;
			seenInSession.add(normKey);
			const acc = instructionSessions.get(normKey) ?? {
				sample: truncateLine(redactInsightText(instruction), 100),
				sessions: new Set<string>(),
			};
			acc.sessions.add(s.sessionId);
			instructionSessions.set(normKey, acc);
		}
	}

	// 1. Failing commands
	for (const [cmd, stats] of commandAgg) {
		const failRate = stats.total > 0 ? stats.failures / stats.total : 0;
		if (stats.failures >= 2 && failRate >= 0.25) {
			const pct = Math.round(failRate * 100);
			findings.push({
				id: `failing-cmd:${cmd}`,
				kind: "failing_command",
				severity: "error",
				title: `命令“${cmd}”失败 ${stats.failures}/${stats.total} 次（${pct}%）`,
				detail: `跨 ${stats.sessions.size} 个会话重复失败，建议排查环境脚本或沉淀为固定检查 Skill。`,
				evidence: [...stats.snippets].slice(0, 2),
				count: stats.failures,
				suggestSkillCapture: true,
			});
		}
	}

	// 2. Unused listed skills ("僵尸 Skill")
	const minSessionsForUnused = parsedSessions.length >= 2 ? 2 : 1;
	const unusedSkills = [...skillListingCounts.entries()]
		.filter(([name, count]) => count >= minSessionsForUnused && !skillLoadedAny.has(name))
		.map(([name]) => name)
		.sort();
	if (unusedSkills.length > 0) {
		const estTokens = unusedSkills.length * 28;
		findings.push({
			id: `unused-skills:${unusedSkills.length}`,
			kind: "unused_skill",
			severity: "warn",
			title: `${unusedSkills.length} 个 Skill 已列出但从未被加载（每轮约消耗 ≈${estTokens} tokens）`,
			detail: `从未被按需读取的 Skill：${unusedSkills.slice(0, 10).join("、")}${unusedSkills.length > 10 ? " 等" : ""}。`,
			evidence: unusedSkills.slice(0, 10),
			count: unusedSkills.length,
		});
	}

	// 3. Cost outliers (> 3x median when >= 3 cost-bearing sessions exist)
	const costBearing = parsedSessions.filter((s) => s.summary.costUsd > 0);
	if (costBearing.length >= 3) {
		const med = median(costBearing.map((s) => s.summary.costUsd));
		if (med > 0) {
			const outliers = costBearing.filter((s) => s.summary.costUsd > Math.max(med * 3, 0.05));
			if (outliers.length > 0) {
				const maxSession = outliers.reduce((best, cur) =>
					cur.summary.costUsd > best.summary.costUsd ? cur : best,
				);
				findings.push({
					id: `cost-outlier:${maxSession.summary.sessionId}`,
					kind: "cost_outlier",
					severity: "warn",
					title: `${outliers.length} 个会话成本超过中位数（$${med.toFixed(2)}）的 3 倍`,
					detail: `最高单会话成本 $${maxSession.summary.costUsd.toFixed(2)}（${maxSession.summary.sessionId.slice(0, 8)}），约为中位数的 ${(maxSession.summary.costUsd / med).toFixed(1)}×。`,
					evidence: outliers
						.slice(0, 3)
						.map((o) => `${o.summary.sessionId.slice(0, 8)}: $${o.summary.costUsd.toFixed(2)}`),
					count: outliers.length,
				});
			}
		}
	}

	// 4. Repeated user instructions across sessions -> direct Skill capture signal
	for (const [key, acc] of instructionSessions) {
		if (acc.sessions.size >= 2) {
			findings.push({
				id: `repeated-instruction:${key.slice(0, 24)}`,
				kind: "repeated_instruction",
				severity: "info",
				title: `同类指令跨 ${acc.sessions.size} 个会话重复出现，建议沉淀为 Skill`,
				detail: `“${acc.sample}” — 可检查现有 Skill，提出创建或更新方案供用户确认。`,
				evidence: [acc.sample],
				count: acc.sessions.size,
				suggestSkillCapture: true,
			});
		}
	}

	// 5. Optional deterministic board collaboration friction signals (verify_rework, escalate, monitor_alert)
	let boardSignals: SessionInsightBoardSignals | undefined;
	if (scope.boardInputs) {
		let reworkCount = 0;
		let escalateCount = 0;
		let monitorAlertCount = 0;
		const frictionMatters = new Set<string>();
		const reworkEvidence: string[] = [];
		const escalateEvidence: string[] = [];
		const monitorEvidence: string[] = [];

		for (const item of scope.boardInputs) {
			const matterLabel = item.matterTitle?.trim() || item.matterId;
			const matterFriction = item.reworkPosts.length + item.escalatePosts.length + item.monitorAlerts.length;
			if (matterFriction > 0) frictionMatters.add(item.matterId);

			for (const post of item.reworkPosts) {
				reworkCount += 1;
				if (reworkEvidence.length < 4) {
					const target = post.target ? ` target=${post.target}` : "";
					reworkEvidence.push(
						`${matterLabel} #${post.postNo} (${post.authorId}${target}): ${truncateLine(redactInsightText(post.summary), 90)}`,
					);
				}
			}
			for (const post of item.escalatePosts) {
				escalateCount += 1;
				if (escalateEvidence.length < 4) {
					escalateEvidence.push(
						`${matterLabel} #${post.postNo} (${post.authorId}): ${truncateLine(redactInsightText(post.summary), 90)}`,
					);
				}
			}
			for (const alert of item.monitorAlerts) {
				monitorAlertCount += 1;
				if (monitorEvidence.length < 4) {
					monitorEvidence.push(
						`${matterLabel} @${alert.targetAgentId} (nudge #${alert.nudgeCount}, ${truncateLine(redactInsightText(alert.reason), 60)})`,
					);
				}
			}
		}

		boardSignals = {
			reworkCount,
			escalateCount,
			monitorAlertCount,
			mattersWithBoardFriction: frictionMatters.size,
		};

		if (reworkCount > 0) {
			findings.push({
				id: `board-rework:${frictionMatters.size}:${reworkCount}`,
				kind: "board_friction",
				severity: reworkCount >= 2 ? "error" : "warn",
				title: `公告板验收返工 ${reworkCount} 次（涉及 ${frictionMatters.size} 个事项）`,
				detail:
					"高频 verify_rework 表明执行规范或前置校验存在缺口；建议检查现有 Skill 并提出可复用的执行与验收流程。",
				evidence: reworkEvidence,
				count: reworkCount,
				suggestSkillCapture: true,
			});
		}
		if (escalateCount > 0) {
			findings.push({
				id: `board-escalate:${frictionMatters.size}:${escalateCount}`,
				kind: "board_friction",
				severity: escalateCount >= 2 ? "error" : "warn",
				title: `公告板协作升级 ${escalateCount} 次`,
				detail: "成员多次 escalate 至总控；建议复盘 Role–Skill 关联（propose_role）与 Coordinator 编排授权规则。",
				evidence: escalateEvidence,
				count: escalateCount,
				suggestSkillCapture: true,
			});
		}
		if (monitorAlertCount > 0) {
			findings.push({
				id: `board-monitor:${frictionMatters.size}:${monitorAlertCount}`,
				kind: "board_friction",
				severity: "warn",
				title: `公告板停滞告警 ${monitorAlertCount} 次`,
				detail: "@monitor 触发静默催促或升级；建议沉淀 Coordinator 切片粒度与 ownedScope 划分经验为编排类 Skill。",
				evidence: monitorEvidence,
				count: monitorAlertCount,
				suggestSkillCapture: true,
			});
		}
	}

	const severityOrder = { error: 0, warn: 1, info: 2 };
	findings.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || (b.count ?? 0) - (a.count ?? 0));

	return {
		generatedAt: new Date().toISOString(),
		scope: {
			matterId: scope.matterId ?? null,
			memberId: scope.memberId ?? null,
			sessionCount: parsedSessions.length,
		},
		usage: {
			sessions: parsedSessions.length,
			turns: totalTurns,
			toolCalls: totalToolCalls,
			toolErrors: totalToolErrors,
			inputTokens: totalInput,
			outputTokens: totalOutput,
			cacheReadTokens: totalCacheRead,
			cacheWriteTokens: totalCacheWrite,
			totalCostUsd: Number(totalCostUsd.toFixed(4)),
			byModel: [...modelTotals.entries()]
				.map(([model, stat]) => ({ model, costUsd: Number(stat.costUsd.toFixed(4)), calls: stat.calls }))
				.sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls),
			byTool: [...toolTotals.entries()]
				.map(([tool, stat]) => ({ tool, calls: stat.calls, errors: stat.errors }))
				.sort((a, b) => b.calls - a.calls),
		},
		findings: findings.slice(0, 30),
		recentSessions: parsedSessions.slice(0, 20).map((s) => s.summary),
		...(boardSignals ? { boardSignals } : {}),
		privacyNote: "仅在本机只读分析 Pi 会话文件，无模型调用、无网络请求；路径与凭据已做脱敏处理。",
	};
}

/** Render a concise Markdown summary suitable for CLI scripts and matter retrospectives. */
export function formatSessionInsightsMarkdown(report: SessionInsightsReport): string {
	const lines: string[] = [];
	lines.push("## 确定性会话洞察（Session Insights）");
	lines.push(
		`- 覆盖范围：${report.usage.sessions} 个 Pi 会话 · ${report.usage.turns} 轮 · ${report.usage.toolCalls} 次工具调用（失败 ${report.usage.toolErrors} 次）`,
	);
	lines.push(
		`- 用量统计：Input ${report.usage.inputTokens} / Output ${report.usage.outputTokens} / CacheRead ${report.usage.cacheReadTokens} · Pi 记录成本 $${report.usage.totalCostUsd.toFixed(4)}`,
	);
	if (
		report.boardSignals &&
		(report.boardSignals.reworkCount > 0 ||
			report.boardSignals.escalateCount > 0 ||
			report.boardSignals.monitorAlertCount > 0)
	) {
		lines.push(
			`- 公告板协同摩擦：返工 ${report.boardSignals.reworkCount} 次 · 升级 ${report.boardSignals.escalateCount} 次 · 停滞告警 ${report.boardSignals.monitorAlertCount} 次（涉及 ${report.boardSignals.mattersWithBoardFriction} 个事项）`,
		);
	}
	if (report.findings.length === 0) {
		lines.push("- 异常发现：未命中高风险规则（无反复失败命令、无僵尸 Skill、无高频返工或重复死循环）。");
	} else {
		lines.push("### 关键发现");
		for (const item of report.findings) {
			const icon = item.severity === "error" ? "✗" : item.severity === "warn" ? "!" : "·";
			const tag = item.suggestSkillCapture ? " [建议沉淀为 Skill]" : "";
			lines.push(`- ${icon} **${item.title}**${tag}：${item.detail}`);
		}
	}
	if (report.usage.byTool.length > 0) {
		const topTools = report.usage.byTool
			.slice(0, 8)
			.map((t) => `${t.tool} ${t.calls}${t.errors > 0 ? ` (错 ${t.errors})` : ""}`)
			.join(" · ");
		lines.push(`- 高频工具：${topTools}`);
	}
	lines.push(`- 隐私边界：${report.privacyNote}`);
	return lines.join("\n");
}
