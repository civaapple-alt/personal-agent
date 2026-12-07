import { useCallback, useEffect, useRef } from "react";
import {
	customizationLocationFromRoute,
	formatHashRoute,
	type HashRoute,
	isSettingsShellTab,
	isWorkbenchTab,
	parseHashRoute,
} from "../hashRouter.ts";
import { useWorkbenchStore, workbenchReturnRouteFromState } from "../stores/index.ts";
import { transitionView } from "../viewTransitions.ts";

interface UseHashRouteNavParams {
	initialRoute: HashRoute;
}

/** Synchronizes browser hash URLs with Zustand navigation store. */
export function useHashRouteNav({ initialRoute }: UseHashRouteNavParams) {
	const lastTab = useRef(initialRoute.tab);
	const applyRoute = useCallback((next: HashRoute) => {
		const tabChanged = lastTab.current !== next.tab;
		const prevTab = lastTab.current;
		lastTab.current = next.tab;
		const update = () => {
			const workbench = useWorkbenchStore.getState();
			if (isWorkbenchTab(prevTab) && isSettingsShellTab(next.tab) && !workbench.settingsReturnRoute) {
				workbench.setSettingsReturnRoute(workbenchReturnRouteFromState(workbench));
			}
			if (isWorkbenchTab(next.tab)) {
				workbench.setSettingsReturnRoute(null);
			}
			workbench.setActiveTab(next.tab);
			if (next.tab === "deliverables") {
				workbench.setSpaceRoute({ pageId: next.spacePageId });
			} else if (next.tab === "projects") {
				workbench.setUnifiedContainer(next.projectId ?? null, next.unifiedChatId ?? null);
			} else if (next.tab === "settings") {
				workbench.setSettingsSection(next.settingsSection ?? "base");
			}
			workbench.setCustomizationLocation(customizationLocationFromRoute(next));
		};
		if (tabChanged) {
			transitionView("page", update);
		} else if (next.tab === "deliverables") {
			transitionView("deliverable", update);
		} else {
			update();
		}
	}, []);

	const navigateRoute = useCallback(
		(next: HashRoute, options?: { replace?: boolean }) => {
			const targetHash = formatHashRoute(next);
			if (options?.replace) {
				window.history.replaceState(null, "", targetHash);
			} else if (window.location.hash !== targetHash) {
				window.history.pushState(null, "", targetHash);
			}
			applyRoute(next);
		},
		[applyRoute],
	);

	useEffect(() => {
		const normalized = formatHashRoute(initialRoute);
		if (window.location.hash !== normalized) window.history.replaceState(null, "", normalized);
	}, [initialRoute]);

	useEffect(() => {
		const handleHistory = () => applyRoute(parseHashRoute(window.location.hash));
		window.addEventListener("hashchange", handleHistory);
		window.addEventListener("popstate", handleHistory);
		return () => {
			window.removeEventListener("hashchange", handleHistory);
			window.removeEventListener("popstate", handleHistory);
		};
	}, [applyRoute]);

	return navigateRoute;
}
