import type {
	ManagedEnvStatusDto,
	RuntimeBaseInfoDto,
	RuntimeConfigItemDto,
	RuntimeConfigSectionDto,
	RuntimeExtensionDto,
	RuntimeExtensionFileStatus,
	RuntimeExtensionSourceKind,
	RuntimeExtensionStatus,
	RuntimeIsolationModeDto,
	RuntimeOverviewDto,
	SystemOneTestResultDto,
	WebAccessTestResultDto,
} from "@pa/contracts/runtime";
import type { SessionInsightsReport } from "@pa/contracts/session-insights";
import { requestJson } from "./client.ts";

export type {
	ManagedEnvStatusDto,
	RuntimeBaseInfoDto,
	RuntimeConfigItemDto,
	RuntimeConfigSectionDto,
	RuntimeExtensionDto,
	RuntimeExtensionFileStatus,
	RuntimeExtensionSourceKind,
	RuntimeExtensionStatus,
	RuntimeIsolationModeDto,
	RuntimeOverviewDto,
	SessionInsightsReport,
	SystemOneTestResultDto,
	WebAccessTestResultDto,
};

export function fetchRuntimeOverview(): Promise<RuntimeOverviewDto> {
	return requestJson("/api/runtime");
}

export function fetchRuntimeInsights(options?: {
	matterId?: string;
	memberId?: string;
	limit?: number;
}): Promise<SessionInsightsReport> {
	const params = new URLSearchParams();
	if (options?.matterId) params.set("matterId", options.matterId);
	if (options?.memberId) params.set("memberId", options.memberId);
	if (options?.limit) params.set("limit", String(options.limit));
	const query = params.toString();
	return requestJson(query ? `/api/runtime/insights?${query}` : "/api/runtime/insights");
}

export function installRuntimeWebAccess(): Promise<{ overview: RuntimeOverviewDto }> {
	return requestJson("/api/admin/runtime/web-access/install", { method: "POST", body: "{}" });
}

export function configureRuntimeWebAccess(
	provider: "auto" | "deepseek" | "exa" | "kimi",
): Promise<{ overview: RuntimeOverviewDto }> {
	return requestJson("/api/admin/runtime/web-access", {
		method: "PATCH",
		body: JSON.stringify({ provider }),
	});
}

export function updateRuntimeEnvCredentials(
	values: Partial<Record<ManagedEnvStatusDto["key"], string | null>>,
): Promise<{ overview: RuntimeOverviewDto }> {
	return requestJson("/api/admin/runtime/env", { method: "PATCH", body: JSON.stringify({ values }) });
}

export function testRuntimeWebAccess(input?: {
	provider?: "auto" | "deepseek" | "exa" | "kimi";
	query?: string;
}): Promise<WebAccessTestResultDto> {
	return requestJson("/api/admin/runtime/web-access/test", {
		method: "POST",
		body: JSON.stringify(input ?? {}),
	});
}

export interface LocalMarketItem {
	id: string;
	name: string;
	description: string;
	enabled: boolean;
	available: boolean;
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

export function fetchLocalMarkets(): Promise<{
	markets: Array<{ id: string; name: string; source: string; items: LocalMarketItem[] }>;
}> {
	return requestJson("/api/admin/runtime/local-resources");
}

export function fetchLocalResourceDetail(
	query: { market: string; item: string } | { path: string },
): Promise<LocalResourceDetail> {
	const params = new URLSearchParams(
		"path" in query ? { path: query.path } : { market: query.market, item: query.item },
	);
	return requestJson(`/api/admin/runtime/local-resources/detail?${params}`);
}

export function enableLocalMarketItem(path: string, item: string): Promise<LocalMarketItem> {
	return requestJson("/api/admin/runtime/local-resources", {
		method: "POST",
		body: JSON.stringify({ path, item }),
	});
}

export function disableLocalMarketItem(path: string, item: string): Promise<LocalMarketItem> {
	return requestJson("/api/admin/runtime/local-resources", {
		method: "DELETE",
		body: JSON.stringify({ path, item }),
	});
}

export function installLocalResource(path: string): Promise<{
	kind: "pi-package" | "market";
	source: string;
	installRoot: string;
	names: string[];
}> {
	return requestJson("/api/admin/runtime/local-resources", {
		method: "POST",
		body: JSON.stringify({ path }),
	});
}

export function testRuntimeSystemOne(): Promise<SystemOneTestResultDto> {
	return requestJson("/api/admin/runtime/system-one/test", {
		method: "POST",
		body: "{}",
	});
}
