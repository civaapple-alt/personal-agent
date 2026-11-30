import type { BoardMemberRecord } from "../../storage/repos/board-repo.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";

export type BoardPostSummaryRecordLike = ReturnType<PersonalAgentStore["listBoardPostSummaries"]>[number];

export function formatBoardRoster(members: BoardMemberRecord[]): string {
	if (members.length === 0) return "No dynamic board agents spawned yet.";
	return members
		.map((member) => {
			const scope = member.ownedScope.length > 0 ? ` scope=[${member.ownedScope.join(", ")}]` : "";
			return `- ${member.agentId} (${member.displayName}, role=${member.boardRole}, status=${member.status}${scope})`;
		})
		.join("\n");
}

export function formatUnreadPostSummaries(posts: BoardPostSummaryRecordLike[]): string {
	if (posts.length === 0) return "No unread board posts.";
	return posts
		.map((post) => {
			const mentions =
				post.mentions.length > 0 ? ` -> ${post.mentions.map((member) => `@${member}`).join(", ")}` : "";
			const refs =
				post.refPostNos.length > 0 ? ` (refs: ${post.refPostNos.map((ref) => `#${ref}`).join(", ")})` : "";
			const bodyHint = post.hasBody ? " [has full body: call read_board_post if needed]" : "";
			const verificationHint = post.verification
				? ` [verification=${post.verification.verdict} target=${post.verification.target}${post.verification.authorAgentId ? ` author=${post.verification.authorAgentId}` : ""}]`
				: "";
			return `- #${post.postNo} [${post.kind}] ${post.authorType}:${post.authorId}${mentions}${refs}: ${post.summary}${verificationHint}${bodyHint}`;
		})
		.join("\n");
}

export function abortableDelay(ms: number, signal: AbortSignal): Promise<"timeout" | "aborted"> {
	if (signal.aborted) return Promise.resolve("aborted");
	return new Promise((resolvePromise) => {
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolvePromise("timeout");
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			resolvePromise("aborted");
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

export function normalizeMonitorSilenceMs(explicitMs?: number): number {
	if (typeof explicitMs === "number" && Number.isFinite(explicitMs) && explicitMs > 0) {
		return explicitMs;
	}
	const rawEnv = process.env.PA_BOARD_MONITOR_SILENCE_MS;
	if (rawEnv) {
		const parsed = Number(rawEnv);
		if (Number.isFinite(parsed) && parsed > 0) return parsed;
	}
	return 30_000;
}

export function normalizeMaxReworkRounds(explicitRounds?: number): number {
	if (typeof explicitRounds === "number" && Number.isFinite(explicitRounds) && explicitRounds > 0) {
		return Math.trunc(explicitRounds);
	}
	const rawEnv = process.env.PA_BOARD_MAX_REWORK_ROUNDS;
	if (rawEnv) {
		const parsed = Number(rawEnv);
		if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed);
	}
	return 3;
}
