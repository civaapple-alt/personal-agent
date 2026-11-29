import { useCallback, useEffect, useMemo, useState } from "react";
import type { MatterDetailPayload } from "../api.ts";

export type MatterSideTab =
	| { kind: "board" }
	| { kind: "space" }
	| { kind: "launcher" }
	| { kind: "document"; id: string };
export function sideTabKey(tab: MatterSideTab): string {
	return tab.kind === "document" ? `document:${tab.id}` : tab.kind;
}
interface SideState {
	tabs: MatterSideTab[];
	active: string | null;
	visible: boolean;
	autoDiff: boolean;
	openNonce: number;
	titles: Record<string, string>;
}
const emptyState = (): SideState => ({
	tabs: [],
	active: null,
	visible: false,
	autoDiff: false,
	openNonce: 0,
	titles: {},
});

/** Owns the right-hand tabs for the current matter, including Board and the launcher. */
export function useMatterSideDocs({
	selectedMatterId,
	matterDetail,
	onOpened,
}: {
	selectedMatterId: string | null;
	matterDetail: MatterDetailPayload | null;
	onOpened?: () => void;
}) {
	const [state, setState] = useState<SideState>(emptyState);
	useEffect(() => {
		void selectedMatterId;
		setState(emptyState());
	}, [selectedMatterId]);
	const openTab = useCallback(
		(tab: MatterSideTab, options?: { showDiff?: boolean; title?: string }) => {
			const key = sideTabKey(tab);
			setState((prev) => ({
				...prev,
				tabs: prev.tabs.some((item) => sideTabKey(item) === key) ? prev.tabs : [...prev.tabs, tab],
				active: key,
				visible: true,
				autoDiff: Boolean(options?.showDiff),
				openNonce: prev.openNonce + 1,
				titles:
					tab.kind === "document" && options?.title ? { ...prev.titles, [tab.id]: options.title } : prev.titles,
			}));
			onOpened?.();
		},
		[onOpened],
	);
	const openDoc = useCallback(
		(id: string, options?: { showDiff?: boolean; title?: string }) => openTab({ kind: "document", id }, options),
		[openTab],
	);
	const openBoard = useCallback(() => openTab({ kind: "board" }), [openTab]);
	const openSpace = useCallback(() => openTab({ kind: "space" }), [openTab]);
	const openLauncher = useCallback(() => openTab({ kind: "launcher" }), [openTab]);
	const selectTab = useCallback(
		(key: string) => setState((prev) => ({ ...prev, active: key, visible: true, autoDiff: false })),
		[],
	);
	const closeTab = useCallback(
		(key: string) =>
			setState((prev) => {
				const tabs = prev.tabs.filter((tab) => sideTabKey(tab) !== key);
				const active =
					prev.active === key ? (tabs.length ? sideTabKey(tabs[tabs.length - 1]!) : null) : prev.active;
				return { ...prev, tabs, active, visible: tabs.length > 0 && prev.visible, autoDiff: false };
			}),
		[],
	);
	const closePane = useCallback(() => setState((prev) => ({ ...prev, visible: false })), []);
	const togglePane = useCallback(() => {
		setState((prev) => {
			if (prev.visible) return { ...prev, visible: false };
			if (prev.tabs.length) return { ...prev, visible: true };
			return { ...prev, tabs: [{ kind: "launcher" }], active: "launcher", visible: true };
		});
		onOpened?.();
	}, [onOpened]);
	const docTitlesById = useMemo(() => {
		const map = new Map(Object.entries(state.titles));
		for (const doc of matterDetail?.spaceDocuments ?? []) map.set(doc.id, doc.title);
		for (const msg of matterDetail?.userMessages ?? []) {
			if (Array.isArray(msg.metadata?.spaceDocuments)) {
				for (const item of msg.metadata.spaceDocuments as Array<{ id?: string; title?: string }>) {
					if (item.id && item.title) map.set(item.id, item.title);
				}
			}
		}
		return map;
	}, [matterDetail, state.titles]);
	return {
		...state,
		docTitlesById,
		openDoc,
		openBoard,
		openSpace,
		openLauncher,
		selectTab,
		closeTab,
		closePane,
		togglePane,
	};
}
