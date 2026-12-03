import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchPiCommands, type PiNativeCommandDto } from "../api/unified.ts";

export interface SlashTriggerState {
	start: number;
	end: number;
	query: string;
}

/** Detects a `/` native Pi command token at the start of text or after whitespace/newline. */
export function findSlashCommandTrigger(text: string, caret: number): SlashTriggerState | null {
	const before = text.slice(0, caret);
	const slashIdx = before.lastIndexOf("/");
	if (slashIdx < 0) return null;
	if (slashIdx > 0 && !/[\s\n]/.test(before[slashIdx - 1]!)) return null;
	const query = before.slice(slashIdx + 1);
	if (/\s|\n/.test(query) || query.length > 80) return null;
	return { start: slashIdx, end: caret, query };
}

/** Shared hook for Pi native `/` command autocomplete backed by `GET /api/pi/commands`. */
export function usePiSlashCommands(workspaceId?: string | null) {
	const [commands, setCommands] = useState<PiNativeCommandDto[]>([]);
	const [loading, setLoading] = useState(false);
	const [slashState, setSlashState] = useState<SlashTriggerState | null>(null);
	const [slashIdx, setSlashIdx] = useState(0);

	useEffect(() => {
		setCommands([]);
	}, [workspaceId]);

	useEffect(() => {
		if (!slashState || commands.length > 0) return;
		let active = true;
		setLoading(true);
		void fetchPiCommands(false, workspaceId)
			.then(({ commands: list }) => {
				if (!active) return;
				setCommands(list);
				setLoading(false);
			})
			.catch(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [slashState, commands.length, workspaceId]);

	const filteredCommands = useMemo(() => {
		if (!slashState) return [];
		const q = slashState.query.trim().toLowerCase();
		// Empty `/` must list the full menu (scrollable); a hard cap hid later skills like team-queue.
		if (!q) return commands;
		return commands.filter(
			(cmd) =>
				cmd.name.toLowerCase().includes(q) ||
				cmd.description.toLowerCase().includes(q) ||
				cmd.source.toLowerCase().includes(q),
		);
	}, [commands, slashState]);

	const syncSlashFromCursor = useCallback((text: string, caret: number) => {
		setSlashState(findSlashCommandTrigger(text, caret));
		setSlashIdx(0);
	}, []);

	const closeSlash = useCallback(() => {
		setSlashState(null);
	}, []);

	return {
		slashState,
		slashIdx,
		setSlashIdx,
		filteredCommands,
		loading,
		syncSlashFromCursor,
		closeSlash,
	};
}
