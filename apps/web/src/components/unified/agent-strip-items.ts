import type { UnifiedBoardMemberDto, UnifiedTaskRunDto } from "../../api/unified.ts";
import { classifyToolBoundary } from "./unified-links.ts";

export interface AgentStripItem {
	instanceName: string;
	/** Profile name for board members; latest task title for lightweight specialists. */
	detail: string;
	badge: string;
	badgeTone: "accent" | "info" | "neutral";
	title: string;
	running: boolean;
}

/** Project board members, plus repo-chat lightweight specialists derived from their runs (most recently active first); running agents first. */
export function agentStripItems(
	boardMembers: readonly UnifiedBoardMemberDto[],
	runs: readonly UnifiedTaskRunDto[],
	includeRunAgents: boolean,
): AgentStripItem[] {
	const items: AgentStripItem[] = boardMembers.map((member) => {
		const boundary = classifyToolBoundary(member.tools);
		return {
			instanceName: member.instanceName,
			detail: member.profileName,
			badge: boundary.label,
			badgeTone: boundary.writable ? "accent" : "info",
			title: `${member.profileName} · ${boundary.label} (${boundary.summary})`,
			running: runs.some((run) => run.instanceName === member.instanceName && isAgentRunActive(run)),
		};
	});
	if (!includeRunAgents) return runningFirst(items);
	const seen = new Set(items.map((item) => item.instanceName));
	for (const run of [...runs].reverse()) {
		if (run.instanceName === "main" || seen.has(run.instanceName)) continue;
		seen.add(run.instanceName);
		items.push({
			instanceName: run.instanceName,
			detail: truncate(run.title ?? "", 24),
			badge: "只读",
			badgeTone: "neutral",
			title: `@${run.instanceName} · ${run.title ?? ""} · 轻量只读`,
			running: runs.some((r) => r.instanceName === run.instanceName && isAgentRunActive(r)),
		});
	}
	return runningFirst(items);
}

function runningFirst(items: AgentStripItem[]): AgentStripItem[] {
	return [...items.filter((item) => item.running), ...items.filter((item) => !item.running)];
}

function truncate(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Queued or running. Matches the Agents strip and the agent tabs. */
export function isAgentRunActive(run: { status: string }): boolean {
	return run.status === "running" || run.status === "queued";
}

export function agentTabIsRunning(name: string, runs: readonly { instanceName: string; status: string }[]): boolean {
	return runs.some((run) => run.instanceName === name && isAgentRunActive(run));
}
