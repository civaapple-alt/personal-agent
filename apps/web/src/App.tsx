import { isScratchWorkspace } from "@pa/contracts";
import { useCallback, useEffect, useMemo } from "react";
import { fetchBootstrap } from "./api.ts";
import { ModelCatalogProvider } from "./components/ModelPicker.tsx";
import { OrgInviteModal } from "./components/OrgInviteModal.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { WorkbenchBanners } from "./components/WorkbenchBanners.tsx";
import { type HashRoute, parseHashRoute } from "./hashRouter.ts";
import { useAuthSession } from "./hooks/useAuthSession.ts";
import { useHashRouteNav } from "./hooks/useHashRouteNav.ts";
import { useMatterEventSync } from "./hooks/useMatterEventSync.ts";
import { useStableCallback } from "./hooks/useStableCallback.ts";
import { useWorkbenchPanels } from "./hooks/useWorkbenchPanels.ts";
import { Button, IconButton } from "./primitives/index.ts";
import { useSessionStore, useWorkbenchStore } from "./stores/index.ts";
import { AppStageRouter } from "./views/AppStageRouter.tsx";
import { AuthGateView } from "./views/AuthGateView.tsx";

/** Root application shell coordinating authentication, SSE state sync, hash routing, and workspace tabs. */
export function App() {
	const initialRoute = useMemo(() => parseHashRoute(window.location.hash), []);

	const activeTab = useWorkbenchStore((s) => s.activeTab);
	const settingsSection = useWorkbenchStore((s) => s.settingsSection);
	const mobileNavOpen = useWorkbenchStore((s) => s.mobileNavOpen);
	const setMobileNavOpen = useWorkbenchStore((s) => s.setMobileNavOpen);
	const setErrorBanner = useWorkbenchStore((s) => s.setErrorBanner);
	const setNoticeBanner = useWorkbenchStore((s) => s.setNoticeBanner);

	const bootstrap = useSessionStore((s) => s.bootstrap);
	const selectedOrgId = useSessionStore((s) => s.selectedOrgId);
	const applyEditionState = useSessionStore((s) => s.applyEditionState);

	const navigateRoute = useHashRouteNav({ initialRoute });

	const refreshBootstrap = useCallback(async () => {
		const data = await fetchBootstrap();
		const sessionStore = useSessionStore.getState();
		sessionStore.setBootstrap(data);
		sessionStore.applyEditionState(data.platformPolicy?.requireAuth);
		sessionStore.syncScopeFromBootstrap(data);
	}, []);

	const {
		runtimeOverview,
		clearAdminOverview,
		clearPanels,
		openRuntimePanel,
		openAdminPanel,
		settingsProps,
		adminProps,
	} = useWorkbenchPanels(refreshBootstrap);

	const resetRevokedWorkspace = useCallback(() => {
		useSessionStore.getState().resetSessionData();
		clearPanels();
	}, [clearPanels]);

	const auth = useAuthSession({
		bootstrapAuthKind: bootstrap?.authKind,
		applyEditionState,
		refreshBootstrap,
		setErrorBanner,
		setNoticeBanner,
		onRevoked: resetRevokedWorkspace,
		onResetDrafts: () => {},
		onResetAdmin: clearAdminOverview,
		onClearBootstrap: () => useSessionStore.getState().resetSessionData(),
		onExitAdmin: () => {
			if (useWorkbenchStore.getState().activeTab === "admin") {
				navigateRoute({ tab: "projects" }, { replace: true });
			}
		},
	});
	const {
		authStatus,
		authKind,
		currentUserOverride,
		sessionAccountUser,
		setPermissionRequired,
		applyRevokedSession,
		handleLogoutOrRestore,
	} = auth;

	useEffect(() => {
		if (authStatus !== "authenticated") clearPanels();
		else if (activeTab === "settings") openRuntimePanel();
	}, [authStatus, activeTab, clearPanels, openRuntimePanel]);

	useMatterEventSync({
		authStatus,
		setPermissionRequired,
		refreshBootstrap,
		applyRevokedSession,
	});

	const currentUser = bootstrap?.currentUser ?? currentUserOverride;
	const accountUser = bootstrap?.accountUser ?? sessionAccountUser;
	const isSuperAdmin =
		accountUser?.platformRole === "super_admin" || (!accountUser && (bootstrap?.authKind ?? authKind) === "loopback");

	useEffect(() => {
		if (authStatus === "authenticated" && activeTab === "admin" && isSuperAdmin) {
			openAdminPanel();
		}
	}, [authStatus, activeTab, isSuperAdmin, openAdminPanel]);

	const effectiveOrgIdForScope =
		selectedOrgId ||
		bootstrap?.organizations?.find((o) => o.isDefault)?.id ||
		bootstrap?.organizations?.[0]?.id ||
		null;

	const handleSidebarNavigate = useStableCallback((route: HashRoute) => {
		setMobileNavOpen(false);
		navigateRoute(route);
	});
	const handleSidebarNewChat = useStableCallback(() => {
		setMobileNavOpen(false);
		const scratch = bootstrap?.workspaces.find((ws) => isScratchWorkspace(ws));
		if (scratch) {
			useSessionStore.getState().setSelectedWorkspaceId(scratch.id);
		}
		navigateRoute({ tab: "projects" });
	});
	const handleSidebarSwitchOrLogout = useStableCallback(() => {
		setMobileNavOpen(false);
		void handleLogoutOrRestore();
	});

	if (authStatus !== "authenticated") {
		return <AuthGateView status={authStatus} {...auth.gateProps} />;
	}

	const mobileViewTitle =
		activeTab === "deliverables"
			? "资料空间"
			: activeTab === "customizations"
				? "自定义"
				: activeTab === "organizations"
					? "组织"
					: activeTab === "materials"
						? "工作区"
						: activeTab === "admin"
							? "超级管理员控制台"
							: activeTab === "account"
								? "个人账号"
								: activeTab === "settings"
									? settingsSection === "base"
										? "Agent 底座"
										: settingsSection === "extensions"
											? "扩展插件"
											: settingsSection === "config"
												? "运行配置"
												: settingsSection === "skills"
													? "技能"
													: settingsSection === "insights"
														? "运行洞察"
														: settingsSection === "archived"
															? "已归档"
															: "设置"
									: "项目与对话";

	const runtimeBadge = runtimeOverview
		? runtimeOverview.base.available && runtimeOverview.base.version
			? `Pi ${runtimeOverview.base.version}`
			: "Pi 未就绪"
		: "Pi RPC";

	const workbench = (
		<div className="flex flex-col min-[961px]:flex-row h-dvh w-full max-w-[100vw] overflow-hidden bg-stage">
			{mobileNavOpen && (
				<button
					type="button"
					className="min-[961px]:hidden fixed inset-0 z-[55] border-0 p-0 bg-black/40 cursor-pointer"
					aria-label="关闭导航抽屉"
					onClick={() => setMobileNavOpen(false)}
				/>
			)}
			<Sidebar
				currentUser={currentUser}
				authKind={bootstrap?.authKind ?? authKind}
				requireAuth={useSessionStore.getState().serverRequireAuth}
				isSuperAdmin={isSuperAdmin}
				runtimeBadge={runtimeBadge}
				onNavigate={handleSidebarNavigate}
				onNewChat={handleSidebarNewChat}
				onSwitchOrLogout={handleSidebarSwitchOrLogout}
			/>

			<main className="relative flex-1 min-w-0 min-h-0 max-w-full flex flex-col overflow-hidden bg-stage">
				<WorkbenchBanners />
				<div className="min-[961px]:hidden flex items-center justify-between gap-2.5 h-[50px] px-3.5 border-b border-line bg-sidebar shrink-0">
					<IconButton
						size="md"
						className="relative rounded-full"
						aria-label="打开导航菜单"
						onClick={() => setMobileNavOpen(true)}
					>
						<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
							<path
								d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13"
								stroke="currentColor"
								strokeWidth="1.7"
								strokeLinecap="round"
							/>
						</svg>
					</IconButton>
					<span className="flex-1 min-w-0 text-sm font-semibold text-ink truncate">{mobileViewTitle}</span>
					<Button
						variant="secondary"
						size="xs"
						onClick={() => {
							setMobileNavOpen(false);
							navigateRoute({ tab: "projects" });
						}}
					>
						+ New Chat
					</Button>
				</div>
				<AppStageRouter
					currentUser={currentUser}
					accountUser={accountUser}
					authKind={bootstrap?.authKind ?? authKind}
					isSuperAdmin={isSuperAdmin}
					effectiveOrgIdForScope={effectiveOrgIdForScope}
					settingsProps={settingsProps}
					adminProps={adminProps}
					navigateRoute={navigateRoute}
					handleSidebarSwitchOrLogout={handleSidebarSwitchOrLogout}
					refreshBootstrap={refreshBootstrap}
				/>
			</main>

			<OrgInviteModal
				{...auth.inviteDialogProps}
				authKind={bootstrap?.authKind ?? authKind}
				accountUser={accountUser}
				currentUser={currentUser}
			/>
		</div>
	);
	return <ModelCatalogProvider>{workbench}</ModelCatalogProvider>;
}
