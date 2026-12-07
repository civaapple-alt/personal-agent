import { create } from "zustand";
import {
	type CustomizationLocation,
	customizationLocationFromRoute,
	type HashRoute,
	type NavTab,
	parseHashRoute,
	type SettingsSection,
} from "../hashRouter.ts";

export type StateUpdater<T> = T | ((prev: T) => T);

export function resolveUpdater<T>(prev: T, next: StateUpdater<T>): T {
	return typeof next === "function" ? (next as (current: T) => T)(prev) : next;
}

export interface PendingArchiveConfirm {
	matterId: string;
	title: string;
	archived: boolean;
}

export interface RequestedAgentTab {
	projectId: string;
	instanceName: string;
	nonce: number;
}

export interface WorkbenchStoreState {
	activeTab: NavTab;
	settingsSection: SettingsSection;
	customizationLocation: CustomizationLocation;
	settingsReturnRoute: HashRoute | null;
	spaceRoute: { pageId?: string };
	activeProjectId: string | null;
	activeUnifiedChatId: string | null;
	requestedAgentTab: RequestedAgentTab | null;
	/** Increments when the sidebar asks the workspaces page to open its create dialog. */
	workspaceCreateNonce: number;
	searchQuery: string;
	mobileNavOpen: boolean;
	sidebarCollapsed: boolean;
	rightPaneOpen: boolean;
	rightPaneWidth: number;
	errorBanner: string | null;
	noticeBanner: string | null;
	pendingArchiveConfirm: PendingArchiveConfirm | null;
	archivingMatter: boolean;

	initFromRoute: (route: HashRoute) => void;
	setActiveTab: (next: StateUpdater<NavTab>) => void;
	setSettingsSection: (next: StateUpdater<SettingsSection>) => void;
	setCustomizationLocation: (location: CustomizationLocation) => void;
	setSettingsReturnRoute: (route: HashRoute | null) => void;
	setSpaceRoute: (next: StateUpdater<{ pageId?: string }>) => void;
	setUnifiedContainer: (projectId: string | null, unifiedChatId: string | null) => void;
	requestAgentTab: (projectId: string, instanceName: string) => void;
	clearRequestedAgentTab: () => void;
	requestWorkspaceCreate: () => void;
	setSearchQuery: (next: StateUpdater<string>) => void;
	setMobileNavOpen: (next: StateUpdater<boolean>) => void;
	setSidebarCollapsed: (next: StateUpdater<boolean>) => void;
	setRightPaneOpen: (next: StateUpdater<boolean>) => void;
	setRightPaneWidth: (width: number) => void;
	setErrorBanner: (next: StateUpdater<string | null>) => void;
	setNoticeBanner: (next: StateUpdater<string | null>) => void;
	dismissError: () => void;
	dismissNotice: () => void;
	openArchiveConfirm: (confirm: PendingArchiveConfirm) => void;
	closeArchiveConfirm: () => void;
	setArchivingMatter: (next: StateUpdater<boolean>) => void;
	resetUiState: () => void;
}

/** Build a workbench return route from the current store snapshot. */
export function workbenchReturnRouteFromState(state: {
	activeTab: NavTab;
	activeProjectId: string | null;
	activeUnifiedChatId: string | null;
}): HashRoute {
	if (state.activeTab === "customizations") return { tab: "customizations" };
	if (state.activeProjectId) return { tab: "projects", projectId: state.activeProjectId };
	if (state.activeUnifiedChatId) return { tab: "projects", unifiedChatId: state.activeUnifiedChatId };
	return { tab: "projects" };
}

const SIDEBAR_COLLAPSED_KEY = "pa.sidebarCollapsed";
const RIGHT_PANE_OPEN_KEY = "pa.rightPaneOpen";
const RIGHT_PANE_WIDTH_KEY = "pa.rightPaneWidth";
export const RIGHT_PANE_MIN_WIDTH = 280;
export const RIGHT_PANE_MAX_WIDTH = 760;
export const RIGHT_PANE_DEFAULT_WIDTH = 380;

export function clampRightPaneWidth(width: number): number {
	if (!Number.isFinite(width)) return RIGHT_PANE_DEFAULT_WIDTH;
	return Math.max(RIGHT_PANE_MIN_WIDTH, Math.min(RIGHT_PANE_MAX_WIDTH, Math.round(width)));
}

function readStoredSidebarCollapsed(): boolean {
	try {
		return globalThis.localStorage?.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
	} catch {
		return false;
	}
}

function readStoredRightPaneOpen(): boolean {
	try {
		const raw = globalThis.localStorage?.getItem(RIGHT_PANE_OPEN_KEY);
		if (raw === null || raw === undefined) return true;
		return raw !== "0";
	} catch {
		return true;
	}
}

function readStoredRightPaneWidth(): number {
	try {
		const raw = globalThis.localStorage?.getItem(RIGHT_PANE_WIDTH_KEY);
		if (!raw) return RIGHT_PANE_DEFAULT_WIDTH;
		return clampRightPaneWidth(Number(raw));
	} catch {
		return RIGHT_PANE_DEFAULT_WIDTH;
	}
}

function readInitialRoute(): HashRoute {
	const hash = (globalThis as { location?: { hash?: string } }).location?.hash;
	return typeof hash === "string" ? parseHashRoute(hash) : { tab: "chats" };
}

const initialRoute = readInitialRoute();

export const useWorkbenchStore = create<WorkbenchStoreState>((set) => ({
	activeTab: initialRoute.tab,
	settingsSection: initialRoute.settingsSection ?? "base",
	customizationLocation: customizationLocationFromRoute(initialRoute),
	settingsReturnRoute: null,
	spaceRoute: { pageId: initialRoute.spacePageId },
	activeProjectId: initialRoute.projectId ?? null,
	activeUnifiedChatId: initialRoute.unifiedChatId ?? null,
	requestedAgentTab: null,
	workspaceCreateNonce: 0,
	searchQuery: "",
	mobileNavOpen: false,
	sidebarCollapsed: readStoredSidebarCollapsed(),
	rightPaneOpen: readStoredRightPaneOpen(),
	rightPaneWidth: readStoredRightPaneWidth(),
	errorBanner: null,
	noticeBanner: null,
	pendingArchiveConfirm: null,
	archivingMatter: false,

	initFromRoute: (route) =>
		set({
			activeTab: route.tab,
			settingsSection: route.settingsSection ?? "base",
			customizationLocation: customizationLocationFromRoute(route),
			spaceRoute: { pageId: route.spacePageId },
			activeProjectId: route.projectId ?? null,
			activeUnifiedChatId: route.unifiedChatId ?? null,
		}),
	setActiveTab: (next) => set((state) => ({ activeTab: resolveUpdater(state.activeTab, next) })),
	setSettingsSection: (next) => set((state) => ({ settingsSection: resolveUpdater(state.settingsSection, next) })),
	setCustomizationLocation: (location) => set({ customizationLocation: location }),
	setSettingsReturnRoute: (route) => set({ settingsReturnRoute: route }),
	setSpaceRoute: (next) => set((state) => ({ spaceRoute: resolveUpdater(state.spaceRoute, next) })),
	setUnifiedContainer: (projectId, unifiedChatId) =>
		set({ activeProjectId: projectId, activeUnifiedChatId: unifiedChatId }),
	requestAgentTab: (projectId, instanceName) =>
		set((state) => ({
			requestedAgentTab: {
				projectId,
				instanceName,
				nonce: (state.requestedAgentTab?.nonce ?? 0) + 1,
			},
		})),
	clearRequestedAgentTab: () => set({ requestedAgentTab: null }),
	requestWorkspaceCreate: () => set((state) => ({ workspaceCreateNonce: state.workspaceCreateNonce + 1 })),
	setSearchQuery: (next) => set((state) => ({ searchQuery: resolveUpdater(state.searchQuery, next) })),
	setMobileNavOpen: (next) => set((state) => ({ mobileNavOpen: resolveUpdater(state.mobileNavOpen, next) })),
	setSidebarCollapsed: (next) =>
		set((state) => {
			const collapsed = resolveUpdater(state.sidebarCollapsed, next);
			try {
				globalThis.localStorage?.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
			} catch {
				// Ignore storage errors in restricted environments.
			}
			return { sidebarCollapsed: collapsed };
		}),
	setRightPaneOpen: (next) =>
		set((state) => {
			const open = resolveUpdater(state.rightPaneOpen, next);
			try {
				globalThis.localStorage?.setItem(RIGHT_PANE_OPEN_KEY, open ? "1" : "0");
			} catch {
				// Ignore storage errors in restricted environments.
			}
			return { rightPaneOpen: open };
		}),
	setRightPaneWidth: (width) =>
		set(() => {
			const clamped = clampRightPaneWidth(width);
			try {
				globalThis.localStorage?.setItem(RIGHT_PANE_WIDTH_KEY, String(clamped));
			} catch {
				// Ignore storage errors in restricted environments.
			}
			return { rightPaneWidth: clamped };
		}),
	setErrorBanner: (next) => set((state) => ({ errorBanner: resolveUpdater(state.errorBanner, next) })),
	setNoticeBanner: (next) => set((state) => ({ noticeBanner: resolveUpdater(state.noticeBanner, next) })),
	dismissError: () => set({ errorBanner: null }),
	dismissNotice: () => set({ noticeBanner: null }),
	openArchiveConfirm: (confirm) => set({ pendingArchiveConfirm: confirm }),
	closeArchiveConfirm: () => set({ pendingArchiveConfirm: null }),
	setArchivingMatter: (next) => set((state) => ({ archivingMatter: resolveUpdater(state.archivingMatter, next) })),
	resetUiState: () =>
		set({
			searchQuery: "",
			mobileNavOpen: false,
			errorBanner: null,
			noticeBanner: null,
			pendingArchiveConfirm: null,
			archivingMatter: false,
		}),
}));
