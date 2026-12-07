export type NavTab =
	| "deliverables"
	| "chats"
	| "projects"
	| "customizations"
	| "organizations"
	| "materials"
	| "settings"
	| "admin"
	| "account";
export type SettingsSection = "base" | "extensions" | "config" | "skills" | "insights" | "archived";

export interface HashRoute {
	tab: NavTab;
	spacePageId?: string;
	matterId?: string;
	projectId?: string;
	unifiedChatId?: string;
	isNewMatter?: boolean;
	newMatterLeadId?: string;
	settingsSection?: SettingsSection;
	/** Subpage inside Customizations. Absent means the installed catalog. */
	customizationView?: "market" | "manage" | "detail" | "package";
	customizationMarketId?: string;
	customizationItemId?: string;
	customizationPath?: string;
}

export interface CustomizationLocation {
	view: "catalog" | "market" | "manage" | "detail" | "package";
	marketId?: string;
	itemId?: string;
	path?: string;
}

export function customizationLocationFromRoute(route: HashRoute): CustomizationLocation {
	if (route.tab !== "customizations" || !route.customizationView) return { view: "catalog" };
	return {
		view: route.customizationView,
		marketId: route.customizationMarketId,
		itemId: route.customizationItemId,
		path: route.customizationPath,
	};
}

const VALID_SETTINGS_SECTIONS = new Set<SettingsSection>([
	"base",
	"extensions",
	"config",
	"skills",
	"insights",
	"archived",
]);

/** Tabs that replace the workbench sidebar with the settings shell nav. */
export function isSettingsShellTab(tab: NavTab): boolean {
	return (
		tab === "deliverables" || tab === "materials" || tab === "organizations" || tab === "settings" || tab === "admin"
	);
}

/** Tabs that keep Projects / Repositories workbench chrome. */
export function isWorkbenchTab(tab: NavTab): boolean {
	return tab === "projects" || tab === "chats" || tab === "customizations";
}

export function parseHashRoute(rawHash: string): HashRoute {
	const cleaned = rawHash.replace(/^#\/?/, "").trim();
	if (!cleaned) {
		return { tab: "projects" };
	}
	const parts = cleaned.split("/");
	const segment0 = parts[0] ? decodeURIComponent(parts[0]) : "";
	const segment1 = parts[1] ? decodeURIComponent(parts[1]) : undefined;
	const segment2 = parts[2] ? decodeURIComponent(parts[2]) : undefined;
	const segment3 = parts[3] ? decodeURIComponent(parts[3]) : undefined;

	if (segment0 === "deliverables") {
		return { tab: "deliverables" };
	}
	if (segment0 === "space" || segment0 === "spaces") {
		return segment1 ? { tab: "deliverables", spacePageId: segment1 } : { tab: "deliverables" };
	}
	if (segment0 === "chats") {
		if (segment1 === "new") {
			return segment2 && segment2 !== "auto"
				? { tab: "chats", isNewMatter: true, newMatterLeadId: segment2 }
				: { tab: "projects" };
		}
		return segment1 ? { tab: "chats", matterId: segment1 } : { tab: "projects" };
	}
	if (segment0 === "customizations") {
		if (segment1 === "market" && segment2 && segment3) {
			return {
				tab: "customizations",
				customizationView: "detail",
				customizationMarketId: segment2,
				customizationItemId: segment3,
			};
		}
		if (segment1 === "market") return { tab: "customizations", customizationView: "market" };
		if (segment1 === "manage") return { tab: "customizations", customizationView: "manage" };
		if (segment1 === "package" && segment2) {
			return { tab: "customizations", customizationView: "package", customizationPath: segment2 };
		}
		return { tab: "customizations" };
	}
	if (segment0 === "projects") {
		return segment1 ? { tab: "projects", projectId: segment1 } : { tab: "projects" };
	}
	if (segment0 === "repo-chats") {
		return segment1 ? { tab: "projects", unifiedChatId: segment1 } : { tab: "projects" };
	}
	if (segment0 === "team") {
		return { tab: "customizations" };
	}
	if (segment0 === "organizations") {
		return { tab: "organizations" };
	}
	if (segment0 === "materials" || segment0 === "workspaces") {
		return { tab: "materials" };
	}
	if (segment0 === "settings") {
		if (segment1 && VALID_SETTINGS_SECTIONS.has(segment1 as SettingsSection)) {
			return { tab: "settings", settingsSection: segment1 as SettingsSection };
		}
		// Bare `#/settings` and legacy `#/settings/all` land on Agent 底座.
		return { tab: "settings", settingsSection: "base" };
	}
	if (segment0 === "admin") {
		return { tab: "admin" };
	}
	if (segment0 === "account") {
		return { tab: "account" };
	}
	return { tab: "projects" };
}

export function formatHashRoute(route: HashRoute): string {
	if (route.tab === "deliverables") {
		if (route.spacePageId) return `#/space/${encodeURIComponent(route.spacePageId)}`;
		return "#/deliverables";
	}
	if (route.tab === "chats") {
		if (route.isNewMatter) {
			return route.newMatterLeadId && route.newMatterLeadId !== "auto"
				? `#/chats/new/${encodeURIComponent(route.newMatterLeadId)}`
				: "#/chats/new";
		}
		return route.matterId ? `#/chats/${encodeURIComponent(route.matterId)}` : "#/chats";
	}
	if (route.tab === "customizations") {
		if (route.customizationView === "detail" && route.customizationMarketId && route.customizationItemId) {
			return `#/customizations/market/${encodeURIComponent(route.customizationMarketId)}/${encodeURIComponent(route.customizationItemId)}`;
		}
		if (route.customizationView === "package" && route.customizationPath) {
			return `#/customizations/package/${encodeURIComponent(route.customizationPath)}`;
		}
		if (route.customizationView === "manage") return "#/customizations/manage";
		if (route.customizationView === "market") return "#/customizations/market";
		return "#/customizations";
	}
	if (route.tab === "projects") {
		if (route.projectId) return `#/projects/${encodeURIComponent(route.projectId)}`;
		if (route.unifiedChatId) return `#/repo-chats/${encodeURIComponent(route.unifiedChatId)}`;
		return "#/projects";
	}
	if (route.tab === "organizations") {
		return "#/organizations";
	}
	if (route.tab === "settings") {
		const section = route.settingsSection ?? "base";
		return `#/settings/${encodeURIComponent(section)}`;
	}
	if (route.tab === "admin") {
		return "#/admin";
	}
	if (route.tab === "account") {
		return "#/account";
	}
	return "#/materials";
}
