import { createServer, type Server } from "node:http";
import { resolve, sep } from "node:path";
import type { ModelSelection, PiModelCatalog } from "@pa/contracts/model-selection";
import type { PiNativeSkillDto } from "@pa/contracts/skill-trust";
import {
	type PiNativeCommandDto,
	readPiDiscoveredCommands,
	readPiDiscoveredSkills,
	readPiModelCatalog,
} from "@pa/pi-rpc";
import { resolveRepoAssetPath } from "../build-support.ts";
import { type InstalledPiWebAccess, installPiWebAccess } from "../extensions/web-access/package.ts";
import {
	type LocalPiResourcesPolicy,
	normalizeLocalPiResourcesPolicy,
	type PiCliProbeResult,
	probePiCli,
	type ServerRuntimeConfig,
} from "../orchestrator/runtime/runtime-info.ts";
import { UnifiedChatRuntime, type UnifiedChatRuntimeOptions } from "../orchestrator/unified/unified-runtime.ts";
import { type PersonalAgentStore, WorkspaceMutationError } from "../storage/repositories.ts";
import { canActorAccessUpload } from "./acl.ts";
import { isLoopbackAddress, type RequestActor, requireActiveActor, resolveRequestActor } from "./auth.ts";
import type { DialogBroker } from "./dialog-broker.ts";
import { HttpRequestError, isAllowedMutatingOrigin, sendError, serveStaticAsset } from "./http.ts";
import type { PreviewManager } from "./preview-manager.ts";
import { createApiRouter, dispatchHonoRequest, requireAuthMiddleware } from "./router.ts";
import { registerAdminRoutes, registerPublicAuthRoutes } from "./routes/admin-auth.ts";
import { registerBootstrapAndCollaboratorRoutes } from "./routes/auth-collaborators.ts";
import type { ServerRouteContext } from "./routes/context.ts";
import { registerDeliverableOrgPreviewRoutes } from "./routes/deliverables-orgs.ts";
import { registerLocalResourceRoutes } from "./routes/local-resources.ts";
import { registerModelSettingsRoutes } from "./routes/model-settings.ts";
import { registerSkillTrustRoutes } from "./routes/skill-trust.ts";
import { registerSpaceRoutes } from "./routes/spaces.ts";
import { registerUnifiedRoutes } from "./routes/unified.ts";
import { registerWebAccessRoutes } from "./routes/web-access.ts";
import { registerWorkspaceFolderRoutes } from "./routes/workspace-folders.ts";
import { createSseHub, type SseBroadcastFn } from "./sse.ts";
import { handleUploadGet } from "./uploads.ts";

export interface PersonalAgentServerOptions {
	store: PersonalAgentStore;
	previewManager: PreviewManager;
	dialogBroker: DialogBroker;
	webDistDir?: string;
	skillsDir?: string;
	uploadsDir?: string;
	requireAuth?: boolean;
	inheritLocalPiResources?: boolean | LocalPiResourcesPolicy;
	defaultWorkspacesRoot?: string;
	dataDir?: string;
	probePiCli?: () => Promise<PiCliProbeResult>;
	readPiNativeSkills?: (options: { inheritLocalPiResources: boolean }) => Promise<PiNativeSkillDto[]>;
	readPiNativeCommands?: (options: { inheritLocalPiResources: boolean }) => Promise<PiNativeCommandDto[]>;
	getPiModels?: (selection?: ModelSelection) => Promise<PiModelCatalog>;
	defaultCwd?: string;
	unifiedExecutorFactory?: UnifiedChatRuntimeOptions["executorFactory"];
	runtimeMeta?: Pick<ServerRuntimeConfig, "host" | "port" | "dbPath">;
}

/** Create the single-track 0.10.1 HTTP + SSE server backing the Personal Agent workbench UI. */
export function createPersonalAgentServer(options: PersonalAgentServerOptions): {
	server: Server;
	broadcast: SseBroadcastFn;
} {
	const { store, previewManager, dialogBroker, webDistDir, uploadsDir } = options;
	const skillsDir = options.skillsDir ?? (options.dataDir ? resolve(options.dataDir, "skills") : undefined);
	const sse = createSseHub(store);
	const memoryUploads = new Map<string, { buffer: Buffer; mimeType: string }>();
	let webAccessInstallation: Promise<InstalledPiWebAccess> | undefined;
	let packageInstallTail = Promise.resolve();
	const probeRuntimePi = options.probePiCli ?? probePiCli;

	function queuePiInstall<T>(install: (executable: string) => Promise<T>): Promise<T> {
		const result = packageInstallTail.then(async () => {
			const pi = await probeRuntimePi();
			if (!pi.available) throw new HttpRequestError(503, "Pi CLI 不可用，请查看服务启动日志");
			return install(pi.executable);
		});
		packageInstallTail = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	const offDialog = dialogBroker.onEvent((evt) => {
		if (evt.type === "dialog_requested") {
			sse.broadcast("dialog_requested", evt);
		} else {
			sse.broadcast("dialog_resolved", evt);
		}
	});

	const localPiResourcesPolicy = normalizeLocalPiResourcesPolicy(options.inheritLocalPiResources);
	const inheritsLocalPiResources = (actor?: RequestActor) => {
		if (localPiResourcesPolicy === "always") return true;
		if (localPiResourcesPolicy === "off") return false;
		const address = server.address();
		return (
			!options.requireAuth &&
			address !== null &&
			typeof address !== "string" &&
			isLoopbackAddress(address.address) &&
			(!actor || actor.authKind === "loopback")
		);
	};

	const piSkillsCache = new Map<boolean, { expiresAt: number; skills: PiNativeSkillDto[] }>();
	const readPiNativeSkills = async (opts: { inheritLocalPiResources: boolean; refresh?: boolean }) => {
		const now = Date.now();
		const cached = piSkillsCache.get(opts.inheritLocalPiResources);
		if (!opts.refresh && cached && cached.expiresAt > now) {
			return cached.skills;
		}
		const workflowSkillsDir = resolveRepoAssetPath("pa-extensions/workflow/skills");
		const selfInspectSkillsDir = resolveRepoAssetPath("pa-extensions/self-inspect/skills");
		const portableSkillsDir = resolveRepoAssetPath("pi-extensions/skills");
		const loader =
			options.readPiNativeSkills ??
			(async (o: { inheritLocalPiResources: boolean }) => {
				const raw = await readPiDiscoveredSkills({
					inheritLocalPiResources: o.inheritLocalPiResources,
					extraSkillPaths: [workflowSkillsDir, selfInspectSkillsDir, portableSkillsDir],
				});
				return raw.map((item) => {
					const fullPath = item.filePath ? resolve(item.filePath) : "";
					if (fullPath.startsWith(`${workflowSkillsDir}${sep}`)) {
						return { ...item, source: "pa-builtin:workflow", origin: "package" };
					}
					if (fullPath.startsWith(`${selfInspectSkillsDir}${sep}`)) {
						return { ...item, source: "pa-builtin:self-inspect", origin: "package" };
					}
					if (fullPath.startsWith(`${portableSkillsDir}${sep}`)) {
						return { ...item, source: "pa-builtin:skills", origin: "package" };
					}
					return item;
				});
			});
		const skills = await loader({ inheritLocalPiResources: opts.inheritLocalPiResources });
		piSkillsCache.set(opts.inheritLocalPiResources, { expiresAt: now + 30_000, skills });
		return skills;
	};

	const piCommandsCache = new Map<boolean, { expiresAt: number; commands: PiNativeCommandDto[] }>();
	const readPiNativeCommands = async (opts: {
		inheritLocalPiResources: boolean;
		refresh?: boolean;
		cwd?: string;
		extraSkillPaths?: string[];
		approveProjectResources?: boolean;
	}) => {
		const now = Date.now();
		const cached = piCommandsCache.get(opts.inheritLocalPiResources);
		if (!opts.cwd && !opts.refresh && cached && cached.expiresAt > now) {
			return cached.commands;
		}
		const workflowSkillsDir = resolveRepoAssetPath("pa-extensions/workflow/skills");
		const selfInspectSkillsDir = resolveRepoAssetPath("pa-extensions/self-inspect/skills");
		const portableSkillsDir = resolveRepoAssetPath("pi-extensions/skills");
		const loader =
			options.readPiNativeCommands ??
			(async (o: {
				inheritLocalPiResources: boolean;
				cwd?: string;
				extraSkillPaths?: string[];
				approveProjectResources?: boolean;
			}) =>
				readPiDiscoveredCommands({
					inheritLocalPiResources: o.inheritLocalPiResources,
					extraSkillPaths: [
						workflowSkillsDir,
						selfInspectSkillsDir,
						portableSkillsDir,
						...(o.extraSkillPaths ?? []),
					],
					cwd: o.cwd,
					approveProjectResources: o.approveProjectResources,
				}));
		const commands = await loader(opts);
		if (!opts.cwd) piCommandsCache.set(opts.inheritLocalPiResources, { expiresAt: now + 30_000, commands });
		return commands;
	};

	// Never fall back to defaultWorkspacesRoot: managed `.env` keys (web search etc.) resolve via defaultCwd.
	const defaultCwd = options.defaultCwd ?? process.cwd();
	const getPiModels =
		options.getPiModels ?? ((selection?: ModelSelection) => readPiModelCatalog(defaultCwd, selection));

	const unifiedRuntime = new UnifiedChatRuntime({
		store,
		broadcast: sse.broadcast,
		dialogBroker,
		defaultCwd,
		sessionsDir: options.dataDir ? resolve(options.dataDir, "unified-sessions") : undefined,
		inheritLocalPiResources: () => inheritsLocalPiResources(),
		executorFactory: options.unifiedExecutorFactory,
	});

	const routeCtx: ServerRouteContext = {
		store,
		previewManager,
		dialogBroker,
		probePiCli: probeRuntimePi,
		readPiNativeSkills,
		readPiNativeCommands,
		getPiModels,
		defaultCwd,
		unifiedRuntime,
		installWebAccess: () => {
			webAccessInstallation ??= queuePiInstall(installPiWebAccess).finally(() => {
				webAccessInstallation = undefined;
			});
			return webAccessInstallation;
		},
		getServerRuntimeConfig: () => {
			const addr = server.address();
			const listeningPort = addr && typeof addr !== "string" ? addr.port : undefined;
			return {
				host: options.runtimeMeta?.host,
				port: listeningPort ?? options.runtimeMeta?.port,
				dbPath: options.runtimeMeta?.dbPath,
				uploadsDir,
				webDistDir,
				requireAuth: Boolean(options.requireAuth),
				inheritLocalPiResources: inheritsLocalPiResources(),
				localPiResourcesPolicy,
			};
		},
		skillsDir,
		uploadsDir,
		memoryUploads,
		broadcast: sse.broadcast,
		revokeTokenSessions: sse.revokeTokenSessions,
		closeAccountSession: sse.closeAccountSession,
		requireAuth: Boolean(options.requireAuth),
		defaultWorkspacesRoot: options.defaultWorkspacesRoot,
		dataDir: options.dataDir,
	};

	const publicApiRouter = createApiRouter();
	registerPublicAuthRoutes(publicApiRouter);

	const apiRouter = createApiRouter();
	apiRouter.use("/api/*", requireAuthMiddleware);
	registerModelSettingsRoutes(apiRouter);
	registerWebAccessRoutes(apiRouter);
	registerLocalResourceRoutes(apiRouter);
	registerAdminRoutes(apiRouter);
	registerBootstrapAndCollaboratorRoutes(apiRouter);
	registerSpaceRoutes(apiRouter);
	registerWorkspaceFolderRoutes(apiRouter);
	registerDeliverableOrgPreviewRoutes(apiRouter);
	registerSkillTrustRoutes(apiRouter);
	registerUnifiedRoutes(apiRouter);

	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const method = req.method ?? "GET";
		const pathname = url.pathname;

		try {
			if (pathname.startsWith("/api/") && !isAllowedMutatingOrigin(req)) {
				sendError(res, 403, "跨站写请求已被拦截");
				return;
			}
			const requireAuth = Boolean(options.requireAuth);
			const actor = resolveRequestActor(req, store, requireAuth);

			if (
				pathname.startsWith("/api/") &&
				actor?.tokenScope === "read" &&
				method !== "GET" &&
				method !== "HEAD" &&
				method !== "OPTIONS"
			) {
				sendError(res, 403, "该只读访问令牌不支持修改操作");
				return;
			}

			if (
				pathname.startsWith("/api/") &&
				(await dispatchHonoRequest(publicApiRouter, req, res, {
					routeCtx,
					actor,
					requireAuth,
				}))
			) {
				return;
			}

			if (pathname.startsWith("/api/") && !actor) {
				sendError(res, 401, "未认证，请登录或通过有效邀请进入工作台");
				return;
			}
			if (pathname.startsWith("/api/") && !requireActiveActor(res, actor)) {
				return;
			}
			if (method === "GET" && pathname === "/api/events") {
				sse.handleEventsStream(res, actor);
				return;
			}

			const uploadMatch = pathname.match(/^\/api\/uploads\/([a-zA-Z0-9._-]+)$/);
			if (method === "GET" && uploadMatch) {
				const filename = uploadMatch[1]!;
				if (!canActorAccessUpload(store, actor, filename)) {
					sendError(res, 403, "无权访问该附件");
					return;
				}
				await handleUploadGet(res, filename, uploadsDir, memoryUploads);
				return;
			}

			if (
				pathname.startsWith("/api/") &&
				(await dispatchHonoRequest(apiRouter, req, res, {
					routeCtx,
					actor,
					requireAuth,
				}))
			) {
				return;
			}

			const documentTitle = requireAuth ? "Personal Agent · 团队版" : "Personal Agent · 个人版";
			if (method === "GET" && (await serveStaticAsset(res, pathname, webDistDir, { documentTitle }))) {
				return;
			}

			sendError(res, 404, `Not found: ${method} ${pathname}`);
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			const statusCode =
				error instanceof HttpRequestError || error instanceof WorkspaceMutationError ? error.statusCode : 500;
			sendError(res, statusCode, message);
		}
	});

	server.once("close", () => {
		offDialog();
		unifiedRuntime.closeAll();
		dialogBroker.cancelAll();
		sse.closeAll();
	});

	return { server, broadcast: sse.broadcast };
}
