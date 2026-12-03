import type { ComponentProps } from "react";
import type { AccountUserDto, CollaboratorDto } from "../api.ts";
import type { HashRoute } from "../hashRouter.ts";
import type { useWorkbenchPanels } from "../hooks/useWorkbenchPanels.ts";
import { ErrorBoundary, PageShell, PaneHeader, ViewFade } from "../primitives/index.ts";
import { useSessionStore, useWorkbenchStore } from "../stores/index.ts";
import { AccountView } from "./AccountView.tsx";
import { AdminView } from "./AdminView.tsx";
import { CustomizationsView } from "./CustomizationsView.tsx";
import { OrganizationsView } from "./OrganizationsView.tsx";
import { SettingsView } from "./SettingsView.tsx";
import { SpacePages } from "./SpacePages.tsx";
import { UnifiedProjectView } from "./UnifiedProjectView.tsx";
import { WorkspacesView } from "./WorkspacesView.tsx";

export interface AppStageRouterProps {
	currentUser: CollaboratorDto | null;
	accountUser: AccountUserDto | null;
	authKind: ComponentProps<typeof AccountView>["authKind"];
	isSuperAdmin: boolean;
	effectiveOrgIdForScope: string | null;
	settingsProps: ReturnType<typeof useWorkbenchPanels>["settingsProps"];
	adminProps: ReturnType<typeof useWorkbenchPanels>["adminProps"];
	navigateRoute: (route: HashRoute, options?: { replace?: boolean }) => void;
	handleSidebarSwitchOrLogout: () => void;
	refreshBootstrap: () => Promise<void>;
}

/** Routes top-level workbench tabs inside isolated ErrorBoundaries. */
export function AppStageRouter({
	currentUser,
	accountUser,
	authKind,
	isSuperAdmin,
	effectiveOrgIdForScope,
	settingsProps,
	adminProps,
	navigateRoute,
	handleSidebarSwitchOrLogout,
	refreshBootstrap,
}: AppStageRouterProps) {
	const activeTab = useWorkbenchStore((s) => s.activeTab);
	const activeProjectId = useWorkbenchStore((s) => s.activeProjectId);
	const activeUnifiedChatId = useWorkbenchStore((s) => s.activeUnifiedChatId);
	const settingsSection = useWorkbenchStore((s) => s.settingsSection);
	const spaceRoute = useWorkbenchStore((s) => s.spaceRoute);
	const setNoticeBanner = useWorkbenchStore((s) => s.setNoticeBanner);
	const setErrorBanner = useWorkbenchStore((s) => s.setErrorBanner);

	const bootstrap = useSessionStore((s) => s.bootstrap);
	const serverRequireAuth = useSessionStore((s) => s.serverRequireAuth);
	const selectedWorkspaceId = useSessionStore((s) => s.selectedWorkspaceId);
	const setSelectedWorkspaceId = useSessionStore((s) => s.setSelectedWorkspaceId);

	return (
		<ErrorBoundary key={activeTab} scope={activeTab}>
			{activeTab === "deliverables" && (
				<ViewFade>
					<PageShell maxWidth="wide">
						<PaneHeader title="资料空间" subtitle="在有权限的资料空间中管理文档与交付文件" />
						<SpacePages
							bootstrap={bootstrap}
							pageId={spaceRoute.pageId}
							memberName={(id) => id}
							onOpenMatter={(projectId) => navigateRoute({ tab: "projects", projectId })}
						/>
					</PageShell>
				</ViewFade>
			)}

			{activeTab === "organizations" && (
				<ViewFade>
					<OrganizationsView
						currentUser={currentUser}
						accountUser={accountUser}
						isSuperAdmin={isSuperAdmin}
						organizations={bootstrap?.organizations ?? []}
						workspaces={bootstrap?.workspaces ?? []}
						orgMembersByOrgId={bootstrap?.orgMembersByOrgId ?? {}}
						selectedOrgId={effectiveOrgIdForScope}
						onOpenSpace={(spaceId) => navigateRoute({ tab: "deliverables", spacePageId: spaceId })}
						onOpenWorkspaces={() => navigateRoute({ tab: "materials" })}
						onRefresh={refreshBootstrap}
						onNotice={(msg) => setNoticeBanner(msg)}
						onError={(msg) => setErrorBanner(msg)}
					/>
				</ViewFade>
			)}

			{activeTab === "materials" && (
				<ViewFade>
					<WorkspacesView
						workspaces={bootstrap?.workspaces ?? []}
						organizations={bootstrap?.organizations ?? []}
						orgMembersByOrgId={bootstrap?.orgMembersByOrgId ?? {}}
						selectedWorkspaceId={selectedWorkspaceId}
						allowLocalWorkspacePath={bootstrap?.platformPolicy?.allowLocalWorkspacePath ?? true}
						isAccountMode={Boolean(accountUser)}
						onRefresh={refreshBootstrap}
						onNotice={(msg) => setNoticeBanner(msg)}
						onError={(msg) => setErrorBanner(msg)}
						onOpenSpace={(targetId) => navigateRoute({ tab: "deliverables", spacePageId: targetId })}
						onUseWorkspace={(workspaceId) => {
							setSelectedWorkspaceId(workspaceId);
							navigateRoute({ tab: "projects" });
						}}
					/>
				</ViewFade>
			)}

			{activeTab === "customizations" && (
				<ViewFade>
					<CustomizationsView
						orgId={effectiveOrgIdForScope}
						onOpenSkillsTrust={() => navigateRoute({ tab: "settings", settingsSection: "skills" })}
						onNotice={(msg) => setNoticeBanner(msg)}
						onError={(msg) => setErrorBanner(msg)}
					/>
				</ViewFade>
			)}

			{(activeTab === "projects" || activeTab === "chats") && (
				<ViewFade>
					<UnifiedProjectView
						projectId={activeProjectId}
						unifiedChatId={activeUnifiedChatId}
						defaultWorkspaceId={selectedWorkspaceId || null}
						onChangeWorkspaceId={(workspaceId) => setSelectedWorkspaceId(workspaceId)}
						onSelectChat={(chatId) => navigateRoute({ tab: "projects", unifiedChatId: chatId })}
						onSelectProject={(projectId) => navigateRoute({ tab: "projects", projectId })}
						onOpenSpace={(spaceId) => navigateRoute({ tab: "deliverables", spacePageId: spaceId })}
						onNotice={(msg) => setNoticeBanner(msg)}
						onError={(msg) => setErrorBanner(msg)}
					/>
				</ViewFade>
			)}

			{activeTab === "settings" && (
				<ViewFade>
					<SettingsView
						{...settingsProps}
						currentUser={currentUser}
						isSuperAdmin={isSuperAdmin}
						organizations={bootstrap?.organizations ?? []}
						workspaces={bootstrap?.workspaces ?? []}
						activeSection={settingsSection}
						onNotice={(msg) => setNoticeBanner(msg)}
						onError={(msg) => setErrorBanner(msg)}
						onOpenTeam={() => navigateRoute({ tab: "customizations" })}
						onOpenMatter={(projectId) => navigateRoute({ tab: "projects", projectId })}
						onOpenChat={(chatId) => navigateRoute({ tab: "projects", unifiedChatId: chatId })}
					/>
				</ViewFade>
			)}

			{activeTab === "admin" && isSuperAdmin && (
				<ViewFade>
					<AdminView
						{...adminProps}
						currentUserId={accountUser?.id ?? null}
						onNotice={setNoticeBanner}
						onError={setErrorBanner}
					/>
				</ViewFade>
			)}

			{activeTab === "account" && (
				<ViewFade>
					<AccountView
						accountUser={accountUser}
						currentUser={currentUser}
						authKind={bootstrap?.authKind ?? authKind}
						requireAuth={serverRequireAuth}
						organizations={bootstrap?.organizations ?? []}
						workspaces={bootstrap?.workspaces ?? []}
						onSwitchOrLogout={handleSidebarSwitchOrLogout}
						onNotice={setNoticeBanner}
						onError={setErrorBanner}
					/>
				</ViewFade>
			)}
		</ErrorBoundary>
	);
}
