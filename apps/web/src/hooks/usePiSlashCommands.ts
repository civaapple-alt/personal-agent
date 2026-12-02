import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchPiCommands, type PiNativeCommandDto } from "../api/unified.ts";

let cachedCommands: PiNativeCommandDto[] | null = null;
let inflightCommands: Promise<PiNativeCommandDto[]> | null = null;

function loadPiCommandsOnce(): Promise<PiNativeCommandDto[]> {
	if (cachedCommands) return Promise.resolve(cachedCommands);
	if (!inflightCommands) {
		inflightCommands = fetchPiCommands()
			.then((res) => {
				cachedCommands = res.commands;
				return res.commands;
			})
			.catch(() => [])
			.finally(() => {
				inflightCommands = null;
			});
	}
	return inflightCommands;
}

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
export function usePiSlashCommands() {
	const [commands, setCommands] = useState<PiNativeCommandDto[]>(() => cachedCommands ?? []);
	const [loading, setLoading] = useState(false);
	const [slashState, setSlashState] = useState<SlashTriggerState | null>(null);
	const [slashIdx, setSlashIdx] = useState(0);

	useEffect(() => {
		if (!slashState || commands.length > 0) return;
		let active = true;
		setLoading(true);
		void loadPiCommandsOnce().then((list) => {
			if (!active) return;
			setCommands(list);
			setLoading(false);
		});
		return () => {
			active = false;
		};
	}, [slashState, commands.length]);

	const filteredCommands = useMemo(() => {
		if (!slashState) return [];
		const q = slashState.query.trim().toLowerCase();
		if (!q) return commands.slice(0, 12);
		return commands
			.filter(
				(cmd) =>
					cmd.name.toLowerCase().includes(q) ||
					cmd.description.toLowerCase().includes(q) ||
					cmd.source.toLowerCase().includes(q),
			)
			.slice(0, 12);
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
