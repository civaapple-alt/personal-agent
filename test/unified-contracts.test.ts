import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type AgentProfileDto,
	BUILTIN_AGENT_PROFILE_NAMES,
	BUILTIN_AGENT_PROFILES,
	canProjectMemberExecute,
	canScopeDefineAgentProfileName,
	canTransitionTaskRunStatus,
	classifyToolsConcurrency,
	hasBuiltinWriteTools,
	isPersonalChat,
	isPureReadOnlyPiTools,
	isReservedBuiltinAgentProfileName,
	isTaskRunTerminal,
	normalizePiTools,
	projectAgentProfileSummaries,
	recoverTaskRunOnRestart,
	requiresWorkspaceWriteLock,
	resolveUnifiedModelPool,
	TASK_RUN_STATUSES,
	TASK_RUN_TRANSITIONS,
	type TaskRunDto,
	type TaskRunStatus,
	transitionTaskRun,
	validateAgentProfileScopeBinding,
	validateChatContainerInvariant,
} from "@pa/contracts";
import {
	AgentProfileDtoSchema,
	ChatDtoSchema,
	OrgAgentProfileOverrideDtoSchema,
	ProjectDtoSchema,
	SpawnAgentInstanceInputSchema,
	TaskRunDtoSchema,
	v,
} from "@pa/contracts/schemas";

const NOW = "2026-12-01T12:00:00.000Z";
const LATER = "2026-12-01T12:05:00.000Z";

function makeProfile(overrides: Partial<AgentProfileDto> = {}): AgentProfileDto {
	return {
		id: "prof-1",
		name: "flash-worker",
		description: "Bounded implementation worker",
		scope: "org",
		orgId: "org-1",
		ownerUserId: null,
		tools: ["read", "grep", "find", "ls", "edit", "write", "bash"],
		modelPin: { provider: "openai", model: "gpt-5-mini", thinkingLevel: "medium" },
		skills: [],
		userInvocable: false,
		inheritProjectContext: false,
		systemPrompt: "Follow frozen contracts.",
		enabled: true,
		source: "custom",
		createdAt: NOW,
		updatedAt: NOW,
		...overrides,
	};
}

function makeTaskRun(overrides: Partial<TaskRunDto> = {}): TaskRunDto {
	return {
		id: "run-1",
		chatId: "chat-1",
		projectId: "proj-1",
		parentRunId: null,
		instanceName: "main",
		profileId: null,
		tools: ["read", "grep", "find", "ls", "edit", "write", "bash"],
		initiatorUserId: "user-1",
		triggerPostNo: null,
		status: "queued",
		requestedModel: { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" },
		actualModel: null,
		piSessionFile: "/tmp/sessions/run-1.jsonl",
		errorMessage: null,
		startedAt: null,
		endedAt: null,
		createdAt: NOW,
		...overrides,
	};
}

describe("0.10.0 projects + chats container contract", () => {
	it("distinguishes personal chats from project chats and enforces member execution roles", () => {
		assert.equal(isPersonalChat({ projectId: null }), true);
		assert.equal(isPersonalChat({ projectId: "proj-1" }), false);

		assert.equal(canProjectMemberExecute("owner"), true);
		assert.equal(canProjectMemberExecute("member"), true);
		assert.equal(canProjectMemberExecute("viewer"), false);
	});

	it("validates chat container invariants matching SQLite CHECK rules", () => {
		assert.deepEqual(validateChatContainerInvariant({ projectId: null, chatRole: "main", instanceName: null }), {
			ok: true,
		});
		assert.deepEqual(validateChatContainerInvariant({ projectId: "proj-1", chatRole: "main", instanceName: null }), {
			ok: true,
		});
		assert.deepEqual(
			validateChatContainerInvariant({ projectId: "proj-1", chatRole: "subagent", instanceName: "worker-1" }),
			{ ok: true },
		);

		assert.equal(
			validateChatContainerInvariant({ projectId: null, chatRole: "subagent", instanceName: "worker-1" }).ok,
			false,
		);
		assert.equal(
			validateChatContainerInvariant({ projectId: null, chatRole: "main", instanceName: "worker-1" }).ok,
			false,
		);
		assert.equal(
			validateChatContainerInvariant({ projectId: "proj-1", chatRole: "main", instanceName: "main-2" }).ok,
			false,
		);
		assert.equal(
			validateChatContainerInvariant({ projectId: "proj-1", chatRole: "subagent", instanceName: null }).ok,
			false,
		);
		assert.equal(
			validateChatContainerInvariant({ projectId: "proj-1", chatRole: "subagent", instanceName: "   " }).ok,
			false,
		);
	});

	it("validates ProjectDto and ChatDto via Valibot schemas", () => {
		const validProject = v.safeParse(ProjectDtoSchema, {
			id: "proj-1",
			name: "Unified Engine",
			summary: "0.10.0 workspace",
			status: "open",
			orgId: "org-1",
			sharedSpaceId: "space-1",
			workspaceIds: ["ws-1"],
			createdByUserId: "user-1",
			createdAt: NOW,
			updatedAt: NOW,
		});
		assert.equal(validProject.success, true);

		const invalidPersonalSubagent = v.safeParse(ChatDtoSchema, {
			id: "chat-1",
			projectId: null,
			workspaceId: "ws-1",
			ownerUserId: "user-1",
			chatRole: "subagent",
			instanceName: "worker-1",
			profileId: "prof-1",
			title: "Bad personal subagent",
			status: "open",
			modelSelection: null,
			createdAt: NOW,
			updatedAt: NOW,
		});
		assert.equal(invalidPersonalSubagent.success, false);

		const validMainWithModel = v.safeParse(ChatDtoSchema, {
			id: "chat-2",
			projectId: null,
			workspaceId: null,
			ownerUserId: "user-1",
			chatRole: "main",
			instanceName: null,
			profileId: null,
			title: "Personal",
			status: "open",
			modelSelection: { provider: "kimi-coding", model: "kimi-for-coding", thinkingLevel: "high" },
			createdAt: NOW,
			updatedAt: NOW,
		});
		assert.equal(validMainWithModel.success, true);
	});
});

describe("0.10.0 AgentProfile contract, builtin presets, and Pi tools concurrency", () => {
	it("ships the 4 model-agnostic builtin presets with expected tools and context flags", () => {
		assert.deepEqual(
			BUILTIN_AGENT_PROFILES.map((p) => p.name),
			[...BUILTIN_AGENT_PROFILE_NAMES],
		);
		const byName = new Map(BUILTIN_AGENT_PROFILES.map((p) => [p.name, p]));
		assert.deepEqual(byName.get("scout")?.tools, ["read", "grep", "find", "ls"]);
		assert.equal(byName.get("scout")?.inheritProjectContext, false);
		assert.deepEqual(byName.get("planner")?.tools, ["read", "grep", "find", "ls"]);
		assert.deepEqual(byName.get("worker")?.tools, ["read", "grep", "find", "ls", "edit", "write", "bash"]);
		assert.deepEqual(byName.get("reviewer")?.tools, ["read", "grep", "find", "ls", "bash"]);
		assert.equal(byName.get("reviewer")?.inheritProjectContext, true);
		for (const preset of BUILTIN_AGENT_PROFILES) {
			assert.equal(preset.modelPin, null);
			assert.equal(preset.userInvocable, false);
			assert.equal(/[\u4e00-\u9fff]/.test(`${preset.description}\n${preset.systemPrompt}`), false);
		}
	});

	it("prevents reserved builtin name hijacking in non-builtin scopes", () => {
		assert.equal(isReservedBuiltinAgentProfileName("reviewer"), true);
		assert.equal(isReservedBuiltinAgentProfileName(" REVIEWER "), true);
		assert.equal(isReservedBuiltinAgentProfileName("flash-worker"), false);

		assert.equal(canScopeDefineAgentProfileName("builtin", "reviewer"), true);
		assert.equal(canScopeDefineAgentProfileName("global", "reviewer"), false);
		assert.equal(canScopeDefineAgentProfileName("org", "worker"), false);
		assert.equal(canScopeDefineAgentProfileName("personal", "scout"), false);
		assert.equal(canScopeDefineAgentProfileName("org", "flash-worker"), true);
		assert.equal(canScopeDefineAgentProfileName("personal", "custom-scout"), true);
	});

	it("enforces scope ownership bindings", () => {
		assert.equal(validateAgentProfileScopeBinding({ scope: "builtin", orgId: null, ownerUserId: null }).ok, true);
		assert.equal(validateAgentProfileScopeBinding({ scope: "builtin", orgId: "org-1", ownerUserId: null }).ok, false);
		assert.equal(validateAgentProfileScopeBinding({ scope: "global", orgId: null, ownerUserId: "u-1" }).ok, false);
		assert.equal(validateAgentProfileScopeBinding({ scope: "org", orgId: "org-1", ownerUserId: null }).ok, true);
		assert.equal(validateAgentProfileScopeBinding({ scope: "org", orgId: null, ownerUserId: null }).ok, false);
		assert.equal(validateAgentProfileScopeBinding({ scope: "org", orgId: "org-1", ownerUserId: "u-1" }).ok, false);
		assert.equal(validateAgentProfileScopeBinding({ scope: "personal", orgId: null, ownerUserId: "u-1" }).ok, true);
		assert.equal(
			validateAgentProfileScopeBinding({ scope: "personal", orgId: "org-1", ownerUserId: "u-1" }).ok,
			true,
		);
		assert.equal(validateAgentProfileScopeBinding({ scope: "personal", orgId: null, ownerUserId: null }).ok, false);
	});

	it("classifies Pi native --tools lists into parallel read-only vs workspace-serial", () => {
		assert.equal(isPureReadOnlyPiTools(["read", "grep", "find", "ls"]), true);
		assert.equal(classifyToolsConcurrency(["read", "grep", "find", "ls"]), "readonly_parallel");
		assert.equal(requiresWorkspaceWriteLock(["read", "grep"]), false);
		assert.equal(hasBuiltinWriteTools(["read", "grep", "find", "ls", "bash"]), false);

		// reviewer includes bash -> potential writer -> workspace_serial, but no builtin edit/write
		assert.equal(classifyToolsConcurrency(["read", "grep", "find", "ls", "bash"]), "workspace_serial");
		assert.equal(requiresWorkspaceWriteLock(["read", "bash"]), true);

		// worker includes edit/write -> workspace_serial and builtin write tools
		assert.equal(classifyToolsConcurrency(["read", "edit", "write"]), "workspace_serial");
		assert.equal(hasBuiltinWriteTools(["read", "edit"]), true);
		assert.equal(hasBuiltinWriteTools(["read", "write"]), true);

		// unknown tools are conservatively serialized
		assert.equal(classifyToolsConcurrency(["read", "custom_exec"]), "workspace_serial");

		assert.deepEqual(normalizePiTools([" read ", "grep", "read", "", "  ", "ls"]), ["read", "grep", "ls"]);
	});

	it("projects enabled profiles into byte-stable name-sorted summaries", () => {
		const summaries = projectAgentProfileSummaries([
			makeProfile({ id: "3", name: "worker", enabled: true, modelPin: null }),
			makeProfile({ id: "1", name: "disabled-agent", enabled: false }),
			makeProfile({
				id: "2",
				name: "alpha-scout",
				enabled: true,
				tools: ["read", "grep", "read"],
				modelPin: { provider: "anthropic", model: "claude-haiku", thinkingLevel: "low" },
			}),
		]);
		assert.deepEqual(
			summaries.map((s) => s.name),
			["alpha-scout", "worker"],
		);
		assert.deepEqual(summaries[0]?.tools, ["read", "grep"]);
		assert.equal(summaries[0]?.modelPinLabel, "anthropic/claude-haiku (low)");
		assert.equal(summaries[1]?.modelPinLabel, null);
	});

	it("validates AgentProfile, OrgAgentProfileOverride, and SpawnAgentInstanceInput schemas", () => {
		assert.equal(v.safeParse(AgentProfileDtoSchema, makeProfile()).success, true);
		assert.equal(v.safeParse(AgentProfileDtoSchema, makeProfile({ scope: "org", orgId: null })).success, false);
		assert.equal(
			v.safeParse(OrgAgentProfileOverrideDtoSchema, {
				orgId: "org-1",
				profileId: "prof-1",
				enabled: true,
				modelPinOverride: { provider: "openai", model: "gpt-5", thinkingLevel: "max" },
				updatedAt: NOW,
			}).success,
			true,
		);
		assert.equal(
			v.safeParse(SpawnAgentInstanceInputSchema, {
				profileName: "worker",
				instanceName: "worker-1",
				brief: "Implement pure helpers",
				workspace: "inherit",
			}).success,
			true,
		);
		assert.equal(
			v.safeParse(SpawnAgentInstanceInputSchema, {
				profileName: "worker",
				instanceName: "worker-1",
				brief: "   ",
			}).success,
			false,
		);
	});
});

describe("0.10.0 TaskRun state machine", () => {
	it("enforces the exact allowed transition table for every status pair", () => {
		for (const from of TASK_RUN_STATUSES) {
			const expectedTargets = new Set<TaskRunStatus>(TASK_RUN_TRANSITIONS[from]);
			for (const to of TASK_RUN_STATUSES) {
				assert.equal(
					canTransitionTaskRunStatus(from, to),
					expectedTargets.has(to),
					`expected ${from} -> ${to} to be ${expectedTargets.has(to)}`,
				);
			}
		}

		// Explicitly verify P-1004-A §2.2 edge cases: queued -> failed is allowed; queued -> completed is not.
		assert.equal(canTransitionTaskRunStatus("queued", "failed"), true);
		assert.equal(canTransitionTaskRunStatus("queued", "completed"), false);
		assert.equal(canTransitionTaskRunStatus("waiting_human", "completed"), false);
		assert.equal(canTransitionTaskRunStatus("waiting_human", "running"), true);
		assert.equal(isTaskRunTerminal("completed"), true);
		assert.equal(isTaskRunTerminal("failed"), true);
		assert.equal(isTaskRunTerminal("cancelled"), true);
		assert.equal(isTaskRunTerminal("interrupted"), true);
		assert.equal(isTaskRunTerminal("queued"), false);
		assert.equal(isTaskRunTerminal("running"), false);
		assert.equal(isTaskRunTerminal("waiting_human"), false);
	});

	it("transitions purely, sets startedAt/endedAt, and rejects illegal transitions", () => {
		const queued = makeTaskRun({ status: "queued" });
		const running = transitionTaskRun(queued, "running", {
			now: NOW,
			actualModel: { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" },
		});
		assert.equal(queued.status, "queued");
		assert.equal(running.status, "running");
		assert.equal(running.startedAt, NOW);
		assert.equal(running.endedAt, null);
		assert.deepEqual(running.actualModel, { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" });

		const waiting = transitionTaskRun(running, "waiting_human");
		assert.equal(waiting.startedAt, NOW);
		assert.equal(waiting.endedAt, null);

		const resumed = transitionTaskRun(waiting, "running", { now: LATER });
		// startedAt preserves first start timestamp
		assert.equal(resumed.startedAt, NOW);

		const completed = transitionTaskRun(resumed, "completed", { now: LATER });
		assert.equal(completed.endedAt, LATER);

		assert.throws(() => transitionTaskRun(completed, "running"), /非法 TaskRun 状态转换/);
		assert.throws(() => transitionTaskRun(queued, "completed"), /非法 TaskRun 状态转换/);
	});

	it("recovers non-terminal runs on restart as interrupted while preserving piSessionFile", () => {
		for (const status of ["queued", "running", "waiting_human"] as const) {
			const run = makeTaskRun({ status, piSessionFile: "/tmp/sessions/child.jsonl" });
			const recovered = recoverTaskRunOnRestart(run, LATER);
			assert.equal(recovered.status, "interrupted");
			assert.equal(recovered.endedAt, LATER);
			assert.equal(recovered.piSessionFile, "/tmp/sessions/child.jsonl");
		}

		const done = makeTaskRun({ status: "completed", endedAt: NOW });
		assert.strictEqual(recoverTaskRunOnRestart(done, LATER), done);
	});

	it("validates TaskRunDto via Valibot schema", () => {
		assert.equal(v.safeParse(TaskRunDtoSchema, makeTaskRun()).success, true);
		assert.equal(v.safeParse(TaskRunDtoSchema, { ...makeTaskRun(), status: "bogus" }).success, false);
	});
});

describe("0.10.0 model pool & Main fallback resolution", () => {
	const mainModel = { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" as const };
	const flashModel = { provider: "openai", model: "gpt-5-mini", thinkingLevel: "medium" as const };
	const reviewerModel = { provider: "openai", model: "gpt-5", thinkingLevel: "low" as const };
	const outsideModel = { provider: "google", model: "gemini-2.5-pro", thinkingLevel: "high" as const };

	const emptyPool = { models: [] };
	const nonEmptyPool = { models: [mainModel, flashModel, reviewerModel] };

	it("allows dispatch with empty pool and follows precedence: spawn_arg -> unlocked org -> profile_pin -> main_fallback", () => {
		assert.deepEqual(resolveUnifiedModelPool({ pool: emptyPool, mainModel }), {
			ok: true,
			selection: mainModel,
			source: "main_fallback",
		});

		assert.deepEqual(resolveUnifiedModelPool({ pool: emptyPool, mainModel, profilePin: flashModel }), {
			ok: true,
			selection: flashModel,
			source: "profile_pin",
		});

		assert.deepEqual(
			resolveUnifiedModelPool({
				pool: emptyPool,
				mainModel,
				profilePin: flashModel,
				orgOverride: { selection: reviewerModel, locked: false },
			}),
			{
				ok: true,
				selection: reviewerModel,
				source: "profile_pin",
			},
		);

		assert.deepEqual(
			resolveUnifiedModelPool({
				pool: emptyPool,
				mainModel,
				profilePin: flashModel,
				orgOverride: { selection: reviewerModel, locked: false },
				spawnArg: outsideModel,
			}),
			{
				ok: true,
				selection: outsideModel,
				source: "spawn_arg",
			},
		);
	});

	it("enforces admin hard lock (org_lock) and rejects conflicting spawnArg with MODEL_LOCKED_CONFLICT", () => {
		const conflict = resolveUnifiedModelPool({
			pool: nonEmptyPool,
			mainModel,
			orgOverride: { selection: reviewerModel, locked: true },
			spawnArg: flashModel,
		});
		assert.equal(conflict.ok, false);
		if (!conflict.ok) assert.equal(conflict.code, "MODEL_LOCKED_CONFLICT");

		// Omitting spawnArg or passing the exact locked selection succeeds with source: "org_lock".
		assert.deepEqual(
			resolveUnifiedModelPool({
				pool: nonEmptyPool,
				mainModel,
				orgOverride: { selection: reviewerModel, locked: true },
			}),
			{ ok: true, selection: reviewerModel, source: "org_lock" },
		);
		assert.deepEqual(
			resolveUnifiedModelPool({
				pool: nonEmptyPool,
				mainModel,
				orgOverride: { selection: reviewerModel, locked: true },
				spawnArg: reviewerModel,
			}),
			{ ok: true, selection: reviewerModel, source: "org_lock" },
		);
	});

	it("enforces strict whitelist on non-empty pool and never silently substitutes", () => {
		const outsideSpawn = resolveUnifiedModelPool({
			pool: nonEmptyPool,
			mainModel,
			spawnArg: outsideModel,
		});
		assert.equal(outsideSpawn.ok, false);
		if (!outsideSpawn.ok) assert.equal(outsideSpawn.code, "MODEL_NOT_IN_POOL");

		// Thinking level mismatch is also outside the exact whitelist.
		const levelMismatch = resolveUnifiedModelPool({
			pool: nonEmptyPool,
			mainModel,
			spawnArg: { provider: "openai", model: "gpt-5-mini", thinkingLevel: "high" },
		});
		assert.equal(levelMismatch.ok, false);
		if (!levelMismatch.ok) assert.equal(levelMismatch.code, "MODEL_NOT_IN_POOL");

		// When falling back to Main and Main itself is not in the non-empty pool -> MAIN_MODEL_NOT_IN_POOL.
		const mainOutside = resolveUnifiedModelPool({
			pool: { models: [flashModel, reviewerModel] },
			mainModel,
		});
		assert.equal(mainOutside.ok, false);
		if (!mainOutside.ok) assert.equal(mainOutside.code, "MAIN_MODEL_NOT_IN_POOL");

		// Locked org override that was removed from the pool must fail explicitly instead of silently falling back.
		const lockedRemoved = resolveUnifiedModelPool({
			pool: { models: [mainModel, flashModel] },
			mainModel,
			orgOverride: { selection: reviewerModel, locked: true },
		});
		assert.equal(lockedRemoved.ok, false);
		if (!lockedRemoved.ok) assert.equal(lockedRemoved.code, "MODEL_NOT_IN_POOL");
	});

	it("rejects unsupported thinkingLevel when catalog is supplied", () => {
		const result = resolveUnifiedModelPool({
			pool: emptyPool,
			mainModel,
			spawnArg: { provider: "openai", model: "gpt-5-mini", thinkingLevel: "xhigh" },
			catalog: {
				models: [
					{ provider: "openai", model: "gpt-5-mini", name: "GPT-5 Mini", thinkingLevels: ["low", "medium"] },
				],
			},
		});
		assert.equal(result.ok, false);
		if (!result.ok) assert.equal(result.code, "THINKING_UNSUPPORTED");
	});
});
