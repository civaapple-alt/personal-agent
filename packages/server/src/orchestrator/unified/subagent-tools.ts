/**
 * Pure-async subagent delegation tools (`define_subagent`, `invoke_subagent`, `report_artifacts`)
 * replacing legacy `board_add` / `board_post` for P-1010 S2.
 */

import { randomUUID } from "node:crypto";
import {
	type AgentProfileDto,
	BUILTIN_AGENT_PROFILES,
	hasBuiltinWriteTools,
	isPureReadOnlyPiTools,
	type ModelPoolResolveErrorCode,
	type ModelSelection,
	normalizePiTools,
	type OrgModelOverridePolicy,
	parseModelSelection,
	resolveUnifiedModelPool,
	type SelectableModel,
	TASK_RUN_ARTIFACT_KINDS,
	type TaskRunActualModel,
	type TaskRunArtifactDto,
	type TaskRunArtifactKind,
} from "@pa/contracts";
import type { BoardModelPoolSettings } from "@pa/contracts/organization";
import { defaultPiSkillsRoot, type PluginAgentRole, resolveEnabledPluginAgent } from "@pa/pi-rpc/local-resources";
import { validateExistingMemberModelForRewake } from "./existing-member-model.ts";
import type { UnifiedBoardMemberRecord, UnifiedRunStore, UnifiedTaskRunRecord } from "./run-state.ts";

export interface DefineSubagentArgs {
	name: string;
	description?: string;
	tools: string[];
	systemPrompt?: string;
	model?: { provider: string; model: string; thinkingLevel?: string };
}

export interface InvokeSubagentArgs {
	profile: string;
	instanceName: string;
	title: string;
	task: string;
	/** Required when `profile` is a plugin agent. Ignored for a saved AgentProfile. */
	tools?: string[];
	model?: { provider: string; model: string; thinkingLevel?: string };
}

export interface ReportArtifactsArgs {
	artifacts: Array<{
		kind?: string;
		label?: string;
		path?: string | null;
		docId?: string | null;
		url?: string | null;
	}>;
}

export interface SubagentToolCallerContext {
	/** Project id for full board delegation; null = lightweight ephemeral specialist on a personal/repo chat. */
	projectId: string | null;
	/** Required when `projectId` is null (ephemeral specialist runs live on this Main chat). */
	chatId?: string | null;
	authorName: string;
	initiatorUserId: string;
	orgId?: string | null;
	activeRunId?: string | null;
}

export interface SubagentModelPolicy {
	pool: Pick<BoardModelPoolSettings, "models">;
	mainModel: ModelSelection;
	orgOverrides?: Record<string, OrgModelOverridePolicy>;
	catalog?: { models: readonly SelectableModel[] } | null;
}

export interface SubagentInvokeResult {
	runId: string;
	instanceName: string;
	status: "running" | "queued";
}

export interface SubagentToolCallbacks {
	onTaskDispatched?: (info: {
		member: UnifiedBoardMemberRecord;
		run: UnifiedTaskRunRecord;
		title: string;
		task: string;
		dispatchedSeq: number;
	}) => "running" | "queued";
	/** Fired for non-Project lightweight specialists (no board member / event seq). */
	onEphemeralSpecialistDispatched?: (info: {
		run: UnifiedTaskRunRecord;
		title: string;
		task: string;
		profileName: string;
	}) => "running" | "queued";
	onArtifactsReported?: (runId: string, artifacts: TaskRunArtifactDto[]) => void;
	onWorkerReady?: (info: {
		authorName: string;
		activeTools: string[];
		actualModel: TaskRunActualModel | null;
	}) => void;
}

export interface SubagentToolOptions {
	allowReviewerProfiles?: boolean;
	allowWriteProfiles?: boolean;
	getModelPolicy?: () => SubagentModelPolicy | null;
	resolveSessionFile?: (projectId: string | null, instanceName: string) => string | null;
	/** Defaults to enabled `pa-local` copies. Tests pass a temp skills root. */
	resolvePluginAgent?: (name: string) => PluginAgentRole | null;
	/** Profiles read from `.pi/agents` and `.pa/agents`. A stored row with the same name wins. */
	fileProfiles?: readonly AgentProfileDto[];
}

const VALID_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function pluginDispatchTools(raw: unknown): string[] {
	if (!Array.isArray(raw)) {
		throw new SubagentToolError("派发插件角色时必须指定这次使用的 Pi 工具");
	}
	const tools = normalizePiTools(raw.filter((item): item is string => typeof item === "string"));
	if (tools.length === 0) {
		throw new SubagentToolError("派发插件角色时必须指定这次使用的 Pi 工具");
	}
	for (const tool of tools) {
		if (FORBIDDEN_SUBAGENT_TOOLS.has(tool)) {
			throw new SubagentToolError(`插件角色不能使用工具：${tool}`);
		}
	}
	return tools;
}
const BUILTIN_NAMES = new Set<string>(BUILTIN_AGENT_PROFILES.map((p) => p.name));
const FORBIDDEN_SUBAGENT_TOOLS = new Set(["*", "board_add", "board_post", "define_subagent", "invoke_subagent"]);
const VALID_ARTIFACT_KINDS = new Set<string>(TASK_RUN_ARTIFACT_KINDS);

export class SubagentToolError extends Error {
	readonly statusCode: number;
	readonly code?: ModelPoolResolveErrorCode | string;

	constructor(message: string, statusCode = 400, code?: ModelPoolResolveErrorCode | string) {
		super(message);
		this.name = "SubagentToolError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export class SubagentToolHandler {
	private readonly store: UnifiedRunStore;
	private readonly callbacks: SubagentToolCallbacks;
	private readonly allowReviewerProfiles: boolean;
	private readonly allowWriteProfiles: boolean;
	private readonly getModelPolicy?: () => SubagentModelPolicy | null;
	private readonly resolveSessionFile?: (projectId: string | null, instanceName: string) => string | null;
	private readonly resolvePluginAgent: (name: string) => PluginAgentRole | null;
	private readonly fileProfiles: readonly AgentProfileDto[];

	constructor(store: UnifiedRunStore, callbacks: SubagentToolCallbacks = {}, options: SubagentToolOptions = {}) {
		this.store = store;
		this.callbacks = callbacks;
		this.allowReviewerProfiles = options.allowReviewerProfiles ?? true;
		this.allowWriteProfiles = options.allowWriteProfiles ?? true;
		this.getModelPolicy = options.getModelPolicy;
		this.resolveSessionFile = options.resolveSessionFile;
		this.resolvePluginAgent =
			options.resolvePluginAgent ?? ((name) => resolveEnabledPluginAgent(defaultPiSkillsRoot(), name));
		this.fileProfiles = options.fileProfiles ?? [];
	}

	private assertAuthorized(ctx: SubagentToolCallerContext, mode: "read" | "execute"): void {
		if (!ctx.projectId) {
			// Personal/repo chat: caller is already ACL'd at the HTTP turn boundary.
			return;
		}
		const access = this.store.checkProjectAccess({
			projectId: ctx.projectId,
			userId: ctx.initiatorUserId,
			orgId: ctx.orgId,
			mode,
		});
		if (!access.allowed) {
			throw new SubagentToolError(access.reason, 403);
		}
	}

	/** Dynamically defines a custom subagent AgentProfile for this project/org (Main Agent only). */
	defineSubagent(
		ctx: SubagentToolCallerContext,
		args: DefineSubagentArgs,
	): { profile: { id: string; name: string; tools: string[] } } {
		this.assertAuthorized(ctx, "execute");
		if (ctx.authorName !== "main") {
			throw new SubagentToolError("仅 Main Agent 可调用 define_subagent 定义子代理 Profile", 403);
		}

		const name = typeof args.name === "string" ? args.name.trim() : "";
		if (!name || name === "main" || name === "all" || !VALID_NAME_RE.test(name)) {
			throw new SubagentToolError(`非法的子代理 Profile 名称：${name || "(empty)"}`, 400);
		}
		if (BUILTIN_NAMES.has(name)) {
			throw new SubagentToolError(`不能覆盖内置 Profile：${name}`, 400);
		}

		const rawTools = Array.isArray(args.tools) ? args.tools : [];
		const tools = Array.from(
			new Set(
				rawTools
					.filter((t): t is string => typeof t === "string")
					.map((t) => t.trim())
					.filter(Boolean),
			),
		);
		if (tools.length === 0) {
			throw new SubagentToolError("define_subagent 必须提供非空 tools 白名单", 400);
		}
		for (const tool of tools) {
			if (FORBIDDEN_SUBAGENT_TOOLS.has(tool)) {
				throw new SubagentToolError(`子代理 tools 白名单禁止包含：${tool}`, 400);
			}
		}

		let modelPin: ModelSelection | null = null;
		if (args.model !== undefined) {
			try {
				modelPin = parseModelSelection(args.model);
			} catch (error) {
				throw new SubagentToolError(error instanceof Error ? error.message : String(error), 400);
			}
		}

		const modelPolicy = this.getModelPolicy?.() ?? null;
		if (modelPolicy && modelPin) {
			const resolved = resolveUnifiedModelPool({
				pool: modelPolicy.pool,
				mainModel: modelPolicy.mainModel,
				profilePin: modelPin,
				spawnArg: modelPin,
				catalog: modelPolicy.catalog,
			});
			if (!resolved.ok) {
				throw new SubagentToolError(resolved.message, 400, resolved.code);
			}
			modelPin = resolved.selection;
		}

		const now = new Date().toISOString();
		const description = typeof args.description === "string" ? args.description.trim() : "";
		const systemPrompt = typeof args.systemPrompt === "string" ? args.systemPrompt.trim() : "";
		const existing = this.store.getAgentProfileByName(name);
		const profileId = existing ? existing.id : `prof_${randomUUID()}`;

		if (existing) {
			this.store.db
				.prepare(
					`UPDATE agent_profiles
					 SET description = ?, tools_json = ?, model_pin_json = ?, system_prompt = ?, enabled = 1, updated_at = ?
					 WHERE id = ?`,
				)
				.run(
					description,
					JSON.stringify(tools),
					modelPin ? JSON.stringify(modelPin) : null,
					systemPrompt,
					now,
					profileId,
				);
		} else {
			const scope = ctx.orgId ? "org" : "personal";
			this.store.db
				.prepare(
					`INSERT INTO agent_profiles (
						id, name, description, scope, org_id, owner_user_id,
						tools_json, model_pin_json, skills_json, user_invocable,
						inherit_project_context, system_prompt, enabled, source, created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, 0, ?, 1, 'custom', ?, ?)`,
				)
				.run(
					profileId,
					name,
					description,
					scope,
					scope === "org" ? (ctx.orgId ?? null) : null,
					scope === "personal" ? ctx.initiatorUserId : null,
					JSON.stringify(tools),
					modelPin ? JSON.stringify(modelPin) : null,
					systemPrompt,
					now,
					now,
				);
		}

		return { profile: { id: profileId, name, tools } };
	}

	/**
	 * Pure-async subagent invocation (Main Agent only).
	 * Never blocks waiting for completion; returns immediately with `{ runId, instanceName, status }`.
	 */
	invokeSubagent(ctx: SubagentToolCallerContext, args: InvokeSubagentArgs): SubagentInvokeResult {
		this.assertAuthorized(ctx, "execute");
		if (ctx.authorName !== "main") {
			throw new SubagentToolError("仅 Main Agent 可调用 invoke_subagent 派发任务（星型路由禁止子间派工）", 403);
		}

		const profileName = typeof args.profile === "string" ? args.profile.trim() : "";
		const instanceName = typeof args.instanceName === "string" ? args.instanceName.trim() : "";
		const title = typeof args.title === "string" ? args.title.trim() : "";
		const task = typeof args.task === "string" ? args.task.trim() : "";

		if (!profileName) throw new SubagentToolError("profile 不能为空");
		if (!instanceName || instanceName === "main" || instanceName === "all" || !VALID_NAME_RE.test(instanceName)) {
			throw new SubagentToolError(`非法的子代理实例名：${instanceName || "(empty)"}`);
		}
		if (!title) throw new SubagentToolError("title 不能为空");
		if (!task) throw new SubagentToolError("task 不能为空");

		const stored = this.store.getAgentProfileByName(profileName);
		if (stored && !stored.enabled) {
			throw new SubagentToolError(`未找到可用的 AgentProfile：${profileName}`, 404);
		}
		const fileProfile = stored ? null : (this.fileProfiles.find((profile) => profile.name === profileName) ?? null);
		const saved = stored ?? fileProfile;
		const plugin = saved ? null : this.resolvePluginAgent(profileName);
		if (!saved && !plugin) {
			throw new SubagentToolError(`未找到可用的 AgentProfile：${profileName}`, 404);
		}
		const dispatchTools = saved ? [...saved.tools] : pluginDispatchTools(args.tools);
		const isPureReadOnly = isPureReadOnlyPiTools(dispatchTools);
		const isReviewerAllowed = this.allowReviewerProfiles && !hasBuiltinWriteTools(dispatchTools);
		if (!this.allowWriteProfiles && !isPureReadOnly && !isReviewerAllowed) {
			throw new SubagentToolError(`当前配置未开放包含写入工具的 Profile：${profileName}`, 400);
		}
		const modelPin = saved?.modelPin ?? null;
		const profileId = stored?.id ?? null;
		const rolePrompt = fileProfile?.systemPrompt ?? plugin?.systemPrompt;
		const roleDescription = (saved?.description || plugin?.description || "").trim();

		let spawnModel: ModelSelection | null = null;
		if (args.model !== undefined) {
			try {
				spawnModel = parseModelSelection(args.model);
			} catch (error) {
				throw new SubagentToolError(error instanceof Error ? error.message : String(error), 400);
			}
		}

		// Lightweight non-Project specialist (same Main chat, read-only UI tabs).
		if (!ctx.projectId) {
			const chatId = ctx.chatId?.trim() || "";
			if (!chatId) {
				throw new SubagentToolError("轻量派工缺少 chatId", 400);
			}
			let assignedModel: ModelSelection | null = spawnModel ?? modelPin;
			const modelPolicy = this.getModelPolicy?.() ?? null;
			if (modelPolicy) {
				const resolved = resolveUnifiedModelPool({
					pool: modelPolicy.pool,
					mainModel: modelPolicy.mainModel,
					profilePin: modelPin,
					orgOverride: modelPolicy.orgOverrides?.[profileName],
					spawnArg: spawnModel,
					catalog: modelPolicy.catalog,
				});
				if (!resolved.ok) {
					throw new SubagentToolError(resolved.message, 400, resolved.code);
				}
				assignedModel = resolved.selection;
			}
			const sessionFile = this.resolveSessionFile?.(null, instanceName) ?? null;
			const dispatched = this.store.dispatchEphemeralSpecialist({
				chatId,
				instanceName,
				profileId,
				tools: dispatchTools,
				assignedModel,
				ownerUserId: ctx.initiatorUserId,
				piSessionFile: sessionFile,
				parentRunId: ctx.activeRunId ?? null,
				title,
				task,
				rolePrompt,
				roleDescription,
			});
			const status =
				this.callbacks.onEphemeralSpecialistDispatched?.({
					run: dispatched.run,
					title,
					task: dispatched.task,
					profileName,
				}) ?? "queued";
			return { runId: dispatched.run.id, instanceName, status };
		}

		const existingMember = this.store.getBoardMember(ctx.projectId, instanceName);
		let assignedModel: ModelSelection | null = null;
		const modelPolicy = this.getModelPolicy?.() ?? null;

		if (existingMember) {
			if (modelPolicy && existingMember.assignedModel) {
				const check = validateExistingMemberModelForRewake({
					assignedModel: existingMember.assignedModel,
					pool: modelPolicy.pool,
					mainModel: modelPolicy.mainModel,
				});
				if (!check.ok) {
					throw new SubagentToolError(check.message, 400, check.code);
				}
				assignedModel = check.selection;
			} else {
				assignedModel = existingMember.assignedModel;
			}
		} else {
			assignedModel = spawnModel ?? modelPin;
			if (modelPolicy) {
				const resolved = resolveUnifiedModelPool({
					pool: modelPolicy.pool,
					mainModel: modelPolicy.mainModel,
					profilePin: modelPin,
					orgOverride: modelPolicy.orgOverrides?.[profileName],
					spawnArg: spawnModel,
					catalog: modelPolicy.catalog,
				});
				if (!resolved.ok) {
					throw new SubagentToolError(resolved.message, 400, resolved.code);
				}
				assignedModel = resolved.selection;
			}
		}

		const sessionFile =
			existingMember?.piSessionFile ?? this.resolveSessionFile?.(ctx.projectId, instanceName) ?? null;
		const dispatched = this.store.dispatchSubagentTaskInTx({
			projectId: ctx.projectId,
			instanceName,
			profileId: existingMember ? existingMember.profileId : profileId,
			profileName: existingMember?.profileName ?? profileName,
			tools: existingMember ? existingMember.tools : dispatchTools,
			assignedModel,
			ownerUserId: ctx.initiatorUserId,
			piSessionFile: sessionFile,
			parentRunId: ctx.activeRunId ?? null,
			title,
			task,
			rolePrompt,
			roleDescription,
		});

		const status =
			this.callbacks.onTaskDispatched?.({
				member: dispatched.member,
				run: dispatched.run,
				title,
				task,
				dispatchedSeq: dispatched.event.seq,
			}) ?? "queued";

		return {
			runId: dispatched.run.id,
			instanceName,
			status,
		};
	}

	/** Subagent self-reports structured deliverables onto its active TaskRun. */
	reportArtifacts(ctx: SubagentToolCallerContext, args: ReportArtifactsArgs): { artifacts: TaskRunArtifactDto[] } {
		this.assertAuthorized(ctx, "execute");
		if (!ctx.activeRunId) {
			throw new SubagentToolError("当前没有活跃的 TaskRun 可挂载成果", 400);
		}
		const rawList = Array.isArray(args.artifacts) ? args.artifacts : [];
		const normalized: TaskRunArtifactDto[] = [];
		for (const item of rawList) {
			if (!item || typeof item !== "object") continue;
			const label = typeof item.label === "string" ? item.label.trim() : "";
			if (!label) continue;
			const kind: TaskRunArtifactKind =
				typeof item.kind === "string" && VALID_ARTIFACT_KINDS.has(item.kind)
					? (item.kind as TaskRunArtifactKind)
					: "note";
			normalized.push({
				kind,
				label,
				...(typeof item.path === "string" && item.path.trim() ? { path: item.path.trim() } : {}),
				...(typeof item.docId === "string" && item.docId.trim() ? { docId: item.docId.trim() } : {}),
				...(typeof item.url === "string" && item.url.trim() ? { url: item.url.trim() } : {}),
			});
		}
		const merged = this.store.appendTaskRunArtifacts(ctx.activeRunId, normalized);
		this.callbacks.onArtifactsReported?.(ctx.activeRunId, merged);
		return { artifacts: merged };
	}

	reportReady(ctx: SubagentToolCallerContext, activeTools: string[], actualModel: TaskRunActualModel | null): void {
		this.callbacks.onWorkerReady?.({
			authorName: ctx.authorName,
			activeTools,
			actualModel,
		});
	}
}
