import { describeBoardModelPool, findBoardModelEntry, projectPickerChoices } from "@pa/contracts/board-model-pool";
import type { Hono } from "hono";
import { parseModelSelection } from "../../rpc/model-selection.ts";
import { HttpRequestError } from "../http.ts";
import type { ApiRouterEnv } from "../router.ts";
import type { ServerRouteContext } from "./context.ts";

/**
 * Trust boundary for every explicit model choice. `reason` names the only two paths allowed to skip the
 *非空 pool filter: managing the pool itself and resolving a level for an already-saved selection.
 */
export async function validateModelSelection(
	ctx: ServerRouteContext,
	value: unknown,
	options: { reason?: "manage-pool" | "level-probe" } = {},
) {
	let selection: ReturnType<typeof parseModelSelection>;
	try {
		selection = parseModelSelection(value);
	} catch (error) {
		throw new HttpRequestError(400, error instanceof Error ? error.message : String(error));
	}
	if (!selection) return null;
	const { models } = await ctx.getPiModels().catch((error: unknown) => {
		const detail = error instanceof Error && error.message.trim() ? error.message.trim() : null;
		throw new HttpRequestError(
			503,
			detail
				? `读取 Pi 模型失败：${detail}`
				: "读取 Pi 模型失败，请检查服务账号是否安装并配置了 Pi",
		);
	});
	const model = models.find((item) => item.provider === selection.provider && item.model === selection.model);
	if (!model) throw new HttpRequestError(400, "当前 Pi 账号未提供此模型，请先在 Pi 中配置供应商");
	if (selection.thinkingLevel && !model.thinkingLevels.includes(selection.thinkingLevel)) {
		throw new HttpRequestError(400, "该模型不支持选定的思考等级");
	}
	// A non-empty pool filters every new explicit choice, independently of Board auto-configuration.
	const pool = ctx.store.getPlatformSettings().boardModelPool;
	if (!options.reason && pool.models.length > 0 && !findBoardModelEntry(pool, selection)) {
		throw new HttpRequestError(
			400,
			`该供应商 / 模型 / 思考等级组合不在常用模型池内（模型本身可能存在，但等级组合未被允许）。可用范围：${describeBoardModelPool(pool)}`,
		);
	}
	return selection;
}

/** Register runtime model catalog and default selection routes. */
export function registerModelSettingsRoutes(app: Hono<ApiRouterEnv>): void {
	app.get("/api/models", async (c) => {
		const ctx = c.var.routeCtx;
		const provider = c.req.query("provider");
		const model = c.req.query("model");
		const selection =
			provider !== undefined || model !== undefined
				? await validateModelSelection(
						ctx,
						{ provider: provider ?? null, model: model ?? null },
						{ reason: "level-probe" },
					)
				: null;
		const catalog = await ctx.getPiModels(selection ?? undefined).catch((error: unknown) => {
			const detail = error instanceof Error && error.message.trim() ? error.message.trim() : null;
			throw new HttpRequestError(
				503,
				detail
					? `读取 Pi 模型失败：${detail}`
					: "读取 Pi 模型失败，请检查服务账号是否安装并配置了 Pi",
			);
		});
		if (selection) {
			const effective = catalog.defaultModel;
			return c.json({
				defaultModel:
					effective?.provider === selection.provider && effective.model === selection.model ? effective : null,
			});
		}
		const settings = ctx.store.getPlatformSettings();
		return c.json({
			...catalog,
			platformDefault: settings.defaultModelSelection,
			// Normal pickers only offer these; the full `models` catalogue stays for the admin add flow and
			// thinking-level lookups.
			choices: projectPickerChoices({ catalog, pool: settings.boardModelPool }),
		});
	});
}
