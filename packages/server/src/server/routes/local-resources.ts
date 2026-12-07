import {
	defaultPiSkillsRoot,
	describeLocalMarketItem,
	describeResourceDirectory,
	disableLocalMarketItem,
	enableLocalMarketItem,
	installLocalResourceDirectory,
	listInstalledLocalMarkets,
} from "@pa/pi-rpc/local-resources";
import type { Hono } from "hono";
import { probePiCli } from "../../orchestrator/runtime/runtime-info.ts";
import { installPiPackage } from "../../rpc/pi-packages.ts";
import { HttpRequestError } from "../http.ts";
import { type ApiRouterEnv, parseJsonBody, requireSuperAdminMiddleware } from "../router.ts";
import { auditActorAction } from "./context.ts";

/** Register owner-only installation of a local Pi package, skill group, or Claude plugin directory. */
export function registerLocalResourceRoutes(app: Hono<ApiRouterEnv>): void {
	app.get("/api/admin/runtime/local-resources", requireSuperAdminMiddleware, (c) => {
		return c.json({ markets: listInstalledLocalMarkets(defaultPiSkillsRoot()) });
	});

	app.get("/api/admin/runtime/local-resources/detail", requireSuperAdminMiddleware, (c) => {
		const market = c.req.query("market")?.trim() ?? "";
		const item = c.req.query("item")?.trim() ?? "";
		const sourcePath = c.req.query("path")?.trim() ?? "";
		try {
			if (market && item) return c.json(describeLocalMarketItem(defaultPiSkillsRoot(), market, item));
			if (sourcePath) return c.json(describeResourceDirectory(sourcePath));
			throw new HttpRequestError(400, "请指定市场条目或本地目录。");
		} catch (error) {
			if (error instanceof HttpRequestError) throw error;
			throw new HttpRequestError(400, error instanceof Error ? error.message : String(error));
		}
	});

	app.delete("/api/admin/runtime/local-resources", requireSuperAdminMiddleware, async (c) => {
		const ctx = c.var.routeCtx;
		const actor = c.var.actor;
		const req = c.var.nodeReq!;
		const body = await parseJsonBody(c);
		const sourcePath = typeof body.path === "string" ? body.path.trim() : "";
		const item = typeof body.item === "string" ? body.item.trim() : "";
		if (!item) throw new HttpRequestError(400, "请指定要取消的插件。");
		try {
			const disabled = disableLocalMarketItem(defaultPiSkillsRoot(), sourcePath, item);
			auditActorAction(ctx, req, actor, {
				action: "admin.local_resource_disable",
				targetType: "runtime_extension",
				targetId: disabled.id,
				detail: { source: sourcePath },
			});
			return c.json(disabled);
		} catch (error) {
			if (error instanceof HttpRequestError) throw error;
			throw new HttpRequestError(400, error instanceof Error ? error.message : String(error));
		}
	});

	app.post("/api/admin/runtime/local-resources", requireSuperAdminMiddleware, async (c) => {
		const ctx = c.var.routeCtx;
		const actor = c.var.actor;
		const req = c.var.nodeReq!;
		const body = await parseJsonBody(c);
		const sourcePath = typeof body.path === "string" ? body.path.trim() : "";
		const item = typeof body.item === "string" ? body.item.trim() : "";
		try {
			if (item) {
				const enabled = enableLocalMarketItem(defaultPiSkillsRoot(), sourcePath, item);
				auditActorAction(ctx, req, actor, {
					action: "admin.local_resource_enable",
					targetType: "runtime_extension",
					targetId: enabled.id,
					detail: { source: sourcePath },
				});
				return c.json(enabled);
			}
			const result = await installLocalResourceDirectory({
				sourcePath,
				skillsRoot: defaultPiSkillsRoot(),
				installPiPackage: async (source) => {
					const probe = await (ctx.probePiCli ?? probePiCli)();
					if (!probe.available) {
						throw new HttpRequestError(502, probe.error || "未找到 pi 命令");
					}
					try {
						await installPiPackage(probe.executable, source);
					} catch (error) {
						const detail = error instanceof Error ? error.message : String(error);
						throw new HttpRequestError(502, `pi install 失败：${detail}`);
					}
				},
			});
			auditActorAction(ctx, req, actor, {
				action: "admin.local_resource_install",
				targetType: "runtime_extension",
				targetId: result.source,
				detail: { kind: result.kind, count: result.names.length },
			});
			return c.json(result);
		} catch (error) {
			if (error instanceof HttpRequestError) throw error;
			throw new HttpRequestError(400, error instanceof Error ? error.message : String(error));
		}
	});
}
