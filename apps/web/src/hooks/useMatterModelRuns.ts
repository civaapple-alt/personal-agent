/** Fetches the bounded actual-model evidence used by participant and Board member cards (P-0919 S1). */

import type { MatterModelRunsPayload } from "@pa/contracts/model-runs";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMatterModelRuns } from "../api.ts";
import { shouldRefreshModelRunsForEvent } from "../utils/modelRuns.ts";
import { subscribeBoardSseEvents } from "./useMatterEventSync.ts";

export interface MatterModelRunsState {
	runs: MatterModelRunsPayload["runs"];
	next: MatterModelRunsPayload["next"];
	truncated: boolean;
	loading: boolean;
	error: string | null;
	refresh: () => void;
}

/**
 * Loads the matter's bounded `runtime_ready` evidence and keeps it current while the pane stays open:
 * a worker startup appends a `capability_ready` event during the run, so the same turn can show
 * 「本轮实际」 before it settles. Fetches are coalesced, so several workers becoming ready at once (or a
 * turn-start refresh arriving mid-flight) cause at most one extra request instead of a burst.
 */
export function useMatterModelRuns(matterId: string | null, options: { enabled: boolean }): MatterModelRunsState {
	const [runs, setRuns] = useState<MatterModelRunsPayload["runs"]>([]);
	const [next, setNext] = useState<MatterModelRunsPayload["next"]>([]);
	const [truncated, setTruncated] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const matterIdRef = useRef<string | null>(matterId);
	matterIdRef.current = matterId;
	const inFlightRef = useRef(false);
	const queuedRef = useRef(false);

	const load = useCallback(async () => {
		const targetId = matterIdRef.current;
		if (!targetId) return;
		inFlightRef.current = true;
		setLoading(true);
		setError(null);
		try {
			const payload = await fetchMatterModelRuns(targetId);
			if (matterIdRef.current !== targetId) return;
			setRuns(payload.runs);
			setNext(payload.next ?? []);
			setTruncated(payload.truncated);
		} catch (err: unknown) {
			if (matterIdRef.current !== targetId) return;
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			inFlightRef.current = false;
			setLoading(false);
			if (queuedRef.current) {
				queuedRef.current = false;
				void load();
			}
		}
	}, []);

	const refresh = useCallback(() => {
		if (!matterIdRef.current) return;
		if (inFlightRef.current) {
			queuedRef.current = true;
			return;
		}
		void load();
	}, [load]);

	useEffect(() => {
		queuedRef.current = false;
		if (!options.enabled || !matterId) {
			setRuns([]);
			setNext([]);
			setTruncated(false);
			setError(null);
			setLoading(false);
			return;
		}
		void load();
	}, [matterId, options.enabled, load]);

	// Same-run trigger: the worker writes `runtime_ready` after applying its model, i.e. before the turn
	// settles, so the card can say 「本轮实际」 without waiting for the run to end.
	useEffect(() => {
		if (!options.enabled || !matterId) return;
		return subscribeBoardSseEvents({
			onMatterEventAppended: (event) => {
				if (!shouldRefreshModelRunsForEvent(event, matterIdRef.current)) return;
				refresh();
			},
			// A Board member's model override only affects its next execution, so the next-configuration row
			// must follow it without touching the recorded history.
			onBoardMemberUpdated: (event) => {
				if (event.matterId !== matterIdRef.current) return;
				refresh();
			},
		});
	}, [matterId, options.enabled, refresh]);

	return { runs, next, truncated, loading, error, refresh };
}
