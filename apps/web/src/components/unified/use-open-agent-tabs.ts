import { useCallback, useEffect, useRef, useState } from "react";
import type { UnifiedTaskRunDto } from "../../api/unified.ts";

/** Subagent runs not seen before, in order; their ids should be added to `seenRunIds`. */
export function unseenAgentRuns(
	runs: readonly UnifiedTaskRunDto[],
	seenRunIds: ReadonlySet<string>,
): UnifiedTaskRunDto[] {
	return runs.filter((run) => run.instanceName !== "main" && !seenRunIds.has(run.id));
}

export function addAgentTabs(open: readonly string[], names: readonly string[]): string[] {
	const next = [...open];
	for (const name of names) if (name !== "main" && !next.includes(name)) next.push(name);
	return next.length === open.length ? (open as string[]) : next;
}

/**
 * Subagent tabs open on demand: runs present at the first load are history and stay closed;
 * a run that starts later opens its tab once (closing it sticks until the next new run).
 */
export function useOpenAgentTabs(runs: readonly UnifiedTaskRunDto[]) {
	const [openTabs, setOpenTabs] = useState<string[]>([]);
	const seenRunIdsRef = useRef<Set<string> | null>(null);

	const resetAgentTabs = useCallback(() => {
		seenRunIdsRef.current = null;
		setOpenTabs([]);
	}, []);

	/** Call with the runs of each load; only the first load after a reset becomes the history baseline. */
	const markLoadedRuns = useCallback((loaded: readonly UnifiedTaskRunDto[]) => {
		if (!seenRunIdsRef.current) seenRunIdsRef.current = new Set(loaded.map((run) => run.id));
	}, []);

	useEffect(() => {
		const seen = seenRunIdsRef.current;
		if (!seen) return;
		const fresh = unseenAgentRuns(runs, seen);
		if (fresh.length === 0) return;
		for (const run of fresh) seen.add(run.id);
		setOpenTabs((prev) =>
			addAgentTabs(
				prev,
				fresh.map((run) => run.instanceName),
			),
		);
	}, [runs]);

	const openAgentTab = useCallback((name: string) => setOpenTabs((prev) => addAgentTabs(prev, [name])), []);
	const closeAgentTab = useCallback((name: string) => setOpenTabs((prev) => prev.filter((tab) => tab !== name)), []);

	return { openTabs, resetAgentTabs, markLoadedRuns, openAgentTab, closeAgentTab };
}
