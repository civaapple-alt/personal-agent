/** Minimal 2-tool surface (`board_add` / `board_post`) and loopback HTTP bridge for P-1004-B Stage 2. */

import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
	hasBuiltinWriteTools,
	isPureReadOnlyPiTools,
	type ModelPoolResolveErrorCode,
	type ModelSelection,
	type OrgModelOverridePolicy,
	parseModelSelection,
	resolveUnifiedModelPool,
	type SelectableModel,
	type TaskRunActualModel,
} from "@pa/contracts";
import type { BoardModelPoolSettings } from "@pa/contracts/organization";
import type { UnifiedBoardMemberRecord, UnifiedBoardPostRecord, UnifiedRunStore } from "./run-state.ts";

export interface BoardAddArgs {
	profile: string;
	name: string;
	brief: string;
	model?: { provider: string; model: string; thinkingLevel?: string };
}

export interface BoardPostArgs {
	mentions: string[];
	message: string;
}

export interface UnifiedToolCallerContext {
	projectId: string;
	authorName: string;
	initiatorUserId: string;
	orgId?: string | null;
}

export interface UnifiedModelPolicy {
	pool: Pick<BoardModelPoolSettings, "models">;
	mainModel: ModelSelection;
	/** Optional org-level overrides keyed by profile name. */
	orgOverrides?: Record<string, OrgModelOverridePolicy>;
	catalog?: { models: readonly SelectableModel[] } | null;
}

export interface UnifiedBoardToolCallbacks {
	onMemberAdded?: (member: UnifiedBoardMemberRecord, post: UnifiedBoardPostRecord) => void;
	onPostCreated?: (post: UnifiedBoardPostRecord, wakeTargets: string[]) => void;
	onWorkerReady?: (info: {
		authorName: string;
		activeTools: string[];
		actualModel: TaskRunActualModel | null;
	}) => void;
}

export interface UnifiedBoardToolOptions {
	/** Stage 3 allows reviewer profiles (read,grep,find,ls,bash without edit/write) when true. */
	allowReviewerProfiles?: boolean;
	/** Stage 2-3 default false; Stage 4 enables builtin write profiles with workspace serial lock. */
	allowWriteProfiles?: boolean;
	/** Optional dynamic getter for model pool policy (enforces P-1004-C empty-pool Main fallback & non-empty whitelist). */
	getModelPolicy?: () => UnifiedModelPolicy | null;
}

const VALID_INSTANCE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function normalizeMentionTarget(raw: string): string {
	return raw.trim().replace(/^@+/, "");
}

export class UnifiedBoardToolError extends Error {
	readonly statusCode: number;
	readonly code?: ModelPoolResolveErrorCode | string;

	constructor(message: string, statusCode = 400, code?: ModelPoolResolveErrorCode | string) {
		super(message);
		this.name = "UnifiedBoardToolError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export class UnifiedBoardToolHandler {
	private readonly store: UnifiedRunStore;
	private readonly callbacks: UnifiedBoardToolCallbacks;
	private readonly allowReviewerProfiles: boolean;
	private readonly allowWriteProfiles: boolean;
	private readonly getModelPolicy?: () => UnifiedModelPolicy | null;

	constructor(
		store: UnifiedRunStore,
		callbacks: UnifiedBoardToolCallbacks = {},
		options: UnifiedBoardToolOptions = {},
	) {
		this.store = store;
		this.callbacks = callbacks;
		this.allowReviewerProfiles = options.allowReviewerProfiles ?? false;
		this.allowWriteProfiles = options.allowWriteProfiles ?? false;
		this.getModelPolicy = options.getModelPolicy;
	}

	private assertAuthorized(ctx: UnifiedToolCallerContext, mode: "read" | "execute"): void {
		const access = this.store.checkProjectAccess({
			projectId: ctx.projectId,
			userId: ctx.initiatorUserId,
			orgId: ctx.orgId,
			mode,
		});
		if (!access.allowed) {
			throw new UnifiedBoardToolError(access.reason, 403);
		}
	}

	boardAdd(
		ctx: UnifiedToolCallerContext,
		args: BoardAddArgs,
	): { member: UnifiedBoardMemberRecord; post: UnifiedBoardPostRecord } {
		this.assertAuthorized(ctx, "execute");
		if (ctx.authorName !== "main") {
			throw new UnifiedBoardToolError("仅 Main Agent 可调用 board_add 拉起协作者", 403);
		}

		const profileName = typeof args.profile === "string" ? args.profile.trim() : "";
		const instanceName = typeof args.name === "string" ? args.name.trim() : "";
		const brief = typeof args.brief === "string" ? args.brief.trim() : "";

		if (!profileName) throw new UnifiedBoardToolError("profile 不能为空");
		if (!instanceName) throw new UnifiedBoardToolError("name 不能为空");
		if (instanceName === "main" || instanceName === "all" || !VALID_INSTANCE_NAME_RE.test(instanceName)) {
			throw new UnifiedBoardToolError(`非法的公告板实例名：${instanceName}`);
		}
		if (!brief) throw new UnifiedBoardToolError("brief 不能为空");

		const profile = this.store.getAgentProfileByName(profileName);
		if (!profile || !profile.enabled) {
			throw new UnifiedBoardToolError(`未找到可用的 AgentProfile：${profileName}`, 404);
		}
		const isPureReadOnly = isPureReadOnlyPiTools(profile.tools);
		const isReviewerAllowed = this.allowReviewerProfiles && !hasBuiltinWriteTools(profile.tools);
		if (!this.allowWriteProfiles && !isPureReadOnly && !isReviewerAllowed) {
			throw new UnifiedBoardToolError(
				`阶段 2 仅开放纯只读 Profile（read,grep,find,ls），暂不允许拉起包含写入或命令工具的 ${profile.name}`,
				400,
			);
		}

		let spawnModel: ModelSelection | null = null;
		if (args.model !== undefined) {
			try {
				spawnModel = parseModelSelection(args.model);
			} catch (error) {
				throw new UnifiedBoardToolError(error instanceof Error ? error.message : String(error), 400);
			}
		}

		let assignedModel: ModelSelection | null = spawnModel ?? profile.modelPin;
		const modelPolicy = this.getModelPolicy?.() ?? null;
		if (modelPolicy) {
			const resolved = resolveUnifiedModelPool({
				pool: modelPolicy.pool,
				mainModel: modelPolicy.mainModel,
				orgOverride: modelPolicy.orgOverrides?.[profile.name] ?? null,
				spawnArg: spawnModel,
				profilePin: profile.modelPin,
				catalog: modelPolicy.catalog,
			});
			if (!resolved.ok) {
				throw new UnifiedBoardToolError(resolved.message, 400, resolved.code);
			}
			assignedModel = resolved.selection;
		}

		const result = this.store.addBoardMemberWithInitialPost({
			projectId: ctx.projectId,
			instanceName,
			profile,
			authorName: ctx.authorName,
			brief,
			assignedModel,
		});
		this.callbacks.onMemberAdded?.(result.member, result.post);
		return result;
	}

	boardPost(
		ctx: UnifiedToolCallerContext,
		args: BoardPostArgs,
	): { post: UnifiedBoardPostRecord; wakeTargets: string[]; ignoredSelfMention: boolean } {
		this.assertAuthorized(ctx, "execute");
		if (!Array.isArray(args.mentions) || args.mentions.length === 0) {
			throw new UnifiedBoardToolError("mentions 必须为非空数组");
		}
		const message = typeof args.message === "string" ? args.message.trim() : "";
		if (!message) throw new UnifiedBoardToolError("message 不能为空");

		const existingNames = new Set(this.store.listBoardMembers(ctx.projectId).map((m) => m.instanceName));
		existingNames.add("main");

		const normalizedMentions: string[] = [];
		const wakeTargets: string[] = [];
		let ignoredSelfMention = false;

		for (const rawTarget of args.mentions) {
			if (typeof rawTarget !== "string") {
				throw new UnifiedBoardToolError("mentions 元素必须为字符串");
			}
			const target = normalizeMentionTarget(rawTarget);
			if (!target) throw new UnifiedBoardToolError("mentions 包含空目标");
			if (target.toLowerCase() === "all") {
				throw new UnifiedBoardToolError("禁止使用 @all 广播唤醒");
			}
			if (!existingNames.has(target)) {
				throw new UnifiedBoardToolError(`公告板不存在目标成员：${target}`);
			}
			if (!normalizedMentions.includes(target)) {
				normalizedMentions.push(target);
			}
			if (target === ctx.authorName) {
				ignoredSelfMention = true;
				continue;
			}
			if (!wakeTargets.includes(target)) {
				wakeTargets.push(target);
			}
		}

		const post = this.store.appendBoardPost({
			projectId: ctx.projectId,
			authorName: ctx.authorName,
			mentions: normalizedMentions,
			message,
		});
		this.callbacks.onPostCreated?.(post, wakeTargets);
		return { post, wakeTargets, ignoredSelfMention };
	}

	reportReady(
		ctx: UnifiedToolCallerContext,
		activeTools: string[],
		actualModel: TaskRunActualModel | null = null,
	): { ok: true } {
		this.assertAuthorized(ctx, "read");
		this.callbacks.onWorkerReady?.({ authorName: ctx.authorName, activeTools, actualModel });
		return { ok: true };
	}
}

export interface UnifiedBoardBridgeHandle {
	url: string;
	token: string;
	close(): Promise<void>;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
	}
	const raw = Buffer.concat(chunks).toString("utf8");
	if (!raw.trim()) return {};
	return JSON.parse(raw) as unknown;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	const payload = JSON.stringify(body);
	res.statusCode = status;
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	res.setHeader("Content-Length", String(Buffer.byteLength(payload)));
	res.end(payload);
}

/**
 * Starts a minimal loopback HTTP bridge for `pi-extensions/unified-board/index.ts`.
 * Every request is authenticated with a per-bridge Bearer token and checked against live project ACL.
 */
export async function startUnifiedBoardBridge(input: {
	handler: UnifiedBoardToolHandler;
	resolveCaller: (token: string, req: IncomingMessage) => UnifiedToolCallerContext | null;
}): Promise<UnifiedBoardBridgeHandle> {
	const token = randomBytes(24).toString("hex");
	const server: Server = createServer(async (req, res) => {
		try {
			const auth = req.headers.authorization ?? "";
			if (auth !== `Bearer ${token}`) {
				sendJson(res, 401, { error: "Unauthorized" });
				return;
			}
			const ctx = input.resolveCaller(token, req);
			if (!ctx) {
				sendJson(res, 403, { error: "Forbidden" });
				return;
			}
			const urlPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
			const body = (await readJsonBody(req)) as Record<string, unknown>;

			if (req.method === "POST" && urlPath === "/board/add") {
				const result = input.handler.boardAdd(ctx, body as unknown as BoardAddArgs);
				sendJson(res, 200, result);
				return;
			}
			if (req.method === "POST" && urlPath === "/board/post") {
				const result = input.handler.boardPost(ctx, body as unknown as BoardPostArgs);
				sendJson(res, 200, result);
				return;
			}
			if (req.method === "POST" && urlPath === "/ready") {
				const activeTools = Array.isArray(body.activeTools) ? body.activeTools.map(String) : [];
				const rawModel =
					body.actualModel && typeof body.actualModel === "object"
						? (body.actualModel as Record<string, unknown>)
						: null;
				const actualModel: TaskRunActualModel | null =
					rawModel && typeof rawModel.provider === "string" && typeof rawModel.model === "string"
						? {
								provider: rawModel.provider,
								model: rawModel.model,
								...(typeof rawModel.thinkingLevel === "string"
									? { thinkingLevel: rawModel.thinkingLevel }
									: {}),
							}
						: null;
				const result = input.handler.reportReady(ctx, activeTools, actualModel);
				sendJson(res, 200, result);
				return;
			}
			sendJson(res, 404, { error: `Not found: ${urlPath}` });
		} catch (error) {
			if (error instanceof UnifiedBoardToolError) {
				sendJson(res, error.statusCode, { error: error.message });
				return;
			}
			const message = error instanceof Error ? error.message : String(error);
			sendJson(res, 500, { error: message });
		}
	});

	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const addr = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${addr.port}`,
		token,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.close((err) => (err ? reject(err) : resolve()));
			}),
	};
}
