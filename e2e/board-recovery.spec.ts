import { expect, test } from "@playwright/test";
import { createServer, type ServerResponse } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadRoleTemplatesFromDir, openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";
import { finishLocalChatResponse } from "./fixtures/board-model.ts";
import { type IsolatedPaServer, startIsolatedPaServer } from "./fixtures/server.ts";

let server: IsolatedPaServer | undefined;

test.beforeEach(async () => {
	server = await startIsolatedPaServer({ authMode: "personal", seedBoard: true });
});

test.afterEach(async () => {
	await server?.stop();
	server = undefined;
});

test("forced host termination explicitly resumes the Board Coordinator's real Pi session", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-real-pi-recovery-"));
	let fakeApi: ReturnType<typeof createServer> | undefined;
	let blockedResponse: ServerResponse | undefined;
	let currentServer: IsolatedPaServer | undefined;
	const modelRequests: string[] = [];
	let requestCount = 0;
	let signalInitialRequest: () => void = () => {};
	const initialRequest = new Promise<void>((resolve) => {
		signalInitialRequest = resolve;
	});
	let signalInterruptedRequest: () => void = () => {};
	const interruptedRequest = new Promise<void>((resolve) => {
		signalInterruptedRequest = resolve;
	});
	let signalResumedRequest: () => void = () => {};
	const resumedRequest = new Promise<void>((resolve) => {
		signalResumedRequest = resolve;
	});

	try {
		fakeApi = createServer(async (request, response) => {
			const bodyChunks: Buffer[] = [];
			for await (const chunk of request) bodyChunks.push(Buffer.from(chunk));
			modelRequests.push(Buffer.concat(bodyChunks).toString("utf8"));
			requestCount += 1;
			if (requestCount === 2) {
				blockedResponse = response;
				signalInterruptedRequest();
				return;
			}
			finishLocalChatResponse(response, requestCount);
			if (requestCount === 1) signalInitialRequest();
			if (requestCount === 3) signalResumedRequest();
		});
		await new Promise<void>((resolveListen, rejectListen) => {
			fakeApi?.once("error", rejectListen);
			fakeApi?.listen(0, "127.0.0.1", resolveListen);
		});
		const fakeApiAddress = fakeApi.address();
		if (!fakeApiAddress || typeof fakeApiAddress === "string") throw new Error("Local fake model endpoint did not start");
		const piAgentDir = join(persistentDir, "pi-agent");
		await mkdir(piAgentDir, { recursive: true });
		await writeFile(
			join(piAgentDir, "models.json"),
			JSON.stringify({
				providers: {
					localtest: {
						baseUrl: `http://127.0.0.1:${fakeApiAddress.port}/v1`,
						api: "openai-completions",
						apiKey: "local-test-key",
						models: [
							{
								id: "fake-chat",
								name: "Local fake chat model",
								reasoning: false,
								input: ["text"],
								contextWindow: 4096,
								maxTokens: 256,
							},
						],
					},
				},
			}),
		);

		const startServer = (seedBoard: boolean) =>
			startIsolatedPaServer({
				authMode: "personal",
				persistentRunDir: persistentDir,
				piOffline: false,
				seedBoard,
				seedInterruptedBoard: seedBoard,
				defaultModelSelection: { provider: "localtest", model: "fake-chat" },
			});
		currentServer = await startServer(true);
		server = currentServer;
		const matterId = currentServer.seededBoardMatterId;
		expect(matterId).toBeTruthy();
		const matterUrl = `${currentServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}`;

		await page.goto(`${currentServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);
		const initialDetailResponse = await page.request.get(matterUrl);
		const initialDetail = (await initialDetailResponse.json()) as { activeRun?: unknown | null };
		expect(initialDetail.activeRun).toBeNull();
		const initialDb = openPersonalAgentDatabase(currentServer.dbPath);
		try {
			expect(
				initialDb.prepare("SELECT owner_id FROM matter_execution_leases WHERE matter_id = ?").get(matterId!),
			).toBeUndefined();
		} finally {
			initialDb.close();
		}
		const initialDispatch = await page.request.post(`${matterUrl}/messages`, {
			data: { prompt: "Start the first Board Coordinator turn.", mode: "dispatch" },
		});
		expect(initialDispatch.status(), await initialDispatch.text()).toBe(202);
		await initialRequest;
		await expect(page.getByText("Local Board response 1")).toBeVisible();

		const readLatestCoordinatorSession = () => {
			const db = openPersonalAgentDatabase(currentServer!.dbPath);
			try {
				return db
					.prepare(
						`SELECT pi_session_id, session_file, status FROM worker_sessions
						 WHERE matter_id = ? AND member_id = 'product-manager' AND context_key LIKE '%board%'
						 ORDER BY rowid DESC LIMIT 1`,
					)
					.get(matterId!);
			} finally {
				db.close();
			}
		};
		const sessionBeforeCrash = readLatestCoordinatorSession();
		const sessionIdBeforeCrash =
			typeof sessionBeforeCrash?.pi_session_id === "string" ? sessionBeforeCrash.pi_session_id : null;
		expect(sessionIdBeforeCrash).toBeTruthy();
		expect(typeof sessionBeforeCrash?.session_file).toBe("string");

		const interruptedDispatch = await page.request.post(`${matterUrl}/messages`, {
			data: { prompt: "Continue Board work while the host is interrupted.", mode: "dispatch" },
		});
		expect(interruptedDispatch.status()).toBe(202);
		await interruptedRequest;
		const dbBeforeCrash = openPersonalAgentDatabase(currentServer.dbPath);
		try {
			const lease = dbBeforeCrash
				.prepare("SELECT owner_pid FROM matter_execution_leases WHERE matter_id = ?")
				.get(matterId!);
			const activeSession = dbBeforeCrash
				.prepare(
					`SELECT pi_session_id, status FROM worker_sessions
					 WHERE matter_id = ? AND member_id = 'product-manager' AND context_key LIKE '%board%'
					 ORDER BY rowid DESC LIMIT 1`,
				)
				.get(matterId!);
			expect(Number(lease?.owner_pid)).toBe(currentServer.pid);
			expect(activeSession?.status).toBe("active");
			expect(activeSession?.pi_session_id).toBe(sessionIdBeforeCrash);
		} finally {
			dbBeforeCrash.close();
		}

		await currentServer.killHard();
		server = undefined;
		currentServer = undefined;
		blockedResponse?.destroy();
		await new Promise((resolveWait) => setTimeout(resolveWait, 250));

		currentServer = await startServer(false);
		server = currentServer;
		const recoveredBoardResponse = await page.request.get(
			`${currentServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/board`,
		);
		expect(recoveredBoardResponse.ok()).toBe(true);
		const recoveredBoard = (await recoveredBoardResponse.json()) as {
			members: Array<{ agentId: string; status: string }>;
		};
		expect(recoveredBoard.members.find((member) => member.agentId === "coordinator")?.status).toBe("stopped");
		const recoveryDb = openPersonalAgentDatabase(currentServer.dbPath);
		try {
			const recoveredEvents = new PersonalAgentStore(recoveryDb).listEvents(matterId!, {
				eventType: "monitor_alert",
				order: "asc",
			}).events;
			expect(
				recoveredEvents.some(
					(event) =>
						event.payload.reason === "host_restart_interrupted" &&
						Array.isArray(event.payload.interruptedAgentIds) &&
						event.payload.interruptedAgentIds.includes("coordinator"),
				),
			).toBe(true);
		} finally {
			recoveryDb.close();
		}
		await page.goto(`${currentServer.baseUrl}/#/chats/${encodeURIComponent(matterId!)}`);

		const resumedDispatch = await page.request.post(
			`${currentServer.baseUrl}/api/matters/${encodeURIComponent(matterId!)}/messages`,
			{ data: { prompt: "Explicitly resume the interrupted Board work.", mode: "dispatch" } },
		);
		expect(resumedDispatch.status()).toBe(202);
		await resumedRequest;
		await expect(page.getByText("Local Board response 3")).toBeVisible();
		const resumedSession = readLatestCoordinatorSession();
		expect(resumedSession?.pi_session_id).toBe(sessionIdBeforeCrash);
		expect(resumedSession?.status).toBe("idle");
		expect(modelRequests[2]).toContain("Local Board response 1");
		expect(requestCount).toBe(3);
	} finally {
		await currentServer?.stop();
		server = undefined;
		if (fakeApi?.listening) await new Promise<void>((resolveClose) => fakeApi?.close(() => resolveClose()));
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("forced host termination is recovered after reusing the same database", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-crash-recovery-"));
	let matterId = "";

	try {
		server = await startIsolatedPaServer({ authMode: "personal", persistentRunDir: persistentDir });
		const crashedServer = server;
		const db = openPersonalAgentDatabase(crashedServer.dbPath);
		try {
			const store = new PersonalAgentStore(db);
			const templates = await loadRoleTemplatesFromDir(resolve(process.cwd(), "roles"));
			for (const template of templates) {
				store.upsertMember({
					id: template.id,
					templateId: template.id,
					displayName: template.name,
					roleTitle: template.title,
					isPrimaryContact: template.isPrimaryContact,
					keywords: template.keywords,
				});
			}
			const org = store.ensureDefaultOrganization();
			const matter = store.createMatter({
				title: "Board forced termination recovery",
				leadMemberId: "product-manager",
				collaborationMode: "board",
				coordinatorMemberId: "product-manager",
				orgId: org.id,
			});
			matterId = matter.id;
			store.upsertBoardMember({
				matterId,
				agentId: "coordinator",
				sourceMemberId: "product-manager",
				displayName: "Coordinator",
				boardRole: "coordinator",
				status: "waiting",
			});
			store.upsertBoardMember({
				matterId,
				agentId: "builder-crash",
				displayName: "Interrupted Builder",
				boardRole: "builder",
				status: "working",
				activePostNo: 1,
			});
			store.createBoardPost({
				matterId,
				authorType: "agent",
				authorId: "coordinator",
				kind: "assign",
				mentions: ["builder-crash"],
				summary: "Unfinished assignment survives the host crash",
			});
			db.prepare("INSERT INTO matter_execution_leases (matter_id, owner_id, owner_pid) VALUES (?, ?, ?)").run(
				matterId,
				"crashed-host-owner",
				crashedServer.pid,
			);
		} finally {
			db.close();
		}
		await crashedServer.killHard();

		server = await startIsolatedPaServer({ authMode: "personal", persistentRunDir: persistentDir });
		const restartedServer = server;
		const boardUrl = restartedServer.baseUrl + "/api/matters/" + encodeURIComponent(matterId) + "/board";
		const recoveredResponse = await page.request.get(boardUrl);
		expect(recoveredResponse.ok()).toBe(true);
		const recoveredSnapshot = (await recoveredResponse.json()) as {
			members: Array<{ agentId: string; status: string; lastReadPostNo: number }>;
			latestPostNo: number;
		};
		expect(recoveredSnapshot.members.find((member) => member.agentId === "builder-crash")).toMatchObject({
			status: "stopped",
			lastReadPostNo: 0,
		});
		expect(recoveredSnapshot.latestPostNo).toBe(1);

		await page.goto(restartedServer.baseUrl + "/#/chats/" + encodeURIComponent(matterId));
		await expect(page.getByText(/宿主在上次运行期间意外停止，Board 协作已中断/)).toBeVisible();
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		await pane.getByRole("tab", { name: "事件轨迹" }).click();
		const recoveryEvent = pane
			.locator(".board-event-row.is-alert")
			.filter({ hasText: "上次 Board 运行可能已中断" });
		await expect(recoveryEvent).toBeVisible();
		await expect(recoveryEvent).toContainText("检查未处理帖子与外部操作后再手动恢复");

		await pane.getByRole("tab", { name: "成员" }).click();
		const interruptedMember = pane.locator(".board-member-card", { hasText: "@builder-crash" });
		await interruptedMember.getByText("成员详情与操作", { exact: true }).click();
		await interruptedMember.getByRole("button", { name: "恢复" }).click();
		await expect(interruptedMember.getByRole("button", { name: "暂停" })).toBeVisible();
	} finally {
		await server?.stop();
		server = undefined;
		await rm(persistentDir, { recursive: true, force: true });
	}
});

test("pending Board clarification survives host restart and remains answerable", async ({ page }) => {
	await server?.stop();
	server = undefined;
	const persistentDir = await mkdtemp(join(tmpdir(), "pa-board-pending-clarification-restart-"));
	let matterId = "";

	try {
		server = await startIsolatedPaServer({ authMode: "personal", persistentRunDir: persistentDir });
		const firstServer = server;
		const db = openPersonalAgentDatabase(firstServer.dbPath);
		try {
			const store = new PersonalAgentStore(db);
			const org = store.ensureDefaultOrganization();
			const matter = store.createMatter({
				title: "Board pending clarification restart",
				leadMemberId: "product-manager",
				collaborationMode: "board",
				coordinatorMemberId: "product-manager",
				orgId: org.id,
			});
			matterId = matter.id;
			store.upsertBoardMember({
				matterId,
				agentId: "coordinator",
				sourceMemberId: "product-manager",
				displayName: "Coordinator",
				boardRole: "coordinator",
				status: "waiting",
			});
			store.upsertBoardMember({
				matterId,
				agentId: "builder-clarification",
				sourceMemberId: "engineering-manager",
				displayName: "Builder waiting for a human decision",
				boardRole: "builder",
				status: "working",
				activePostNo: 1,
			});
			store.upsertBoardMember({
				matterId,
				agentId: "builder-unlinked",
				displayName: "Builder with missing decision link",
				boardRole: "builder",
				status: "blocked_human",
			});
			store.createBoardPost({
				matterId,
				authorType: "agent",
				authorId: "coordinator",
				kind: "assign",
				mentions: ["builder-clarification"],
				summary: "Check the configuration contract",
			});
			const clarification = store.createBoardPost({
				matterId,
				authorType: "agent",
				authorId: "builder-clarification",
				kind: "clarification",
				mentions: ["user"],
				summary: "Should the existing config remain compatible?",
				body: "The migration changes a default. Please confirm whether compatibility takes priority.",
			});
			store.updateBoardMemberState(matterId, "builder-clarification", {
				status: "blocked_human",
				lastReadPostNo: 1,
			});
			store.updateMatterStatus(matterId, "waiting_user");
			store.appendMessage({
				matterId,
				channel: "user",
				senderType: "member",
				senderId: "product-manager",
				content: `${clarification.summary}\n\n${clarification.body}`,
				metadata: {
					boardPostNo: clarification.postNo,
					humanDecision: {
						version: 1,
						status: "pending",
						revision: 1,
						requests: [
							{
								id: `bclar_${clarification.postNo}`,
								kind: "clarification",
								question: clarification.summary,
								context: clarification.body,
							},
						],
					},
				},
			});
			// A later post by the same member has no saved decision link and must not be selected.
			store.createBoardPost({
				matterId,
				authorType: "agent",
				authorId: "builder-clarification",
				kind: "clarification",
				mentions: ["user"],
				summary: "Unlinked clarification must not replace the pending decision",
			});
		} finally {
			db.close();
		}

		await firstServer.killHard();
		server = await startIsolatedPaServer({
			authMode: "personal",
			persistentRunDir: persistentDir,
			port: firstServer.port,
		});
		const restartedServer = server;
		const boardUrl = `${restartedServer.baseUrl}/api/matters/${encodeURIComponent(matterId)}/board`;
		const snapshotResponse = await page.request.get(boardUrl);
		expect(snapshotResponse.ok()).toBe(true);
		const snapshot = (await snapshotResponse.json()) as {
			members: Array<{ agentId: string; status: string; lastReadPostNo: number }>;
			latestPostNo: number;
		};
		expect(snapshot.members.find((member) => member.agentId === "builder-clarification")).toMatchObject({
			status: "blocked_human",
			lastReadPostNo: 1,
		});
		expect(snapshot.latestPostNo).toBe(3);

		const recoveredDb = openPersonalAgentDatabase(restartedServer.dbPath);
		try {
			const recoveredStore = new PersonalAgentStore(recoveredDb);
			expect(recoveredStore.getMatter(matterId)?.status).toBe("waiting_user");
			expect(
				recoveredStore.listEvents(matterId, { eventType: "monitor_alert" }).events.some(
					(event) => event.payload.reason === "host_restart_interrupted",
				),
			).toBe(false);
		} finally {
			recoveredDb.close();
		}

		await page.goto(`${restartedServer.baseUrl}/#/chats/${encodeURIComponent(matterId)}`);
		await expect(page.getByText("Should the existing config remain compatible?", { exact: true })).toBeVisible();
		const strip = page.getByRole("region", { name: "公告板协作状态" });
		await strip.getByRole("button", { name: "打开看板" }).click();
		const pane = page.getByRole("complementary", { name: "团队公告板面板" });
		const overview = pane.getByRole("region", { name: "协作概览" });
		await expect(overview).toContainText("需要你处理 · 2");
		await expect(overview).toContainText("Builder with missing decision link 等待人工确认，无法确定关联澄清帖");
		await expect(overview).not.toContainText("Unlinked clarification");
		await overview.getByRole("button", { name: /Should the existing config remain compatible\?/ }).click();
		await expect(pane.getByRole("tab", { name: /公告板/ })).toHaveAttribute("aria-selected", "true");
		await expect(pane.getByText("Should the existing config remain compatible?")).toBeVisible();
		await pane.getByRole("tab", { name: "成员" }).click();
		await expect(pane.locator(".board-member-card", { hasText: "@builder-clarification" })).toContainText(
			"待人工确认",
		);
		await pane.getByRole("tab", { name: "公告板" }).click();
		await expect(pane.getByText("Should the existing config remain compatible?")).toBeVisible();

		const answerResponse = await page.request.post(`${boardUrl}/posts`, {
			data: {
				kind: "clarification",
				mentions: ["builder-clarification"],
				summary: "Keep the existing config compatible",
				body: "Preserve the current default and make the new behavior opt-in.",
				autoResume: false,
			},
		});
		expect(answerResponse.status()).toBe(201);
		await pane.getByPlaceholder("搜索 #帖号、作者、@提及或摘要…").fill("");
		await expect(pane.getByText("Keep the existing config compatible")).toBeVisible();
		await pane.getByRole("tab", { name: "成员" }).click();
		await expect(overview).toContainText("需要你处理 · 1");
		await expect(overview).not.toContainText("Should the existing config remain compatible?");
		const afterAnswerResponse = await page.request.get(boardUrl);
		const afterAnswer = (await afterAnswerResponse.json()) as {
			members: Array<{ agentId: string; status: string }>;
			latestPostNo: number;
		};
		expect(afterAnswer.members.find((member) => member.agentId === "builder-clarification")?.status).toBe("waiting");
		expect(afterAnswer.latestPostNo).toBe(4);
		const finalDb = openPersonalAgentDatabase(restartedServer.dbPath);
		try {
			expect(new PersonalAgentStore(finalDb).getMatter(matterId)?.status).toBe("open");
		} finally {
			finalDb.close();
		}
	} finally {
		await server?.stop();
		server = undefined;
		await rm(persistentDir, { recursive: true, force: true });
	}
});
