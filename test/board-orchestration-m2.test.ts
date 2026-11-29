import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
	createPersonalAgentServer,
	DialogBroker,
	loadRoleTemplatesFromDir,
	openPersonalAgentDatabase,
	PersonalAgentStore,
	type PiRpcWorkerOptions,
	PreviewManager,
	type RpcWorkerLike,
	TeamOrchestrator,
} from "../packages/server/src/index.ts";
import { closeHttpServer } from "../packages/server/src/server/http-lifecycle.ts";

interface RecordedWorkerLaunch {
	agentId: string;
	boardRole: string;
	memberId: string;
	prompt: string;
	turnContext: string;
	requiredTools: string[];
	provider?: string;
	model?: string;
	sessionFile?: string;
	args: string[];
}

async function postBridge(
	env: Record<string, string | undefined>,
	path: "/ready" | "/tool",
	payload: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
	const url = env.PA_TEAM_BRIDGE_URL;
	const token = env.PA_TEAM_BRIDGE_TOKEN;
	assert.ok(url && token, "Missing bridge env in worker");
	const res = await fetch(`${url}${path}`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Authorization: `Bearer ${token}`,
		},
		body: JSON.stringify(payload),
	});
	const json = (await res.json()) as Record<string, unknown>;
	return { status: res.status, json };
}

function createBoardTestOrchestrator(input: {
	store: PersonalAgentStore;
	templates: Awaited<ReturnType<typeof loadRoleTemplatesFromDir>>;
	sessionDir?: string;
	noSession?: boolean;
	onWorkerTurn: (ctx: {
		opts: PiRpcWorkerOptions;
		agentId: string;
		boardRole: string;
		turnIndex: number;
		prompt: string;
		callTool: (
			tool: string,
			args: Record<string, unknown>,
		) => Promise<{ status: number; json: Record<string, unknown> }>;
		emitEvent: (ev: { type: string; [key: string]: unknown }) => void;
	}) => Promise<{ assistantText?: string } | undefined>;
}) {
	const launches: RecordedWorkerLaunch[] = [];
	const turnCounts = new Map<string, number>();

	const orchestrator = new TeamOrchestrator({
		store: input.store,
		templates: input.templates,
		sessionDir: input.sessionDir,
		noSession: input.noSession ?? true,
		readPiModels: async () => ({
			models: [
				{
					provider: "anthropic",
					model: "claude-sonnet-4",
					name: "Claude Sonnet 4",
					reasoning: true,
					thinkingLevels: ["low", "medium", "high"],
				},
				{
					provider: "openai",
					model: "gpt-5.2",
					name: "GPT-5.2",
					reasoning: true,
					thinkingLevels: ["low", "medium", "high"],
				},
			],
			defaultModel: { provider: "anthropic", model: "claude-sonnet-4", thinkingLevel: "medium" },
			sources: [],
		}),
		workerFactory: (opts): RpcWorkerLike => {
			const agentId = opts.env?.PA_BOARD_AGENT_ID || "unknown";
			const boardRole = opts.env?.PA_BOARD_ROLE || "";
			const memberId = opts.env?.PA_MEMBER_ID || "";
			const requiredTools = opts.env?.PA_REQUIRED_TOOLS ? (JSON.parse(opts.env.PA_REQUIRED_TOOLS) as string[]) : [];
			const eventListeners = new Set<(event: { type: string; [key: string]: unknown }) => void>();
			const noticeListeners = new Set<(notice: { method: string; [key: string]: unknown }) => void>();
			const sessionId = `sess_${agentId}`;
			const sessionFile =
				opts.sessionFile ??
				(input.sessionDir ? join(input.sessionDir, `${agentId.replace(/[^a-z0-9_-]/gi, "_")}.jsonl`) : undefined);

			return {
				async start() {
					if (sessionFile) {
						writeFileSync(
							sessionFile,
							`${JSON.stringify({ type: "session", id: sessionId, cwd: opts.cwd })}\n`,
							"utf8",
						);
					}
					await postBridge(opts.env ?? {}, "/ready", requiredTools);
				},
				async stop() {},
				async abort() {},
				async getState() {
					return {
						sessionId,
						...(sessionFile ? { sessionFile } : {}),
						...(opts.provider && opts.model
							? { model: { provider: opts.provider, id: opts.model, name: opts.model } }
							: {}),
					};
				},
				onEvent(listener) {
					eventListeners.add(listener);
					return () => eventListeners.delete(listener);
				},
				onNotice(listener) {
					noticeListeners.add(listener);
					return () => noticeListeners.delete(listener);
				},
				setDialogHandler() {},
				async runPromptAndWait(prompt) {
					const turnIndex = (turnCounts.get(agentId) ?? 0) + 1;
					turnCounts.set(agentId, turnIndex);
					launches.push({
						agentId,
						boardRole,
						memberId,
						prompt,
						turnContext: opts.env?.PA_TURN_CONTEXT ?? "",
						requiredTools,
						provider: opts.provider,
						model: opts.model,
						sessionFile: opts.sessionFile,
						args: opts.args ?? [],
					});
					const emitEvent = (ev: { type: string; [key: string]: unknown }) => {
						for (const listener of eventListeners) listener(ev);
					};
					let callCounter = 0;
					const callTool = async (tool: string, args: Record<string, unknown>) => {
						callCounter += 1;
						const callId = `${agentId}_t${turnIndex}_c${callCounter}`;
						emitEvent({ type: "tool_execution_start", toolCallId: callId, toolName: tool, args });
						const res = await postBridge(opts.env ?? {}, "/tool", { tool, callId, args });
						emitEvent({
							type: "tool_execution_end",
							toolCallId: callId,
							toolName: tool,
							isError: res.status >= 400,
						});
						return res;
					};
					const outcome = await input.onWorkerTurn({
						opts,
						agentId,
						boardRole,
						turnIndex,
						prompt,
						callTool,
						emitEvent,
					});
					return {
						disposition: "started",
						aborted: false,
						assistantText: outcome?.assistantText ?? `${agentId} turn ${turnIndex} done`,
						assistantMessages: [],
						toolExecutions: [],
						notices: [],
						dialogs: [],
						events: [],
					};
				},
			};
		},
	});

	return { orchestrator, launches, turnCounts };
}

test("M2 Scenario 1: dynamic spawning, async @mention loop, summary-only cursor wakeup, lazy read, and observe-by-default coordinator", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const heavySecretBody = "UNIQUE_FULL_SPEC_BODY_NEVER_IN_WAKEUP_PROMPT_XYZ987";
	let builderLazyReadBody = "";

	const { orchestrator, launches, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				const spawnBuilder = await callTool("spawn_board_agent", {
					agentId: "builder-1",
					boardRole: "builder",
					displayName: "Storage & API Builder",
					ownedScope: ["packages/server/src/storage/"],
					acceptanceCriteria: "Tests pass and code formatted",
					brief: "Implement feature A cleanly",
				});
				assert.equal(spawnBuilder.status, 200);
				const spawnVerifier = await callTool("spawn_board_agent", {
					agentId: "verifier",
					boardRole: "verifier",
					displayName: "Independent Verifier",
					brief: "Verify builder-1 output independently without editing files",
				});
				assert.equal(spawnVerifier.status, 200);
				const assignPost = await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-1"],
					summary: "Implement Board task A",
					body: heavySecretBody,
				});
				assert.equal(assignPost.status, 200);
				return { assistantText: "Assigned to @builder-1." };
			}
			if (agentId === "builder-1" && turnIndex === 1) {
				const full = await callTool("read_board_post", { postNo: 1 });
				assert.equal(full.status, 200);
				builderLazyReadBody = String((full.json.result as { post: { body: string } }).post.body);
				const handoff = await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["verifier"],
					refPostNos: [1],
					summary: "Draft implementation ready for verification",
					body: "Initial patch details",
				});
				assert.equal(handoff.status, 200);
				return;
			}
			if (agentId === "verifier" && turnIndex === 1) {
				// Observe-by-default: rework directly back to builder-1 without waking coordinator
				const rework = await callTool("post_to_board", {
					kind: "verify_rework",
					mentions: ["builder-1"],
					refPostNos: [2],
					summary: "Missing edge-case assertion, please fix",
					verification: {
						target: "post#2",
						criteria: "All edge cases covered",
						verdict: "rework",
						authorAgentId: "builder-1",
					},
				});
				assert.equal(rework.status, 200);
				return;
			}
			if (agentId === "builder-1" && turnIndex === 2) {
				const handoff2 = await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["verifier"],
					refPostNos: [3],
					summary: "Added edge-case assertion and re-ran tests",
				});
				assert.equal(handoff2.status, 200);
				return;
			}
			if (agentId === "verifier" && turnIndex === 2) {
				const pass = await callTool("post_to_board", {
					kind: "verify_pass",
					mentions: ["coordinator"],
					refPostNos: [4],
					summary: "Verification passed cleanly",
					verification: {
						target: "post#4",
						criteria: "All edge cases covered",
						verdict: "pass",
						authorAgentId: "builder-1",
					},
				});
				assert.equal(pass.status, 200);
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				const summaryPost = await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					refPostNos: [5],
					summary: "Board collaboration finished & verified",
					body: "Final verified deliverable summary.",
				});
				assert.equal(summaryPost.status, 200);
				return { assistantText: "Final verified deliverable summary." };
			}
		},
	});

	const ssePosts: number[] = [];
	const sseEvents: string[] = [];
	try {
		const matter = store.createMatter({
			title: "Board E2E Loop",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Execute Task A via dynamic team board",
			onBoardPostCreated: ({ post }) => ssePosts.push(post.postNo),
			onMatterEventAppended: ({ event }) => sseEvents.push(event.eventType),
		});

		assert.equal(result.replyText, "Final verified deliverable summary.");
		assert.equal(builderLazyReadBody, heavySecretBody);

		// Summary-only injection: heavy body was NOT injected directly into builder-1 prompt or turnContext
		const builderLaunch1 = launches.find((l) => l.agentId === "builder-1");
		assert.ok(builderLaunch1);
		assert.equal(builderLaunch1.prompt.includes(heavySecretBody), false);
		assert.equal(builderLaunch1.turnContext.includes(heavySecretBody), false);
		assert.ok(builderLaunch1.turnContext.includes("Implement Board task A"));

		// Observe by default: coordinator only ran TWICE (initial split + after @coordinator verify_pass),
		// skipping intermediate handoff (#2), verify_rework (#3), and handoff (#4)
		assert.equal(turnCounts.get("coordinator"), 2);
		assert.equal(turnCounts.get("builder-1"), 2);
		assert.equal(turnCounts.get("verifier"), 2);

		// Incremental read cursor persisted monotonically
		const members = store.listBoardMembers(matter.id);
		const b = members.find((m) => m.agentId === "builder-1");
		const v = members.find((m) => m.agentId === "verifier");
		const c = members.find((m) => m.agentId === "coordinator");
		assert.equal(b?.status, "waiting");
		assert.ok((b?.lastReadPostNo ?? 0) >= 3);
		assert.ok((v?.lastReadPostNo ?? 0) >= 4);
		assert.equal(c?.lastReadPostNo, 5);

		// SSE callbacks & matter_events telemetry recorded
		assert.deepEqual(ssePosts, [1, 2, 3, 4, 5, 6]);
		assert.ok(sseEvents.includes("tool_start"));
		assert.ok(sseEvents.includes("tool_end"));
		assert.ok(sseEvents.includes("turn_summary"));
		assert.equal(store.getLatestBoardPostNo(matter.id), 6);
	} finally {
		db.close();
	}
});

test("Board model pool: host auto-configures spawns, rejects out-of-pool models, and keeps existing overrides", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const builderDefault = { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" as const };
	const verifierDefault = { provider: "openai", model: "gpt-5.2", thinkingLevel: "low" as const };
	try {
		let outOfPoolErr = "";
		let missingDefaultErr = "";
		let inPoolRejected = false;
		const { orchestrator, launches } = createBoardTestOrchestrator({
			store,
			templates,
			async onWorkerTurn({ agentId, turnIndex, callTool }) {
				if (agentId !== "coordinator" || turnIndex !== 1) return;
				// No override -> the host applies the Builder default from the enabled pool.
				const autoBuilder = await callTool("spawn_board_agent", {
					agentId: "builder-auto",
					boardRole: "builder",
					brief: "Implement the slice",
				});
				assert.equal(autoBuilder.status, 200);
				// An explicit in-pool selection is accepted and persisted verbatim.
				const explicitVerifier = await callTool("spawn_board_agent", {
					agentId: "verifier-auto",
					boardRole: "verifier",
					brief: "Verify independently",
					modelOverride: verifierDefault,
				});
				assert.equal(explicitVerifier.status, 200);
				// Out-of-pool selection (unapproved thinking level) is rejected by the host.
				const bad = await callTool("spawn_board_agent", {
					agentId: "builder-bad",
					boardRole: "builder",
					brief: "Outside the pool",
					modelOverride: { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "medium" },
				});
				inPoolRejected = bad.status === 400;
				outOfPoolErr = String(bad.json.error ?? "");
				// A role without a configured default cannot be spawned when the policy is on.
				const missing = await callTool("spawn_board_agent", {
					agentId: "verifier-missing",
					boardRole: "verifier",
					brief: "No default configured",
				});
				missingDefaultErr = missing.status === 400 ? String(missing.json.error ?? "") : "";
				await callTool("post_to_board", { kind: "progress", mentions: [], summary: "Pool gate checked" });
				return { assistantText: "Pool gate checked." };
			},
		});
		const matter = store.createMatter({
			title: "Board pool",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		store.updatePlatformSettings({
			boardModelPool: {
				enabled: true,
				models: [builderDefault, verifierDefault],
				builderDefault,
				verifierDefault: null,
			},
		});
		await orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Run with the pool enabled" });

		const autoSpawned = store.getBoardMember(matter.id, "builder-auto");
		assert.deepEqual(autoSpawned?.modelOverride, builderDefault);
		assert.deepEqual(store.getBoardMember(matter.id, "verifier-auto")?.modelOverride, verifierDefault);
		assert.equal(store.getBoardMember(matter.id, "builder-bad"), null);
		assert.equal(inPoolRejected, true);
		assert.match(outOfPoolErr, /不在 Board 常用模型池内/);
		assert.match(missingDefaultErr, /未配置 Verifier 默认模型/);
		// The coordinator's own model is untouched by the pool.
		const coordinator = store.getBoardMember(matter.id, "coordinator");
		assert.equal(coordinator?.modelOverride ?? null, null);
		assert.ok(launches.some((launch) => launch.agentId === "coordinator"));

		// Editing the pool later must not rewrite an already spawned member's persisted override.
		store.updatePlatformSettings({
			boardModelPool: {
				enabled: true,
				models: [{ provider: "openai", model: "gpt-5.2", thinkingLevel: "high" }],
				builderDefault: { provider: "openai", model: "gpt-5.2", thinkingLevel: "high" },
				verifierDefault: null,
			},
		});
		store.updateBoardMemberState(matter.id, "builder-auto", { status: "waiting" });
		const { orchestrator: second } = createBoardTestOrchestrator({
			store,
			templates,
			async onWorkerTurn({ agentId, turnIndex, callTool }) {
				if (agentId !== "coordinator" || turnIndex !== 1) return;
				await callTool("spawn_board_agent", { agentId: "builder-auto", boardRole: "builder", brief: "Re-spawn" });
				await callTool("post_to_board", { kind: "progress", mentions: [], summary: "Re-spawned" });
			},
		});
		await second.dispatchMatter({ matterId: matter.id, prompt: "Re-spawn the same agent" });
		assert.deepEqual(
			store.getBoardMember(matter.id, "builder-auto")?.modelOverride,
			builderDefault,
			"an existing member keeps its persisted override after global pool edits",
		);

		// Disabled policy restores the legacy behaviour: an out-of-pool override is accepted again.
		store.updatePlatformSettings({
			boardModelPool: { enabled: false, models: [], builderDefault: null, verifierDefault: null },
		});
		const { orchestrator: third } = createBoardTestOrchestrator({
			store,
			templates,
			async onWorkerTurn({ agentId, turnIndex, callTool }) {
				if (agentId !== "coordinator" || turnIndex !== 1) return;
				const res = await callTool("spawn_board_agent", {
					agentId: "builder-legacy",
					boardRole: "builder",
					brief: "Legacy spawn",
					modelOverride: { provider: "legacy-provider", model: "legacy-model" },
				});
				assert.equal(res.status, 200);
				await callTool("post_to_board", { kind: "progress", mentions: [], summary: "Legacy spawn" });
			},
		});
		await third.dispatchMatter({ matterId: matter.id, prompt: "Disabled policy" });
		assert.deepEqual(store.getBoardMember(matter.id, "builder-legacy")?.modelOverride, {
			provider: "legacy-provider",
			model: "legacy-model",
		});
	} finally {
		db.close();
	}
});

test("M2 Scenario 2: hard runtime security boundaries (builder spawn blocked, verifier no write/edit, anti-self-verification)", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();

	let builderSpawnErr: string | undefined;
	let builderVerifyErr: string | undefined;
	let verifierSelfVerifyErr: string | undefined;

	const { orchestrator, launches } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-sec",
					boardRole: "builder",
					brief: "Attempt security violation tests",
				});
				await callTool("spawn_board_agent", {
					agentId: "verifier-sec",
					boardRole: "verifier",
					brief: "Verify read-only boundary & self-verify rejection",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-sec"],
					summary: "Run builder task",
				});
				return;
			}
			if (agentId === "builder-sec" && turnIndex === 1) {
				// 1) Builder must NOT register or invoke spawn_board_agent
				const spawnRes = await callTool("spawn_board_agent", {
					agentId: "rogue-agent",
					boardRole: "builder",
					brief: "Unauthorized spawn",
				});
				assert.equal(spawnRes.status, 400);
				builderSpawnErr = String(spawnRes.json.error ?? "");

				// 2) Builder must NOT post verify_pass
				const badVerifyRes = await callTool("post_to_board", {
					kind: "verify_pass",
					mentions: ["coordinator"],
					summary: "Self passed!",
					verification: { target: "post#1", verdict: "pass", authorAgentId: "builder-sec" },
				});
				assert.equal(badVerifyRes.status, 400);
				builderVerifyErr = String(badVerifyRes.json.error ?? "");

				await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["verifier-sec"],
					refPostNos: [1],
					summary: "Handoff for verifier",
				});
				return;
			}
			if (agentId === "verifier-sec" && turnIndex === 1) {
				// 3) Verifier cannot verify a post it authored (self-verify guard)
				const selfHandoff = await callTool("post_to_board", {
					kind: "progress",
					mentions: [],
					summary: "Verifier note",
				});
				assert.equal(selfHandoff.status, 200);
				const selfPostNo = (selfHandoff.json.result as { post: { postNo: number } }).post.postNo;

				const selfVerdict = await callTool("post_to_board", {
					kind: "verify_pass",
					mentions: ["coordinator"],
					refPostNos: [selfPostNo],
					summary: "Verify my own post",
					verification: { target: `post#${selfPostNo}`, verdict: "pass" },
				});
				assert.equal(selfVerdict.status, 400);
				verifierSelfVerifyErr = String(selfVerdict.json.error ?? "");

				await callTool("post_to_board", {
					kind: "verify_pass",
					mentions: ["coordinator"],
					refPostNos: [2],
					summary: "Verified builder handoff",
					verification: { target: "post#2", verdict: "pass", authorAgentId: "builder-sec" },
				});
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					refPostNos: [4],
					summary: "Security test verified",
				});
			}
		},
	});

	try {
		const matter = store.createMatter({
			title: "Security Boundaries",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		await orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Verify boundaries" });

		assert.match(builderSpawnErr ?? "", /coordinator/i);
		assert.match(builderVerifyErr ?? "", /Builders cannot post verification verdicts/i);
		assert.match(verifierSelfVerifyErr ?? "", /Self-verification is forbidden/i);

		const builderLaunch = launches.find((l) => l.agentId === "builder-sec");
		const verifierLaunch = launches.find((l) => l.agentId === "verifier-sec");
		const coordinatorLaunch = launches.find((l) => l.agentId === "coordinator");

		assert.ok(builderLaunch?.requiredTools.includes("write"));
		assert.ok(builderLaunch?.requiredTools.includes("edit"));
		assert.ok(builderLaunch?.requiredTools.includes("post_to_board"));
		assert.equal(builderLaunch?.requiredTools.includes("spawn_board_agent"), false);
		assert.equal(builderLaunch?.requiredTools.includes("delegate_to_member"), false);

		assert.ok(verifierLaunch);
		assert.equal(verifierLaunch.requiredTools.includes("write"), false);
		assert.equal(verifierLaunch.requiredTools.includes("edit"), false);
		assert.ok(verifierLaunch.requiredTools.includes("read"));

		assert.ok(coordinatorLaunch?.requiredTools.includes("spawn_board_agent"));
		assert.equal(coordinatorLaunch?.requiredTools.includes("write"), false);
		assert.equal(coordinatorLaunch?.requiredTools.includes("edit"), false);
	} finally {
		db.close();
	}
});

test("M2 Scenario 3: @monitor detects silent stall, emits monitor_alert, nudges twice, then escalates to @coordinator", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();

	const { orchestrator, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-stalled",
					boardRole: "builder",
					brief: "Stall simulation",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-stalled"],
					summary: "Please implement task",
				});
				return;
			}
			if (agentId === "builder-stalled") {
				// Intentionally return silently without posting progress/handoff on initial assign AND both nudges!
				return { assistantText: "" };
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Handled @monitor escalation for stalled builder",
				});
				return { assistantText: "Took over after monitor escalation." };
			}
		},
	});

	try {
		const matter = store.createMatter({
			title: "Monitor Stall Test",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Simulate silent stall",
			boardMonitorSilenceMs: 25,
		});

		assert.equal(result.replyText, "Took over after monitor escalation.");
		// builder-stalled ran initial assign (1) + 2 monitor nudges = 3 turns
		assert.equal(turnCounts.get("builder-stalled"), 3);
		// coordinator woke again on @monitor escalation
		assert.equal(turnCounts.get("coordinator"), 2);

		const posts = store.listBoardPostSummaries(matter.id, { order: "asc" });
		const monitorPosts = posts.filter((p) => p.authorType === "monitor");
		assert.equal(monitorPosts.length, 3);
		assert.equal(monitorPosts[0]?.kind, "progress");
		assert.deepEqual(monitorPosts[0]?.mentions, ["builder-stalled"]);
		assert.equal(monitorPosts[1]?.kind, "progress");
		assert.equal(monitorPosts[2]?.kind, "escalate");
		assert.deepEqual(monitorPosts[2]?.mentions, ["coordinator"]);

		const alerts = store.listEvents(matter.id, { eventType: "monitor_alert", order: "asc" });
		assert.equal(alerts.total, 3);
		assert.equal(alerts.events[0]?.payload.nudgeCount, 1);
		assert.equal(alerts.events[2]?.payload.nudgeCount, 3);
		assert.equal(alerts.events[2]?.payload.reason, "silent_stall_escalate");
	} finally {
		db.close();
	}
});

test("M2 Scenarios 4 & 5: waiting-only model hot-swap (409 on working), session continuity, and HITL @user pause + POST /board/posts resume", async () => {
	const dir = mkdtempSync(join(tmpdir(), "pa-board-m2-"));
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}

	let releaseBuilderWait!: () => void;
	const builderWorkingGate = new Promise<void>((resolveGate) => {
		releaseBuilderWait = resolveGate;
	});
	let signalBuilderWorking!: () => void;
	const builderEnteredWorking = new Promise<void>((resolveEntered) => {
		signalBuilderWorking = resolveEntered;
	});

	const { orchestrator, launches } = createBoardTestOrchestrator({
		store,
		templates,
		sessionDir: dir,
		noSession: false,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-swap",
					boardRole: "builder",
					brief: "Build module & pause for clarification",
				});
				await callTool("spawn_board_agent", {
					agentId: "verifier-swap",
					boardRole: "verifier",
					brief: "Verify after hot-swap",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-swap"],
					summary: "Start swap & clarification flow",
				});
				return;
			}
			if (agentId === "builder-swap" && turnIndex === 1) {
				signalBuilderWorking();
				await builderWorkingGate;
				// Pause via HITL @user clarification
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Need human confirmation on API schema",
					body: "Should field X be required?",
				});
				return;
			}
			if (agentId === "builder-swap" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["verifier-swap"],
					summary: "Completed after user clarification",
				});
				return;
			}
			if (agentId === "verifier-swap" && turnIndex === 1) {
				await callTool("post_to_board", {
					kind: "verify_pass",
					mentions: ["coordinator"],
					summary: "Verified with hot-swapped model",
					verification: { target: "post#4", verdict: "pass", authorAgentId: "builder-swap" },
				});
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Resumed and completed cleanly",
					body: "All human clarifications resolved & verified.",
				});
				return { assistantText: "All human clarifications resolved & verified." };
			}
		},
	});

	const dialogBroker = new DialogBroker();
	const previewManager = new PreviewManager();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker,
		previewManager,
		requireAuth: true,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;

	try {
		const owner = store.createUser({
			email: "owner@example.com",
			displayName: "Owner",
			password: "password-123",
			platformRole: "user",
		});
		const viewer = store.createUser({
			email: "viewer@example.com",
			displayName: "Viewer",
			password: "password-123",
			platformRole: "user",
		});
		const org = store.upsertOrganization({ name: "Board Org", createdByUserId: owner.id });
		store.upsertOrgMember({ orgId: org.id, userId: owner.id, orgRole: "org_owner" });
		store.upsertOrgMember({ orgId: org.id, userId: viewer.id, orgRole: "org_viewer" });

		const ownerCookie = `pa_session=${store.createSession(owner.id).rawToken}`;
		const viewerCookie = `pa_session=${store.createSession(viewer.id).rawToken}`;

		// Create matter via HTTP POST /api/matters with collaborationMode: "board"
		const createRes = await fetch(`${baseUrl}/api/matters`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				prompt: "Build & clarify schema",
				orgId: org.id,
				collaborationMode: "board",
				coordinatorMemberId: "product-manager",
			}),
		});
		assert.equal(createRes.status, 202);
		const createdJson = (await createRes.json()) as { matter: { id: string; collaborationMode: string } };
		assert.equal(createdJson.matter.collaborationMode, "board");
		const matterId = createdJson.matter.id;

		// Wait until builder-swap is actively working
		await builderEnteredWorking;

		// While running: switching collaborationMode on PATCH /api/matters/:id -> 409
		const switchWhileRunning = await fetch(`${baseUrl}/api/matters/${matterId}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({ collaborationMode: "lead" }),
		});
		assert.equal(switchWhileRunning.status, 409);

		// While builder-swap is working: hot-swap modelOverride -> 409
		const swapWorkingRes = await fetch(`${baseUrl}/api/matters/${matterId}/board/members/builder-swap`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({ modelOverride: { provider: "openai", model: "gpt-5.2" } }),
		});
		assert.equal(swapWorkingRes.status, 409);

		// While verifier-swap is waiting: hot-swap modelOverride -> 200
		const swapWaitingRes = await fetch(`${baseUrl}/api/matters/${matterId}/board/members/verifier-swap`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({ modelOverride: { provider: "openai", model: "gpt-5.2" } }),
		});
		assert.equal(swapWaitingRes.status, 200);
		const swapWaitingJson = (await swapWaitingRes.json()) as {
			member: { modelOverride: { provider: string; model: string } | null };
		};
		assert.equal(swapWaitingJson.member.modelOverride?.model, "gpt-5.2");

		// Coordinator cannot be retired
		const retireCoordinatorRes = await fetch(`${baseUrl}/api/matters/${matterId}/board/members/coordinator`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({ status: "retired" }),
		});
		assert.equal(retireCoordinatorRes.status, 400);

		// Release builder-swap so it posts clarification @user and pauses the board run
		releaseBuilderWait();

		// Poll until matter settles into waiting_user
		for (let i = 0; i < 60; i += 1) {
			if (!orchestrator.isMatterRunning(matterId) && store.getMatter(matterId)?.status === "waiting_user") {
				break;
			}
			await new Promise((r) => setTimeout(r, 20));
		}
		assert.equal(store.getMatter(matterId)?.status, "waiting_user");
		assert.equal(store.getBoardMember(matterId, "builder-swap")?.status, "blocked_human");

		// org_viewer cannot post to board -> 403
		const viewerPostRes = await fetch(`${baseUrl}/api/matters/${matterId}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: viewerCookie },
			body: JSON.stringify({ kind: "clarification", mentions: ["builder-swap"], summary: "Nope" }),
		});
		assert.equal(viewerPostRes.status, 403);

		// Owner posts answer to @builder-swap -> unblocks & resumes board loop automatically
		const userPostRes = await fetch(`${baseUrl}/api/matters/${matterId}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-swap"],
				refPostNos: [2],
				summary: "Field X is required",
				body: "Make field X non-null.",
			}),
		});
		assert.equal(userPostRes.status, 201);

		// Wait until resumed run completes
		for (let i = 0; i < 100; i += 1) {
			if (!orchestrator.isMatterRunning(matterId) && store.getLatestBoardPostNo(matterId) >= 5) {
				break;
			}
			await new Promise((r) => setTimeout(r, 20));
		}

		// Verify builder-swap resumed same Pi sessionFile on turn 2
		const builderLaunches = launches.filter((l) => l.agentId === "builder-swap");
		assert.equal(builderLaunches.length, 2);
		assert.ok(builderLaunches[1]?.sessionFile, "Expected builder-swap turn 2 to reuse persisted sessionFile");

		// Verify verifier-swap launched with the hot-swapped gpt-5.2 model
		const verifierLaunch = launches.find((l) => l.agentId === "verifier-swap");
		assert.equal(verifierLaunch?.provider, "openai");
		assert.equal(verifierLaunch?.model, "gpt-5.2");

		// Verify final board snapshot via GET /api/matters/:id/board includes latestPostNo
		const snapshotRes = await fetch(`${baseUrl}/api/matters/${matterId}/board`, {
			headers: { Cookie: ownerCookie },
		});
		assert.equal(snapshotRes.status, 200);
		const snapshot = (await snapshotRes.json()) as {
			latestPostNo: number;
			collaborationMode: string;
			members: Array<{ agentId: string }>;
		};
		assert.equal(snapshot.collaborationMode, "board");
		assert.ok(snapshot.latestPostNo >= 5);
		assert.equal(snapshot.members.length, 3);
	} finally {
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});

test("Board matter created via Web conversation mode enters runBoardCollaborationTurn without conversation intent hijack", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();

	const { orchestrator, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-web",
					boardRole: "builder",
					brief: "Fix feature from Web conversation mode",
					ownedScope: ["src/index.ts"],
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-web"],
					summary: "Start web conversation task",
				});
				return;
			}
			if (agentId === "builder-web") {
				await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["coordinator"],
					summary: "Task done",
				});
				return { assistantText: "Built via board mode" };
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Final web board summary",
				});
				return { assistantText: "Final coordinator report" };
			}
		},
	});

	try {
		const matter = store.createMatter({
			title: "Web Conversation Board Test",
			leadMemberId: null,
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const userMsg = store.appendMessage({
			matterId: matter.id,
			channel: "user",
			senderType: "user",
			senderId: "usr_local_owner",
			content: "Start board collaboration from conversation endpoint",
			metadata: {
				mode: "conversation",
				workspaceId: null,
				repoPath: process.cwd(),
			},
		});

		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			interactionMode: "conversation",
			existingUserMessageId: userMsg.id,
			prompt: userMsg.content,
		});

		assert.equal(turnCounts.get("coordinator"), 2);
		assert.equal(turnCounts.get("builder-web"), 1);
		assert.equal(store.getMatter(matter.id)?.leadMemberId, "product-manager");
		assert.ok(store.getBoardMember(matter.id, "coordinator"));
		assert.ok(store.getBoardMember(matter.id, "builder-web"));
		assert.equal(result.replyText, "Final coordinator report");
	} finally {
		db.close();
	}
});

test("cancelled Board worker keeps unread post cursor available for explicit continuation", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator, launches } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-cancel",
					boardRole: "builder",
					brief: "Handle the assigned post",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-cancel"],
					summary: "Assigned work that must remain visible after cancellation",
				});
				return;
			}
			if (agentId === "builder-cancel") {
				signalBuilderStarted();
				await builderGate;
			}
		},
	});

	try {
		const matter = store.createMatter({
			title: "Board cancellation cursor recovery",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const dispatch = orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Assign and pause" });
		await builderStarted;

		const abort = orchestrator.abortMatter(matter.id);
		releaseBuilder();
		assert.equal(await abort, true);
		const result = await dispatch;

		assert.match(result.replyText, /已中断执行/);
		assert.equal(store.getBoardMember(matter.id, "builder-cancel")?.lastReadPostNo, 0);
		assert.equal(store.getBoardMember(matter.id, "builder-cancel")?.status, "waiting");
		assert.equal(
			store.getBoardPost(matter.id, 1)?.summary,
			"Assigned work that must remain visible after cancellation",
		);
		const finalMessage = store.listMessages(matter.id, "user").at(-1);
		assert.equal(finalMessage?.metadata?.aborted, true);
		assert.equal(finalMessage?.metadata?.cancelReason, "user");

		await orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Resume after reviewing the interrupted work" });
		const resumedCoordinator = [...launches].reverse().find((launch) => launch.agentId === "coordinator");
		assert.match(resumedCoordinator?.turnContext ?? "", /Previous Board run interruption and resume brief/);
		assert.match(resumedCoordinator?.turnContext ?? "", /The user stopped the run/);
		assert.match(resumedCoordinator?.turnContext ?? "", /do not blindly replay the interrupted operation/);
		await orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Continue with a fresh task" });
		const cleanCoordinator = [...launches].reverse().find((launch) => launch.agentId === "coordinator");
		assert.doesNotMatch(cleanCoordinator?.turnContext ?? "", /Previous Board run interruption and resume brief/);
	} finally {
		db.close();
	}
});

test("timed out Board worker records failure and keeps unread post cursor", async (t) => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	let signalBuilderStarted!: () => void;
	let releaseBuilder!: () => void;
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const { orchestrator } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-timeout",
					boardRole: "builder",
					brief: "Handle work that will time out",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-timeout"],
					summary: "Assignment remains unread after timeout",
				});
				return;
			}
			if (agentId === "builder-timeout") {
				signalBuilderStarted();
				await builderGate;
			}
		},
	});
	try {
		const matter = store.createMatter({
			title: "Board timeout cursor recovery",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const dispatch = orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Assign and time out",
			timeoutMs: 250,
		});
		await Promise.race([
			builderStarted,
			dispatch.then(() => {
				throw new Error("Board run finished before the builder started");
			}),
		]);
		t.mock.timers.tick(250);
		releaseBuilder();
		const result = await dispatch;

		assert.match(result.replyText, /协作超过时限/);
		assert.equal(result.runResult.aborted, true);
		assert.equal(store.getBoardMember(matter.id, "builder-timeout")?.lastReadPostNo, 0);
		assert.equal(store.getBoardPost(matter.id, 1)?.summary, "Assignment remains unread after timeout");
		const timeoutEvent = store
			.listEvents(matter.id, { eventType: "monitor_alert" })
			.events.find((event) => event.payload.reason === "matter_turn_timeout");
		assert.ok(timeoutEvent);
		const finalMessage = store.listMessages(matter.id, "user").at(-1);
		assert.equal(finalMessage?.metadata?.failed, true);
		assert.match(String(finalMessage?.metadata?.error), /timed out/);
	} finally {
		releaseBuilder();
		t.mock.timers.reset();
		db.close();
	}
});

test("graceful shutdown interrupts Board work and preserves its unread cursor", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-shutdown",
					boardRole: "builder",
					brief: "Handle work interrupted by graceful shutdown",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-shutdown"],
					summary: "Assignment remains unread after graceful shutdown",
				});
				return;
			}
			if (agentId === "builder-shutdown") {
				signalBuilderStarted();
				await builderGate;
			}
		},
	});
	let resumeHost: ReturnType<typeof createBoardTestOrchestrator> | undefined;

	try {
		const matter = store.createMatter({
			title: "Board graceful shutdown recovery",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const dispatch = orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Assign and shut down" });
		await builderStarted;

		const shutdown = orchestrator.shutdown();
		releaseBuilder();
		await shutdown;
		const result = await dispatch;

		assert.match(result.replyText, /服务关闭中断/);
		assert.equal(result.runResult.aborted, true);
		assert.equal(store.getBoardMember(matter.id, "builder-shutdown")?.lastReadPostNo, 0);
		assert.equal(store.getBoardPost(matter.id, 1)?.summary, "Assignment remains unread after graceful shutdown");
		const shutdownEvent = store
			.listEvents(matter.id, { eventType: "monitor_alert" })
			.events.find((event) => event.payload.reason === "host_shutdown_interrupted");
		assert.ok(shutdownEvent);
		const finalMessage = store.listMessages(matter.id, "user").at(-1);
		assert.equal(finalMessage?.metadata?.cancelReason, "shutdown");
		resumeHost = createBoardTestOrchestrator({
			store,
			templates,
			async onWorkerTurn({ agentId }) {
				return agentId === "coordinator"
					? { assistantText: "Continued after checking the shutdown interruption." }
					: undefined;
			},
		});
		await resumeHost.orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Resume after checking the graceful shutdown",
		});
		assert.match(resumeHost.launches[0]?.turnContext ?? "", /Previous Board run interruption and resume brief/);
		assert.match(resumeHost.launches[0]?.turnContext ?? "", /The PA host shut down/);
	} finally {
		releaseBuilder();
		await resumeHost?.orchestrator.shutdown();
		db.close();
	}
});

test("Board step limit is persisted as failure when work remains unresolved", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const { orchestrator, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-loop",
					boardRole: "builder",
					brief: "Continue until the Board reaches its explicit step limit",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-loop"],
					summary: "Begin the repeated progress handoff",
				});
				return;
			}
			if (agentId === "builder-loop") {
				await callTool("post_to_board", {
					kind: "progress",
					mentions: ["coordinator"],
					summary: `Builder progress ${turnIndex}`,
				});
				return;
			}
			if (agentId !== "coordinator") return;
			await callTool("post_to_board", {
				kind: "progress",
				mentions: ["builder-loop"],
				summary: `Continue coordinator wakeup ${turnIndex}`,
			});
		},
	});

	try {
		const matter = store.createMatter({
			title: "Board step limit settlement",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Keep processing coordinator updates",
		});

		assert.equal((turnCounts.get("coordinator") ?? 0) + (turnCounts.get("builder-loop") ?? 0), 48);
		assert.match(result.replyText, /48 个执行步骤的上限/);
		assert.equal(store.getMatter(matter.id)?.status, "open");
		const limitEvent = store
			.listEvents(matter.id, { eventType: "monitor_alert" })
			.events.find((event) => event.payload.reason === "board_step_limit");
		assert.ok(limitEvent);
		const finalMessage = store.listMessages(matter.id, "user").at(-1);
		assert.equal(finalMessage?.metadata?.failed, true);
		assert.match(String(finalMessage?.metadata?.error), /48 个执行步骤/);
	} finally {
		db.close();
	}
});

test("Coordinator failure after a Board tool call is not auto-retried and warns about uncertain side effects", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const sideEffectDir = mkdtempSync(join(tmpdir(), "pa-board-partial-side-effect-"));
	const sideEffectPath = join(sideEffectDir, "external-operation.txt");
	const { orchestrator, launches, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool, emitEvent }) {
			if (agentId !== "coordinator") return;
			if (turnIndex > 1) return { assistantText: "Resumed after inspecting the prior side effect." };
			await callTool("spawn_board_agent", {
				agentId: "builder-partial-coordinator",
				boardRole: "builder",
				brief: "Handle the task after a Coordinator interruption",
			});
			await callTool("post_to_board", {
				kind: "assign",
				mentions: ["builder-partial-coordinator"],
				summary: "Assignment persisted before the Coordinator interruption",
			});
			emitEvent({
				type: "tool_execution_start",
				toolCallId: "coordinator_file_write",
				toolName: "write",
				args: { path: sideEffectPath },
			});
			writeFileSync(sideEffectPath, "External operation completed before the Coordinator interruption.\n", "utf8");
			throw new Error("Coordinator RPC failed after writing a file and posting an assignment");
		},
	});

	try {
		const matter = store.createMatter({
			title: "Coordinator partial side effect",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Write the file and create a Board assignment",
		});
		assert.match(result.replyText, /可能已产生未完整记录的文件或外部副作用/);
		assert.equal(turnCounts.get("coordinator"), 1);
		assert.equal(
			readFileSync(sideEffectPath, "utf8"),
			"External operation completed before the Coordinator interruption.\n",
		);
		assert.ok(
			store
				.listEvents(matter.id, { eventType: "tool_start", order: "asc" })
				.events.some((event) => event.agentId === "coordinator" && event.payload.toolName === "write"),
		);
		assert.equal(
			store.getBoardPost(matter.id, 1)?.summary,
			"Assignment persisted before the Coordinator interruption",
		);
		assert.equal(store.getBoardMember(matter.id, "coordinator")?.status, "stopped");
		const alerts = store.listEvents(matter.id, { eventType: "monitor_alert", order: "asc" }).events;
		assert.ok(alerts.some((event) => event.payload.reason === "worker_execution_failed"));
		assert.equal(
			alerts.some((event) => event.payload.reason === "coordinator_retry"),
			false,
		);
		await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Resume only after checking the file and assignment",
		});
		const resumedCoordinator = [...launches].reverse().find((launch) => launch.agentId === "coordinator");
		assert.match(resumedCoordinator?.turnContext ?? "", /Previous Board run interruption and resume brief/);
		assert.match(resumedCoordinator?.turnContext ?? "", /The previous Board run failed/);
		assert.match(resumedCoordinator?.turnContext ?? "", /Coordinator RPC failed after writing a file/);
	} finally {
		await orchestrator.shutdown();
		rmSync(sideEffectDir, { recursive: true, force: true });
		db.close();
	}
});

test("Coordinator tool activity suppresses retry when persisting its start event fails", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const sideEffectDir = mkdtempSync(join(tmpdir(), "pa-board-event-write-failure-"));
	const sideEffectPath = join(sideEffectDir, "external-operation.txt");
	const appendEvent = store.appendEvent.bind(store);
	let failedToolStartWrites = 0;
	store.appendEvent = (input) => {
		if (input.eventType === "tool_start" && input.agentId === "coordinator") {
			failedToolStartWrites += 1;
			throw new Error("Injected tool_start persistence failure");
		}
		return appendEvent(input);
	};
	const { orchestrator, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, emitEvent }) {
			if (agentId !== "coordinator") return;
			try {
				emitEvent({
					type: "tool_execution_start",
					toolCallId: "coordinator_file_write",
					toolName: "write",
					args: { path: sideEffectPath },
				});
			} catch {
				// The simulated external tool can continue after telemetry persistence fails.
			}
			writeFileSync(sideEffectPath, "External operation completed despite telemetry failure.\n", "utf8");
			throw new Error("Coordinator RPC failed after an unrecorded file write");
		},
	});

	try {
		const matter = store.createMatter({
			title: "Coordinator tool event persistence failure",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const result = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Write a file and report the result",
		});
		assert.match(result.replyText, /可能已产生未完整记录的文件或外部副作用/);
		assert.equal(turnCounts.get("coordinator"), 1);
		assert.equal(failedToolStartWrites, 1);
		assert.equal(readFileSync(sideEffectPath, "utf8"), "External operation completed despite telemetry failure.\n");
		const alerts = store.listEvents(matter.id, { eventType: "monitor_alert", order: "asc" }).events;
		assert.ok(alerts.some((event) => event.payload.reason === "worker_execution_failed"));
		assert.equal(
			alerts.some((event) => event.payload.reason === "coordinator_retry"),
			false,
		);
	} finally {
		await orchestrator.shutdown();
		rmSync(sideEffectDir, { recursive: true, force: true });
		db.close();
	}
});

test("HTTP Board post during an active run wakes the mentioned worker once", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const owner = store.createUser({
		email: "board-wake@example.com",
		displayName: "Board Owner",
		password: "password-123",
		platformRole: "user",
	});
	const org = store.upsertOrganization({ name: "Board Wake Org", createdByUserId: owner.id });
	store.upsertOrgMember({ orgId: org.id, userId: owner.id, orgRole: "org_owner" });
	const ownerCookie = `pa_session=${store.createSession(owner.id).rawToken}`;
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator, launches } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-http-wake",
					boardRole: "builder",
					brief: "Handle new Board posts while working",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-http-wake"],
					summary: "Initial assignment",
				});
				return;
			}
			if (agentId === "builder-http-wake" && turnIndex === 1) {
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Confirm the public field name",
				});
				signalBuilderStarted();
				await builderGate;
				return;
			}
			if (agentId === "builder-http-wake" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["coordinator"],
					summary: "Processed the concurrent owner update",
				});
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Concurrent post processed",
				});
				return { assistantText: "Concurrent post processed" };
			}
		},
	});
	const previewManager = new PreviewManager();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager,
		requireAuth: true,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;
	const emittedPosts: number[] = [];

	try {
		const matter = store.createMatter({
			title: "Concurrent HTTP Board post",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const dispatch = orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Start the Board run",
			onBoardPostCreated: ({ post }) => emittedPosts.push(post.postNo),
		});
		await builderStarted;

		const postResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-http-wake"],
				summary: "Owner answered the concurrent clarification",
				body: "Preserve the existing public field name.",
			}),
		});
		assert.equal(postResponse.status, 201);
		const duplicateAnswerResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-http-wake"],
				summary: "Owner answered the concurrent clarification",
				body: "Preserve the existing public field name.",
			}),
		});
		assert.equal(duplicateAnswerResponse.status, 201);
		releaseBuilder();
		const result = await dispatch;

		assert.equal(result.replyText, "Concurrent post processed");
		assert.equal(store.getMatter(matter.id)?.status, "open");
		const builderLaunches = launches.filter((launch) => launch.agentId === "builder-http-wake");
		assert.equal(builderLaunches.length, 2);
		assert.ok(builderLaunches[1]?.turnContext.includes("Owner answered the concurrent clarification"));
		assert.deepEqual(
			emittedPosts.filter((postNo) => postNo === 3),
			[3],
		);
		assert.deepEqual(
			emittedPosts.filter((postNo) => postNo === 4),
			[4],
		);
		assert.equal(store.getBoardPost(matter.id, 3)?.summary, store.getBoardPost(matter.id, 4)?.summary);
		assert.equal(store.getBoardMember(matter.id, "builder-http-wake")?.lastReadPostNo, 4);
	} finally {
		releaseBuilder();
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});

test("answer arriving after cancellation is resumed from its unread Board post", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const owner = store.createUser({
		email: "board-cancel-answer@example.com",
		displayName: "Board Owner",
		password: "password-123",
		platformRole: "user",
	});
	const org = store.upsertOrganization({ name: "Board Cancel Answer Org", createdByUserId: owner.id });
	store.upsertOrgMember({ orgId: org.id, userId: owner.id, orgRole: "org_owner" });
	const ownerCookie = `pa_session=${store.createSession(owner.id).rawToken}`;
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator, launches, turnCounts } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-cancel-answer",
					boardRole: "builder",
					brief: "Ask for a decision and resume after cancellation",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-cancel-answer"],
					summary: "Initial work before user cancellation",
				});
				return;
			}
			if (agentId === "builder-cancel-answer" && turnIndex === 1) {
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Confirm behavior before implementation",
				});
				signalBuilderStarted();
				await builderGate;
				return;
			}
			if (agentId === "builder-cancel-answer" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "handoff",
					mentions: ["coordinator"],
					summary: "Continued after the cancellation-race answer",
				});
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Resumed after the cancellation-race answer",
				});
				return { assistantText: "Resumed after the cancellation-race answer" };
			}
		},
	});
	const previewManager = new PreviewManager();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager,
		requireAuth: true,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;
	let matterId = "";

	try {
		const createResponse = await fetch(`${baseUrl}/api/matters`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				prompt: "Start the Board run",
				orgId: org.id,
				collaborationMode: "board",
				coordinatorMemberId: "product-manager",
			}),
		});
		assert.equal(createResponse.status, 202);
		const created = (await createResponse.json()) as { matter: { id: string } };
		matterId = created.matter.id;
		await builderStarted;

		const cancellation = orchestrator.abortMatter(matterId);
		const answer = fetch(`${baseUrl}/api/matters/${matterId}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-cancel-answer"],
				summary: "Owner answers while cancellation is settling",
				body: "Keep the existing public field name.",
			}),
		});
		for (let attempt = 0; attempt < 100 && store.getLatestBoardPostNo(matterId) < 3; attempt += 1) {
			await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
		}
		assert.equal(store.getLatestBoardPostNo(matterId), 3);
		releaseBuilder();
		assert.equal(await cancellation, true);
		assert.equal((await answer).status, 201);

		for (let attempt = 0; attempt < 100; attempt += 1) {
			if (turnCounts.get("builder-cancel-answer") === 2 && !orchestrator.isMatterRunning(matterId)) break;
			await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
		}
		assert.equal(turnCounts.get("builder-cancel-answer"), 2);
		assert.equal(store.getMatter(matterId)?.status, "open");
		assert.ok(
			launches.some(
				(launch) =>
					launch.agentId === "builder-cancel-answer" &&
					launch.turnContext.includes("Owner answers while cancellation is settling"),
			),
		);
		assert.equal(store.getBoardMember(matterId, "builder-cancel-answer")?.lastReadPostNo, 3);
		const messages = store.listMessages(matterId, "user");
		assert.ok(messages.some((message) => message.metadata?.cancelReason === "user"));
		assert.equal(messages.at(-1)?.content, "Resumed after the cancellation-race answer");
		assert.equal(store.getBoardPost(matterId, 3)?.summary, "Owner answers while cancellation is settling");
	} finally {
		releaseBuilder();
		await orchestrator.shutdown();
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});

test("answer queued before cancellation remains unread for the next explicit run", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const owner = store.createUser({
		email: "board-answer-cancel@example.com",
		displayName: "Board Owner",
		password: "password-123",
		platformRole: "user",
	});
	const org = store.upsertOrganization({ name: "Board Answer Cancel Org", createdByUserId: owner.id });
	store.upsertOrgMember({ orgId: org.id, userId: owner.id, orgRole: "org_owner" });
	const ownerCookie = `pa_session=${store.createSession(owner.id).rawToken}`;
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator, launches } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, turnIndex, callTool }) {
			if (agentId === "coordinator" && turnIndex === 1) {
				await callTool("spawn_board_agent", {
					agentId: "builder-answer-cancel",
					boardRole: "builder",
					brief: "Wait for a human decision before continuing",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-answer-cancel"],
					summary: "Initial work before answer-first cancellation",
				});
				return;
			}
			if (agentId === "builder-answer-cancel" && turnIndex === 1) {
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Choose whether the public field remains optional",
				});
				signalBuilderStarted();
				await builderGate;
				return;
			}
			if (agentId === "coordinator" && turnIndex === 2) {
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Explicit continuation read the preserved human answer",
				});
				return { assistantText: "Explicit continuation read the preserved human answer" };
			}
		},
	});
	const previewManager = new PreviewManager();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager,
		requireAuth: true,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;

	try {
		const matter = store.createMatter({
			title: "Board answer before cancellation",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const firstRun = orchestrator.dispatchMatter({ matterId: matter.id, prompt: "Start and ask for a decision" });
		await builderStarted;

		const answerResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/board/posts`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({
				kind: "clarification",
				mentions: ["builder-answer-cancel"],
				summary: "Owner chooses to keep the field optional",
			}),
		});
		assert.equal(answerResponse.status, 201);
		assert.equal(store.getLatestBoardPostNo(matter.id), 3);
		const cancellation = orchestrator.abortMatter(matter.id);
		releaseBuilder();
		assert.equal(await cancellation, true);
		const interruptedRun = await firstRun;

		assert.match(interruptedRun.replyText, /已中断执行/);
		assert.equal(store.getBoardMember(matter.id, "builder-answer-cancel")?.lastReadPostNo, 0);
		assert.equal(store.getBoardPost(matter.id, 3)?.summary, "Owner chooses to keep the field optional");
		assert.ok(
			store
				.listEvents(matter.id, { eventType: "monitor_alert" })
				.events.some((event) => event.payload.reason === "user_cancelled"),
		);

		const resumed = await orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Continue after checking the interrupted work",
		});
		assert.equal(resumed.replyText, "Explicit continuation read the preserved human answer");
		assert.ok(
			launches.some(
				(launch) =>
					launch.agentId === "coordinator" &&
					launch.turnContext.includes("Owner chooses to keep the field optional"),
			),
		);
	} finally {
		releaseBuilder();
		await orchestrator.shutdown();
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});

test("Board worker session survives orchestrator restart and explicit recovery", async () => {
	const root = mkdtempSync(join(tmpdir(), "pa-board-session-restart-"));
	const dbPath = join(root, "personal-agent.db");
	const sessionDir = join(root, "sessions");
	mkdirSync(sessionDir, { recursive: true });
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	let db = openPersonalAgentDatabase(dbPath);
	let store = new PersonalAgentStore(db);
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	const matter = store.createMatter({
		title: "Board session recovery",
		leadMemberId: "product-manager",
		collaborationMode: "board",
		coordinatorMemberId: "product-manager",
		orgId: org.id,
	});
	const firstHost = createBoardTestOrchestrator({
		store,
		templates,
		sessionDir,
		noSession: false,
		async onWorkerTurn({ agentId, callTool }) {
			if (agentId !== "coordinator") return;
			await callTool("post_to_board", {
				kind: "summary",
				mentions: [],
				summary: "First host recorded a checkpoint",
			});
			return { assistantText: "First host recorded a checkpoint" };
		},
	});
	let secondHost: ReturnType<typeof createBoardTestOrchestrator> | undefined;
	try {
		const firstResult = await firstHost.orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Start the Board run",
		});
		assert.equal(firstResult.replyText, "First host recorded a checkpoint");
		const firstSession = store.listWorkerSessions({ matterId: matter.id })[0];
		assert.ok(firstSession?.sessionFile);
		assert.equal(store.getBoardMember(matter.id, "coordinator")?.status, "waiting");

		store.updateBoardMemberState(matter.id, "coordinator", { status: "working" });
		db.prepare("UPDATE worker_sessions SET status = 'active' WHERE id = ?").run(firstSession.id);
		await firstHost.orchestrator.shutdown();
		db.close();

		db = openPersonalAgentDatabase(dbPath);
		store = new PersonalAgentStore(db);
		const recovered = store.markWorkingBoardMembersInterrupted(matter.id);
		assert.deepEqual(
			recovered.map((member) => member.agentId),
			["coordinator"],
		);
		assert.equal(store.getBoardMember(matter.id, "coordinator")?.status, "stopped");
		store.updateBoardMemberState(matter.id, "coordinator", { status: "waiting" });
		secondHost = createBoardTestOrchestrator({
			store,
			templates,
			sessionDir,
			noSession: false,
			async onWorkerTurn({ agentId, callTool }) {
				if (agentId !== "coordinator") return;
				await callTool("post_to_board", {
					kind: "summary",
					mentions: [],
					summary: "Explicit recovery reused the saved worker session",
				});
				return { assistantText: "Explicit recovery reused the saved worker session" };
			},
		});
		const resumed = await secondHost.orchestrator.dispatchMatter({
			matterId: matter.id,
			prompt: "Continue after reviewing the interrupted work",
		});

		assert.equal(resumed.replyText, "Explicit recovery reused the saved worker session");
		assert.equal(secondHost.launches[0]?.sessionFile, firstSession.sessionFile);
		assert.match(secondHost.launches[0]?.turnContext ?? "", /Previous Board run interruption and resume brief/);
		assert.match(secondHost.launches[0]?.turnContext ?? "", /host stopped unexpectedly/);
		assert.ok(store.getBoardPost(matter.id, 2));
	} finally {
		await firstHost.orchestrator.shutdown();
		await secondHost?.orchestrator.shutdown();
		db.close();
		rmSync(root, { recursive: true, force: true });
	}
});

test("host shutdown drops an incomplete Board HTTP request before settling the active run", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const org = store.ensureDefaultOrganization();
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, callTool }) {
			if (agentId === "coordinator") {
				await callTool("spawn_board_agent", {
					agentId: "builder-shutdown-inflight",
					boardRole: "builder",
					brief: "Work remains active while the host closes its listener",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-shutdown-inflight"],
					summary: "Assignment stays unread during shutdown",
				});
				return;
			}
			if (agentId === "builder-shutdown-inflight") {
				signalBuilderStarted();
				await builderGate;
			}
		},
	});
	const previewManager = new PreviewManager();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager,
		requireAuth: false,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;
	let signalPartialPostAccepted!: () => void;
	const partialPostAccepted = new Promise<void>((resolveAccepted) => {
		signalPartialPostAccepted = resolveAccepted;
	});

	try {
		const matter = store.createMatter({
			title: "Board listener shutdown boundary",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const postPath = `/api/matters/${encodeURIComponent(matter.id)}/board/posts`;
		server.on("request", (incoming) => {
			if (incoming.method === "POST" && incoming.url === postPath) signalPartialPostAccepted();
		});
		const dispatchResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/messages`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ prompt: "Start Board work before listener shutdown", mode: "dispatch" }),
		});
		assert.equal(dispatchResponse.status, 202);
		await builderStarted;

		const partialRequest = httpRequest(`${baseUrl}${postPath}`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "Content-Length": "120" },
		});
		const partialRequestResult = new Promise<number | null>((resolveResult) => {
			partialRequest.once("response", (response) => {
				response.resume();
				response.once("end", () => resolveResult(response.statusCode ?? null));
				response.once("aborted", () => resolveResult(null));
			});
			partialRequest.once("error", () => resolveResult(null));
		});
		partialRequest.write('{"kind":"clarification","mentions":["builder-shutdown-inflight"],"summary":"incomplete');
		await partialPostAccepted;

		const listenerClosed = closeHttpServer(server);
		const latePostResponse = await fetch(`${baseUrl}${postPath}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ kind: "clarification", summary: "Request after listener close" }),
		})
			.then((response) => response.status)
			.catch(() => null);
		const shutdown = orchestrator.shutdown();
		releaseBuilder();
		await Promise.all([shutdown, listenerClosed]);
		assert.notEqual(await partialRequestResult, 201);
		assert.equal(latePostResponse, null);
		assert.equal(store.getLatestBoardPostNo(matter.id), 1);
		assert.equal(store.getBoardPost(matter.id, 1)?.summary, "Assignment stays unread during shutdown");
		assert.equal(store.getBoardMember(matter.id, "builder-shutdown-inflight")?.lastReadPostNo, 0);
		assert.match(store.listMessages(matter.id, "user").at(-1)?.content ?? "", /服务关闭中断/);
		assert.ok(
			store
				.listEvents(matter.id, { eventType: "monitor_alert" })
				.events.some((event) => event.payload.reason === "host_shutdown_interrupted"),
		);
	} finally {
		releaseBuilder();
		await orchestrator.shutdown();
		await previewManager.stopAll();
		if (server.listening) await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});

test("Board answers accepted during shutdown stay unread without a failed auto-resume", async () => {
	const db = openPersonalAgentDatabase(":memory:");
	const store = new PersonalAgentStore(db);
	const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
	for (const tpl of templates) {
		store.upsertMember({
			id: tpl.id,
			templateId: tpl.id,
			displayName: tpl.name,
			roleTitle: tpl.title,
			isPrimaryContact: tpl.isPrimaryContact,
			keywords: tpl.keywords,
		});
	}
	const owner = store.createUser({
		email: "board-answer-shutdown@example.com",
		displayName: "Board Owner",
		password: "password-123",
		platformRole: "user",
	});
	const org = store.upsertOrganization({ name: "Board Answer Shutdown Org", createdByUserId: owner.id });
	store.upsertOrgMember({ orgId: org.id, userId: owner.id, orgRole: "org_owner" });
	const ownerCookie = `pa_session=${store.createSession(owner.id).rawToken}`;
	let releaseBuilder!: () => void;
	let signalBuilderStarted!: () => void;
	const builderGate = new Promise<void>((resolveGate) => {
		releaseBuilder = resolveGate;
	});
	const builderStarted = new Promise<void>((resolveStarted) => {
		signalBuilderStarted = resolveStarted;
	});
	const { orchestrator, launches } = createBoardTestOrchestrator({
		store,
		templates,
		async onWorkerTurn({ agentId, callTool }) {
			if (agentId === "coordinator") {
				await callTool("spawn_board_agent", {
					agentId: "builder-shutdown-answer",
					boardRole: "builder",
					brief: "Wait for a human decision during host shutdown",
				});
				await callTool("post_to_board", {
					kind: "assign",
					mentions: ["builder-shutdown-answer"],
					summary: "Start work that needs a decision",
				});
				return;
			}
			if (agentId === "builder-shutdown-answer") {
				await callTool("post_to_board", {
					kind: "clarification",
					mentions: ["user"],
					summary: "Confirm the public field behavior",
				});
				signalBuilderStarted();
				await builderGate;
			}
		},
	});
	const previewManager = new PreviewManager();
	const { server } = createPersonalAgentServer({
		store,
		orchestrator,
		templates,
		dialogBroker: new DialogBroker(),
		previewManager,
		requireAuth: true,
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const baseUrl = `http://127.0.0.1:${address.port}`;

	try {
		const matter = store.createMatter({
			title: "Board answer during shutdown",
			leadMemberId: "product-manager",
			collaborationMode: "board",
			coordinatorMemberId: "product-manager",
			orgId: org.id,
		});
		const dispatchResponse = await fetch(`${baseUrl}/api/matters/${matter.id}/messages`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: ownerCookie },
			body: JSON.stringify({ prompt: "Start the Board work", mode: "dispatch" }),
		});
		assert.equal(dispatchResponse.status, 202);
		await builderStarted;

		const shutdown = orchestrator.shutdown();
		assert.equal(orchestrator.isShuttingDown(), true);
		const answerResponsePromises = [
			"Keep the public field optional",
			"Preserve the existing default for older clients",
		].map((summary) =>
			fetch(`${baseUrl}/api/matters/${matter.id}/board/posts`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Cookie: ownerCookie },
				body: JSON.stringify({
					kind: "clarification",
					mentions: ["builder-shutdown-answer"],
					summary,
				}),
			}),
		);
		for (let attempt = 0; attempt < 100 && store.getLatestBoardPostNo(matter.id) < 4; attempt += 1) {
			await new Promise((resolveWait) => setTimeout(resolveWait, 10));
		}
		assert.deepEqual(
			[store.getBoardPost(matter.id, 3)?.summary, store.getBoardPost(matter.id, 4)?.summary].sort(),
			["Keep the public field optional", "Preserve the existing default for older clients"].sort(),
		);

		releaseBuilder();
		await shutdown;
		const answerResponses = await Promise.all(answerResponsePromises);
		assert.deepEqual(
			answerResponses.map((response) => response.status),
			[201, 201],
		);
		await new Promise<void>((resolveTurn) => setImmediate(resolveTurn));

		assert.equal(launches.length, 2);
		assert.equal(store.getBoardMember(matter.id, "builder-shutdown-answer")?.lastReadPostNo, 0);
		assert.deepEqual(
			[store.getBoardPost(matter.id, 3)?.summary, store.getBoardPost(matter.id, 4)?.summary].sort(),
			["Keep the public field optional", "Preserve the existing default for older clients"].sort(),
		);
		assert.ok(
			!store
				.listMessages(matter.id, "user")
				.some((message) => message.content.includes("Orchestrator is shutting down")),
		);
	} finally {
		releaseBuilder();
		await orchestrator.shutdown();
		await previewManager.stopAll();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		db.close();
	}
});
