import { memo, useEffect, useRef, useState } from "react";
import type { CollaboratorDto } from "../api.ts";
import type { HashRoute } from "../hashRouter.ts";
import { Badge, IconButton, Input } from "../primitives/index.ts";
import { useSessionStore, useWorkbenchStore } from "../stores/index.ts";
import { cn } from "../utils/cn.ts";
import { SidebarContainersSection } from "./SidebarContainersSection.tsx";

interface SidebarProps {
	currentUser?: CollaboratorDto | null;
	authKind?: "session" | "loopback" | null;
	requireAuth?: boolean | null;
	isSuperAdmin?: boolean;
	runtimeBadge?: string | null;
	onNavigate: (route: HashRoute) => void;
	onNewChat: () => void;
	onSwitchOrLogout?: () => void;
}

/** Memoized navigation sidebar for the single-track Projects + Chats workbench. */
export const Sidebar = memo(function Sidebar({
	currentUser,
	authKind = null,
	requireAuth = null,
	isSuperAdmin = false,
	runtimeBadge,
	onNavigate,
	onNewChat,
	onSwitchOrLogout,
}: SidebarProps) {
	const activeTab = useWorkbenchStore((s) => s.activeTab);
	const activeProjectId = useWorkbenchStore((s) => s.activeProjectId);
	const activeUnifiedChatId = useWorkbenchStore((s) => s.activeUnifiedChatId);
	const searchQuery = useWorkbenchStore((s) => s.searchQuery);
	const setSearchQuery = useWorkbenchStore((s) => s.setSearchQuery);
	const mobileOpen = useWorkbenchStore((s) => s.mobileNavOpen);
	const setMobileNavOpen = useWorkbenchStore((s) => s.setMobileNavOpen);
	const sidebarCollapsed = useWorkbenchStore((s) => s.sidebarCollapsed);
	const setSidebarCollapsed = useWorkbenchStore((s) => s.setSidebarCollapsed);

	const bootstrap = useSessionStore((s) => s.bootstrap);

	const [searchOpen, setSearchOpen] = useState(false);
	const [footerMenuOpen, setFooterMenuOpen] = useState(false);
	const footerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!footerMenuOpen) return;
		const onPointerDown = (event: MouseEvent) => {
			if (footerRef.current && !footerRef.current.contains(event.target as Node)) {
				setFooterMenuOpen(false);
			}
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setFooterMenuOpen(false);
		};
		document.addEventListener("mousedown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("mousedown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [footerMenuOpen]);

	const userLabel =
		authKind === "session" && bootstrap?.accountUser
			? `${bootstrap.accountUser.displayName} · ${bootstrap.accountUser.platformRole === "super_admin" ? "超管" : "成员"}`
			: currentUser
				? `${currentUser.name} · 本机所有者`
				: "Pi RPC";
	const accountActionLabel = authKind === "loopback" ? "切换账号" : "退出登录";
	const hasSecondaryTabActive = activeTab !== "projects" && activeTab !== "chats" && activeTab !== "account";

	const navigateFromMenu = (route: HashRoute) => {
		setFooterMenuOpen(false);
		onNavigate(route);
	};

	const footerMenuItemClass = (active: boolean) =>
		cn(
			"border-0 rounded-md px-2.5 py-1.5 flex items-center justify-between text-sm font-medium cursor-pointer text-left transition-colors",
			active
				? "bg-accent-soft text-accent font-semibold"
				: "bg-transparent text-ink-secondary hover:bg-subtle hover:text-ink",
		);

	return (
		<aside
			className={cn(
				"bg-sidebar border-r border-line flex flex-col min-w-0 min-h-0 overflow-hidden transition-[width] duration-150",
				"max-[960px]:fixed max-[960px]:inset-y-0 max-[960px]:left-0 max-[960px]:z-[60] max-[960px]:w-[min(338px,90vw)] max-[960px]:shadow-lg max-[960px]:transition-transform max-[960px]:duration-200 max-[960px]:ease-out",
				mobileOpen ? "max-[960px]:translate-x-0" : "max-[960px]:-translate-x-[105%]",
				sidebarCollapsed
					? "min-[961px]:w-[48px] min-[961px]:shrink-0"
					: "min-[961px]:w-[232px] min-[961px]:shrink-0",
			)}
		>
			{sidebarCollapsed ? (
				<div className="hidden min-[961px]:flex flex-col items-center py-2.5 gap-2 flex-1">
					<IconButton
						size="sm"
						variant="secondary"
						className="rounded-full"
						aria-label="展开左侧栏"
						title="展开左侧栏"
						onClick={() => setSidebarCollapsed(false)}
					>
						»
					</IconButton>
					<IconButton
						size="sm"
						variant="secondary"
						className="rounded-full"
						aria-label="新建对话"
						title="新建对话"
						onClick={onNewChat}
					>
						+
					</IconButton>
					<IconButton
						size="sm"
						variant="secondary"
						active={activeTab === "customizations"}
						className="rounded-full"
						aria-label="自定义（Customizations）"
						title="自定义（Customizations）"
						onClick={() => onNavigate({ tab: "customizations" })}
					>
						⚙
					</IconButton>
					<IconButton
						size="sm"
						variant="secondary"
						active={activeTab === "deliverables"}
						className="rounded-full"
						aria-label="资料空间（Spaces）"
						title="资料空间（Spaces）"
						onClick={() => onNavigate({ tab: "deliverables" })}
					>
						◫
					</IconButton>
				</div>
			) : null}
			<div className={cn("flex flex-col flex-1 min-h-0 overflow-hidden", sidebarCollapsed && "min-[961px]:hidden")}>
				<div className="h-[52px] px-2.5 flex items-center justify-between gap-1 shrink-0">
					<div className="flex items-center gap-1.5 min-w-0 flex-1">
						<button
							type="button"
							className="border-0 bg-transparent inline-flex items-center gap-1.5 min-w-0 text-sm font-semibold text-ink cursor-pointer px-0.5 py-1 rounded-sm hover:opacity-85"
							onClick={() => onNavigate({ tab: "projects" })}
						>
							<span className="size-6 rounded-sm bg-cta text-stage grid place-items-center shrink-0 text-micro font-bold">
								PA
							</span>
							<span className="truncate">Personal Agent</span>
						</button>
						{typeof requireAuth === "boolean" && (
							<Badge
								tone={requireAuth ? "accent" : "neutral"}
								size="xs"
								title={
									requireAuth ? "团队多成员版（PA_REQUIRE_AUTH=1）" : "个人本机版（未开启 PA_REQUIRE_AUTH）"
								}
							>
								{requireAuth ? "团队版" : "个人版"}
							</Badge>
						)}
					</div>
					<div className="flex items-center gap-1 shrink-0">
						<IconButton
							size="sm"
							variant="secondary"
							active={searchOpen}
							className="rounded-full"
							aria-label="搜索项目与对话"
							onClick={() => {
								const next = !searchOpen;
								setSearchOpen(next);
								if (!next) setSearchQuery("");
							}}
						>
							<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
								<circle cx="9" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.7" />
								<path d="M13.5 13.5L17 17" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
							</svg>
						</IconButton>
						<IconButton
							size="sm"
							variant="secondary"
							className="hidden min-[961px]:inline-flex rounded-full"
							aria-label="收起左侧栏"
							title="收起左侧栏"
							onClick={() => setSidebarCollapsed(true)}
						>
							«
						</IconButton>
						<IconButton
							size="sm"
							variant="secondary"
							className="min-[961px]:hidden rounded-full"
							aria-label="收起侧栏"
							onClick={() => setMobileNavOpen(false)}
						>
							<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
								<path d="M5.5 5.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
							</svg>
						</IconButton>
					</div>
				</div>

				{searchOpen && (
					<div className="px-3 pb-2.5">
						<Input
							size="sm"
							placeholder="搜索项目或对话标题…"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
						/>
					</div>
				)}

				<nav className="px-2.5 pb-2.5 flex flex-col gap-1 border-b border-line shrink-0" aria-label="主导航">
					<button
						type="button"
						className="border border-line rounded-md px-2.5 py-1.5 bg-stage text-ink text-xs font-semibold flex items-center justify-between cursor-pointer hover:border-accent-border hover:bg-subtle transition-colors"
						onClick={onNewChat}
					>
						<span>+ New Chat</span>
						<span className="text-micro font-normal text-ink-muted">新建对话</span>
					</button>
					<button
						type="button"
						className={footerMenuItemClass(activeTab === "customizations")}
						aria-current={activeTab === "customizations" ? "page" : undefined}
						onClick={() => onNavigate({ tab: "customizations" })}
					>
						<span>自定义（Customizations）</span>
						<Badge tone={activeTab === "customizations" ? "accent" : "neutral"} size="xs">
							Agents / Skills
						</Badge>
					</button>
					<button
						type="button"
						className={footerMenuItemClass(activeTab === "deliverables")}
						aria-current={activeTab === "deliverables" ? "page" : undefined}
						onClick={() => onNavigate({ tab: "deliverables" })}
					>
						<span>资料空间（Spaces）</span>
					</button>
				</nav>

				<div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
					<SidebarContainersSection
						workspaces={bootstrap?.workspaces ?? []}
						activeTab={activeTab}
						activeProjectId={activeProjectId}
						activeUnifiedChatId={activeUnifiedChatId}
						searchQuery={searchQuery}
						onNavigate={onNavigate}
					/>
				</div>

				<div className="relative border-t border-line px-2.5 py-2 shrink-0" ref={footerRef}>
					{footerMenuOpen && (
						<div
							className="absolute left-2.5 right-2.5 bottom-[calc(100%+6px)] z-40 p-1.5 border border-line rounded-lg bg-stage shadow-lg flex flex-col gap-0.5"
							role="menu"
							aria-label="工作台菜单"
						>
							<button
								type="button"
								role="menuitem"
								className={footerMenuItemClass(activeTab === "deliverables")}
								onClick={() => navigateFromMenu({ tab: "deliverables" })}
							>
								<span>资料空间</span>
							</button>
							<button
								type="button"
								role="menuitem"
								className={footerMenuItemClass(activeTab === "materials")}
								onClick={() => navigateFromMenu({ tab: "materials" })}
							>
								<span>工作区</span>
								<Badge tone={activeTab === "materials" ? "accent" : "neutral"} size="xs">
									{bootstrap?.workspaces.length ?? 0}
								</Badge>
							</button>
							<button
								type="button"
								role="menuitem"
								className={footerMenuItemClass(activeTab === "organizations")}
								onClick={() => navigateFromMenu({ tab: "organizations" })}
							>
								<span>组织</span>
								<Badge tone={activeTab === "organizations" ? "accent" : "neutral"} size="xs">
									{bootstrap?.organizations?.length ?? 0}
								</Badge>
							</button>
							<button
								type="button"
								role="menuitem"
								className={footerMenuItemClass(activeTab === "settings")}
								onClick={() => navigateFromMenu({ tab: "settings" })}
							>
								<span>设置</span>
								<Badge tone={activeTab === "settings" ? "accent" : "neutral"} size="xs">
									{runtimeBadge ?? "Pi RPC"}
								</Badge>
							</button>
							<button
								type="button"
								role="menuitem"
								className={footerMenuItemClass(false)}
								onClick={() => navigateFromMenu({ tab: "settings", settingsSection: "skills" })}
							>
								<span>技能与信任</span>
								<Badge tone="neutral" size="xs">
									四步
								</Badge>
							</button>
							{isSuperAdmin && (
								<button
									type="button"
									role="menuitem"
									className={footerMenuItemClass(activeTab === "admin")}
									onClick={() => navigateFromMenu({ tab: "admin" })}
								>
									<span>超管控制台</span>
									<Badge tone={activeTab === "admin" ? "accent" : "neutral"} size="xs">
										Admin
									</Badge>
								</button>
							)}
							{onSwitchOrLogout && (
								<>
									<div className="h-px my-1 mx-1.5 bg-line" />
									<button
										type="button"
										role="menuitem"
										className="border-0 bg-transparent rounded-md px-2.5 py-1.5 flex items-center justify-between text-xs font-medium text-ink-muted cursor-pointer text-left hover:bg-subtle hover:text-ink"
										onClick={() => {
											setFooterMenuOpen(false);
											onSwitchOrLogout();
										}}
									>
										<span>{accountActionLabel}</span>
									</button>
								</>
							)}
						</div>
					)}
					<div className="sidebar-footer-bar flex items-center gap-1.5 min-w-0">
						<button
							type="button"
							className={cn(
								"flex-1 min-w-0 border-0 px-1.5 py-1 -my-1 -ml-1.5 rounded-sm text-left cursor-pointer text-micro truncate transition-colors",
								activeTab === "account"
									? "bg-hover text-ink font-semibold"
									: "bg-transparent text-ink-secondary font-medium hover:bg-hover hover:text-ink",
							)}
							title={`${userLabel} · 点击进入个人账号`}
							aria-current={activeTab === "account" ? "page" : undefined}
							onClick={() => {
								setFooterMenuOpen(false);
								onNavigate({ tab: "account" });
							}}
						>
							{userLabel}
						</button>
						<button
							type="button"
							className={cn(
								"shrink-0 inline-flex items-center gap-1 px-2 py-1 border rounded-md text-micro font-medium cursor-pointer transition-colors",
								footerMenuOpen || hasSecondaryTabActive
									? "text-accent border-accent-border bg-accent-soft"
									: "border-line bg-stage text-ink-secondary hover:text-ink hover:border-accent-border",
							)}
							aria-haspopup="menu"
							aria-expanded={footerMenuOpen}
							aria-label="展开工作台与设置菜单"
							onClick={() => setFooterMenuOpen((open) => !open)}
						>
							<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
								<circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.4" />
								<path
									d="M8 1.9V3.3M8 12.7V14.1M1.9 8H3.3M12.7 8H14.1M3.7 3.7L4.7 4.7M11.3 11.3L12.3 12.3M12.3 3.7L11.3 4.7M4.7 11.3L3.7 12.3"
									stroke="currentColor"
									strokeWidth="1.35"
									strokeLinecap="round"
								/>
							</svg>
							<span>设置</span>
						</button>
					</div>
				</div>
			</div>
		</aside>
	);
});
