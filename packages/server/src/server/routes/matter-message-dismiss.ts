import type { Hono } from "hono";
import { canAccessMatter, canManageOrganization } from "../acl.ts";
import { isSuperAdminActor, requireActiveActor } from "../auth.ts";
import { HttpRequestError } from "../http.ts";
import type { ApiRouterEnv } from "../router.ts";

/** Register the AI request dismissal route for matter messages. */
export function registerMatterMessageDismissRoute(app: Hono<ApiRouterEnv>): void {
	app.post("/api/matters/:matterId/messages/:messageId/dismiss-ai", (c) => {
		const { store, broadcast } = c.var.routeCtx;
		const res = c.var.nodeRes!;
		const actor = c.var.actor;
		if (!requireActiveActor(res, actor)) return c.body(null);
		const matterId = c.req.param("matterId");
		const messageId = c.req.param("messageId");
		const matter = store.getMatter(matterId);
		if (!matter) {
			throw new HttpRequestError(404, `Matter not found: ${matterId}`);
		}
		if (!canAccessMatter(store, actor, matter)) {
			throw new HttpRequestError(403, "无权访问该事项");
		}
		if (
			!isSuperAdminActor(actor) &&
			!(actor.authKind === "session" && canManageOrganization(store, actor, matter.orgId))
		) {
			throw new HttpRequestError(403, "仅所有者或组织管理员可忽略 AI 提请");
		}
		const targetMsg = store.getMessage(messageId);
		if (!targetMsg || targetMsg.matterId !== matterId) {
			throw new HttpRequestError(404, `Message not found: ${messageId}`);
		}
		const updatedMsg = store.transitionAiRequest(messageId, "dismissed", {
			dismissedById: actor.collaborator.id,
			dismissedByName: actor.collaborator.name,
			dismissedAt: new Date().toISOString(),
		});
		if (!updatedMsg) {
			throw new HttpRequestError(409, "Only a pending AI request can be dismissed");
		}
		broadcast("matter_message", { matterId, message: updatedMsg, matter }, { matterId });
		return c.json({ ok: true, message: updatedMsg });
	});
}
