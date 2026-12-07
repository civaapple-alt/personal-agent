import { useMemo, useState } from "react";
import { Button, Input, Popover } from "../primitives/index.ts";
import { cn } from "../utils/cn.ts";

export interface LocalMarketItem {
	id: string;
	name: string;
	description: string;
	enabled: boolean;
	available: boolean;
}

export interface LocalMarket {
	id: string;
	name: string;
	source: string;
	items: LocalMarketItem[];
}

export interface MarketPackage {
	id: string;
	name: string;
	description: string;
	path: string | null;
}

export interface LocalResourceDetail {
	id: string;
	name: string;
	description: string;
	enabled: boolean;
	available: boolean;
	groups: Array<{
		id: string;
		title: string;
		items: Array<{ name: string; description: string; occupiedBy?: string }>;
	}>;
}

const PREVIEW_LIMIT = 4;

/**
 * Browse page for directories already copied into Pi user skills, plus the
 * management form that installs another local directory.
 */
export function MarketplaceView({
	mode,
	markets,
	packages,
	query,
	loading,
	error,
	installPath,
	installing,
	detail,
	detailSource,
	enablingId,
	onInstallPath,
	onInstall,
	onOpenManage,
	onOpenItem,
	onOpenPackage,
	onEnableItem,
	onDisableItem,
	onEnableDetail,
	onDisableDetail,
}: {
	mode: "browse" | "manage" | "detail";
	markets: LocalMarket[];
	packages: MarketPackage[];
	query: string;
	loading: boolean;
	error: string | null;
	installPath: string;
	installing: boolean;
	detail: LocalResourceDetail | null;
	detailSource: string | null;
	enablingId: string | null;
	onInstallPath: (value: string) => void;
	onInstall: () => void;
	onOpenManage: () => void;
	onOpenItem: (market: LocalMarket, item: LocalMarketItem) => void;
	onOpenPackage: (pkg: MarketPackage) => void;
	onEnableItem: (market: LocalMarket, item: LocalMarketItem) => void;
	onDisableItem: (market: LocalMarket, item: LocalMarketItem) => void;
	onEnableDetail: () => void;
	onDisableDetail?: () => void;
}) {
	const [filter, setFilter] = useState("all");
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});
	const needle = query.trim().toLowerCase();

	const sections = useMemo(() => {
		const marketSections = markets
			.filter((market) => filter === "all" || filter === `market:${market.id}`)
			.map((market) => ({
				id: `market:${market.id}`,
				title: market.name,
				market,
				items: market.items.filter((item) => matches(needle, item.name, item.description)),
			}))
			.filter((section) => section.items.length > 0 || !needle);
		if (filter !== "all" && filter !== "personal") return marketSections;
		const personal = packages.filter((row) => matches(needle, row.name, row.description));
		if (personal.length === 0 && needle) return marketSections;
		if (filter === "personal" || personal.length > 0) {
			return [...marketSections, { id: "personal", title: "个人", market: null, items: personal }];
		}
		return marketSections;
	}, [markets, packages, filter, needle]);

	if (mode === "manage") {
		return (
			<div className="flex flex-col gap-4">
				<div>
					<h2 className="m-0 text-md font-semibold text-ink">管理市场</h2>
					<p className="m-0 mt-1 text-xs text-ink-muted">
						填一个本机目录的绝对路径来登记市场。里面的插件不会自动启用，要在列表里逐个添加。Pi 包仍用 pi install
						登记原路径。
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Input
						size="md"
						className="flex-1"
						placeholder="本地插件或技能目录的绝对路径"
						aria-label="本地目录"
						value={installPath}
						autoFocus
						onChange={(event) => onInstallPath(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") onInstall();
						}}
					/>
					<Button variant="primary" disabled={installing} onClick={onInstall}>
						{installing ? "安装中…" : "安装"}
					</Button>
				</div>
				<InstalledMarketList markets={markets} />
			</div>
		);
	}

	if (mode === "detail") {
		return (
			<MarketDetail
				detail={detail}
				sourceName={detailSource}
				loading={loading}
				enabling={Boolean(enablingId)}
				onEnable={onEnableDetail}
				onDisable={onDisableDetail}
			/>
		);
	}

	return (
		<div className="flex flex-col gap-5">
			<div className="flex items-center gap-1.5 flex-wrap">
				<FilterChip selected={filter === "all"} onClick={() => setFilter("all")}>
					全部
				</FilterChip>
				{markets.map((market) => (
					<FilterChip
						key={market.id}
						selected={filter === `market:${market.id}`}
						onClick={() => setFilter(`market:${market.id}`)}
					>
						{market.name}
					</FilterChip>
				))}
				<FilterChip selected={filter === "personal"} onClick={() => setFilter("personal")}>
					个人
				</FilterChip>
				<Popover
					align="start"
					trigger={
						<button
							type="button"
							className="h-7 px-3 rounded-full border border-line bg-stage text-xs text-ink-secondary cursor-pointer hover:bg-hover"
						>
							+ 添加市场
						</button>
					}
				>
					<button
						type="button"
						className="flex w-full flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left cursor-pointer hover:bg-hover"
						onClick={onOpenManage}
					>
						<span className="text-sm text-ink">从磁盘导入</span>
						<span className="text-xs text-ink-muted">从你的本地电脑添加市场</span>
					</button>
				</Popover>
			</div>

			{error && <p className="m-0 text-xs text-danger-text">{error}</p>}
			{loading && markets.length === 0 ? (
				<p className="m-0 text-xs text-ink-muted">正在读取已安装的市场…</p>
			) : sections.length === 0 ? (
				<p className="m-0 text-xs text-ink-muted">
					{needle ? "没有匹配的条目。" : "还没有本地市场。从「添加市场」进入管理，用目录路径安装。"}
				</p>
			) : (
				sections.map((section) => {
					const visible = expanded[section.id] ? section.items : section.items.slice(0, PREVIEW_LIMIT);
					const hidden = section.items.length - visible.length;
					return (
						<section key={section.id}>
							<h2 className="m-0 mb-3 text-md font-semibold text-ink">{section.title}</h2>
							{section.items.length === 0 ? (
								<p className="m-0 text-xs text-ink-muted">这个市场里没有可显示的条目。</p>
							) : (
								<div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
									{visible.map((item) => {
										const enabled = "enabled" in item ? item.enabled : true;
										const available = "available" in item ? item.available : true;
										const market = section.market;
										return (
											<div key={item.id} className="flex items-start gap-3 py-2.5 min-w-0">
												<MarketGlyph />
												<button
													type="button"
													className="min-w-0 flex-1 border-0 bg-transparent p-0 text-left cursor-pointer"
													onClick={() => {
														if (section.market && "enabled" in item) onOpenItem(section.market, item);
														else if (!section.market && "path" in item) onOpenPackage(item);
													}}
												>
													<div className="text-sm font-medium text-ink truncate">{item.name}</div>
													{item.description && (
														<p className="m-0 mt-0.5 text-xs text-ink-muted truncate">
															{item.description}
														</p>
													)}
												</button>
												{enabled && market && "enabled" in item ? (
													<Button
														variant="secondary"
														size="sm"
														disabled={enablingId === item.id}
														aria-label={`取消 ${item.name}`}
														onClick={() => onDisableItem(market, item)}
													>
														{enablingId === item.id ? "取消中…" : "取消"}
													</Button>
												) : enabled ? (
													<Button
														variant="secondary"
														size="sm"
														disabled
														aria-label={`已添加 ${item.name}`}
													>
														已添加
													</Button>
												) : (
													<Button
														variant="secondary"
														size="sm"
														disabled={!available || enablingId === item.id}
														aria-label={`添加 ${item.name}`}
														title={available ? undefined : "这个插件没有本地文件"}
														onClick={() => {
															if (section.market && "enabled" in item)
																onEnableItem(section.market, item);
														}}
													>
														{enablingId === item.id ? "添加中…" : "添加"}
													</Button>
												)}
											</div>
										);
									})}
								</div>
							)}
							{hidden > 0 && (
								<button
									type="button"
									className="mt-1 border-0 bg-transparent p-0 text-xs text-ink-secondary cursor-pointer hover:text-ink"
									onClick={() => setExpanded((prev) => ({ ...prev, [section.id]: true }))}
								>
									再显示 {hidden} 个
								</button>
							)}
						</section>
					);
				})
			)}
		</div>
	);
}

function MarketDetail({
	detail,
	sourceName,
	loading,
	enabling,
	onEnable,
	onDisable,
}: {
	detail: LocalResourceDetail | null;
	sourceName: string | null;
	loading: boolean;
	enabling: boolean;
	onEnable: () => void;
	onDisable?: () => void;
}) {
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});
	if (loading || !detail) return <p className="m-0 text-xs text-ink-muted">正在读取详情…</p>;
	return (
		<div className="flex flex-col gap-5">
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					{sourceName && <p className="m-0 mb-1 text-xs text-ink-secondary">{sourceName}</p>}
					<h2 className="m-0 text-md font-semibold text-ink">{detail.name}</h2>
					{detail.description && <p className="m-0 mt-1 text-xs text-ink-muted">{detail.description}</p>}
				</div>
				{detail.enabled && onDisable ? (
					<Button
						variant="secondary"
						size="sm"
						disabled={enabling}
						aria-label={`取消 ${detail.name}`}
						onClick={onDisable}
					>
						{enabling ? "取消中…" : "取消"}
					</Button>
				) : detail.enabled ? (
					<Button variant="secondary" size="sm" disabled>
						已添加
					</Button>
				) : (
					<Button variant="primary" size="sm" disabled={!detail.available || enabling} onClick={onEnable}>
						{enabling ? "添加中…" : "添加"}
					</Button>
				)}
			</div>
			{detail.groups.length === 0 ? (
				<p className="m-0 text-xs text-ink-muted">没有本地文件，看不到里面的技能、子智能体、MCP 或规则。</p>
			) : (
				detail.groups.map((group) => {
					const visible = expanded[group.id] ? group.items : group.items.slice(0, 5);
					const hidden = group.items.length - visible.length;
					return (
						<section key={group.id}>
							<h3 className="m-0 mb-2 text-sm font-semibold text-ink">
								{group.title} <span className="font-normal text-ink-muted">{group.items.length}</span>
							</h3>
							<div className="rounded-lg bg-subtle">
								{visible.map((item) => (
									<div key={item.name} className="px-3 py-2.5 border-t border-line first:border-t-0">
										<div className="text-sm font-medium text-ink">{item.name}</div>
										{item.occupiedBy && (
											<p className="m-0 mt-0.5 text-xs text-ink-muted">已被 {item.occupiedBy} 占用</p>
										)}
										{item.description && (
											<p className="m-0 mt-0.5 text-xs text-ink-muted">{item.description}</p>
										)}
									</div>
								))}
							</div>
							{hidden > 0 && (
								<button
									type="button"
									className="mt-2 border-0 bg-transparent p-0 text-xs text-ink-secondary cursor-pointer hover:text-ink"
									onClick={() => setExpanded((prev) => ({ ...prev, [group.id]: true }))}
								>
									查看另外 {hidden} 个
								</button>
							)}
						</section>
					);
				})
			)}
		</div>
	);
}

function InstalledMarketList({ markets }: { markets: LocalMarket[] }) {
	if (markets.length === 0) return null;
	return (
		<section>
			<h3 className="m-0 mb-2 text-sm font-semibold text-ink">已安装</h3>
			<div className="rounded-lg border border-line">
				{markets.map((market) => (
					<div key={market.id} className="px-3 py-2.5 border-t border-line first:border-t-0">
						<div className="text-sm font-medium text-ink">{market.name}</div>
						<p className="m-0 mt-0.5 text-xs text-ink-muted truncate" title={market.source || undefined}>
							{market.source || "未记录来源路径"} · {market.items.length} 项
						</p>
					</div>
				))}
			</div>
		</section>
	);
}

function FilterChip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: string }) {
	return (
		<button
			type="button"
			aria-pressed={selected}
			className={cn(
				"h-7 px-3 rounded-full border text-xs cursor-pointer",
				selected
					? "bg-hover border-line-strong text-ink font-medium"
					: "bg-stage border-line text-ink-secondary hover:bg-hover",
			)}
			onClick={onClick}
		>
			{children}
		</button>
	);
}

function MarketGlyph() {
	return (
		<span
			aria-hidden="true"
			className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-stage text-ink-muted"
		>
			<svg
				aria-hidden="true"
				viewBox="0 0 16 16"
				className="size-3.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.5"
			>
				<path d="M3 6.5 8 3.5l5 3v6.5H3V6.5Z" strokeLinejoin="round" />
				<path d="M6.5 12.5v-3h3v3" />
			</svg>
		</span>
	);
}

function matches(needle: string, name: string, description: string): boolean {
	if (!needle) return true;
	return `${name} ${description}`.toLowerCase().includes(needle);
}
