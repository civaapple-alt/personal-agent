import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelSelection } from "@pa/contracts/model-selection";
import { openPersonalAgentDatabase, PersonalAgentStore } from "@pa/server";

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const DEFAULT_E2E_SANDBOX_PASSWORD = "SandboxPassword123!";

export interface SandboxSeedAccount {
	email: string;
	role?: string;
	platformRole?: string;
	note?: string;
}

export interface IsolatedPaServerOptions {
	port?: number;
	authMode?: "personal" | "team-sandbox";
	livePi?: boolean;
	piOffline?: boolean;
	persistentRunDir?: string;
	defaultModelSelection?: ModelSelection;
	registerWorkspace?: {
		name: string;
		repoPath: string;
		defaultBranch?: string;
	};
}

export interface IsolatedPaServer {
	baseUrl: string;
	port: number;
	pid: number;
	tempDir: string;
	persistent: boolean;
	dbPath: string;
	registeredWorkspaceId: string | null;
	sandboxPassword: string;
	sandboxAccounts: SandboxSeedAccount[];
	stop: () => Promise<void>;
	killHard: () => Promise<void>;
}

async function allocateFreePort(): Promise<number> {
	return new Promise((resolvePort, rejectPort) => {
		const srv = createServer();
		srv.unref();
		srv.once("error", rejectPort);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			if (!addr || typeof addr === "string") {
				srv.close(() => rejectPort(new Error("Failed to allocate ephemeral TCP port")));
				return;
			}
			const port = addr.port;
			srv.close((closeErr) => {
				if (closeErr) rejectPort(closeErr);
				else resolvePort(port);
			});
		});
	});
}

async function prepareDatabasePreBoot(options: {
	dbPath: string;
	spacesDir: string;
	workspacesRoot: string;
	defaultModelSelection?: ModelSelection;
	registerWorkspace?: { name: string; repoPath: string; defaultBranch?: string };
}): Promise<{ registeredWorkspaceId: string | null }> {
	const db = openPersonalAgentDatabase(options.dbPath);
	try {
		const store = new PersonalAgentStore(db, { spacesDir: options.spacesDir });
		const resolvedOrgId = store.ensureDefaultOrganization().id;

		if (options.defaultModelSelection) {
			store.updatePlatformSettings({ defaultModelSelection: options.defaultModelSelection }, options.workspacesRoot);
		}

		let registeredWorkspaceId: string | null = null;
		if (options.registerWorkspace) {
			const ws = store.upsertWorkspace({
				orgId: resolvedOrgId,
				name: options.registerWorkspace.name,
				repoPath: options.registerWorkspace.repoPath,
				defaultBranch: options.registerWorkspace.defaultBranch ?? "main",
			});
			registeredWorkspaceId = ws.id;
		}

		return { registeredWorkspaceId };
	} finally {
		db.close();
	}
}

async function waitForServerReady(
	baseUrl: string,
	child: ChildProcess,
	logs: string[],
	timeoutMs = 15_000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	let lastError = "";
	while (Date.now() < deadline) {
		if (child.exitCode !== null) {
			throw new Error(`PA E2E server exited prematurely with code ${child.exitCode}.\nLogs:\n${logs.join("")}`);
		}
		try {
			const res = await fetch(`${baseUrl}/api/auth/session`);
			if (res.ok) return;
			lastError = `HTTP ${res.status}`;
		} catch (err) {
			lastError = err instanceof Error ? err.message : String(err);
		}
		await new Promise((r) => setTimeout(r, 150));
	}
	throw new Error(`Timed out waiting for PA server at ${baseUrl} (${lastError}).\nLogs:\n${logs.join("")}`);
}

/**
 * Boot an isolated Personal Agent host (never touches `.data/`).
 * Uses disposable `mkdtemp` by default, or preserves state/logs under `persistentRunDir` (`.data-e2e/runs/...`).
 */
export async function startIsolatedPaServer(options: IsolatedPaServerOptions = {}): Promise<IsolatedPaServer> {
	const authMode = options.authMode ?? "personal";
	const persistent = Boolean(options.persistentRunDir);
	const tempDir = options.persistentRunDir
		? resolve(options.persistentRunDir)
		: await mkdtemp(join(tmpdir(), "pa-e2e-"));
	await mkdir(tempDir, { recursive: true });

	const port = options.port ?? (await allocateFreePort());
	const baseUrl = `http://127.0.0.1:${port}`;
	const dbDir = options.persistentRunDir ? join(tempDir, "db") : tempDir;
	const spacesDir = join(tempDir, "spaces");
	const sessionDir = join(tempDir, options.persistentRunDir ? "sessions" : "pi-sessions");
	const defaultWorkspaceDir = join(tempDir, "default-workspace");
	const workspacesRoot = join(tempDir, "team-workspaces");
	const logsDir = join(tempDir, "logs");
	const serverLogPath = options.persistentRunDir ? join(logsDir, "server.log") : null;

	await Promise.all([
		mkdir(dbDir, { recursive: true }),
		mkdir(spacesDir, { recursive: true }),
		mkdir(sessionDir, { recursive: true }),
		mkdir(defaultWorkspaceDir, { recursive: true }),
		mkdir(workspacesRoot, { recursive: true }),
		...(options.persistentRunDir ? [mkdir(logsDir, { recursive: true })] : []),
	]);

	let dbPath = join(dbDir, "personal-agent.db");
	let sandboxWorkspacesRoot = workspacesRoot;
	let sandboxAccounts: SandboxSeedAccount[] = [];
	const sandboxPassword = DEFAULT_E2E_SANDBOX_PASSWORD;

	try {
		if (authMode === "team-sandbox") {
			const rawSummary = execFileSync(
				process.execPath,
				[
					resolve(ROOT_DIR, "scripts/start-team-sandbox.mjs"),
					"--seed-only",
					`--dir=${tempDir}`,
					`--password=${sandboxPassword}`,
				],
				{ cwd: ROOT_DIR, encoding: "utf8" },
			);
			const parsed = JSON.parse(rawSummary) as {
				dbPath: string;
				workspacesRoot: string;
				accounts?: SandboxSeedAccount[];
			};
			dbPath = parsed.dbPath;
			sandboxWorkspacesRoot = parsed.workspacesRoot;
			sandboxAccounts = parsed.accounts ?? [];
		}

		let registeredWorkspaceId: string | null = null;
		if (options.defaultModelSelection || options.registerWorkspace) {
			const prep = await prepareDatabasePreBoot({
				dbPath,
				spacesDir,
				workspacesRoot: sandboxWorkspacesRoot,
				defaultModelSelection: options.defaultModelSelection,
				registerWorkspace: options.registerWorkspace,
			});
			registeredWorkspaceId = prep.registeredWorkspaceId;
		}

		const childEnv: NodeJS.ProcessEnv = {
			...process.env,
			PA_HOST: "127.0.0.1",
			PORT: String(port),
			PA_REQUIRE_AUTH: authMode === "team-sandbox" ? "1" : "0",
			PA_DB_PATH: dbPath,
			PA_WORKSPACES_ROOT: sandboxWorkspacesRoot,
			PA_DEFAULT_WORKSPACE_DIR: defaultWorkspaceDir,
			PA_SESSION_DIR: sessionDir,
		};

		if (options.livePi) {
			childEnv.PA_LOCAL_PI_RESOURCES = "1";
			delete childEnv.PI_OFFLINE;
		} else {
			const piAgentDir = join(tempDir, "pi-agent");
			await mkdir(piAgentDir, { recursive: true });
			childEnv.PA_LOCAL_PI_RESOURCES = "0";
			childEnv.PI_CODING_AGENT_DIR = piAgentDir;
			if (options.piOffline === false) delete childEnv.PI_OFFLINE;
			else childEnv.PI_OFFLINE = "1";
		}

		const logs: string[] = [];
		const child = spawn(process.execPath, [resolve(ROOT_DIR, "apps/cli/src/main.ts")], {
			cwd: ROOT_DIR,
			env: childEnv,
			stdio: ["ignore", "pipe", "pipe"],
		});

		const pushLog = (chunk: Buffer) => {
			const text = chunk.toString("utf8");
			logs.push(text);
			if (logs.length > 100) logs.shift();
			if (serverLogPath) {
				appendFileSync(serverLogPath, text, "utf8");
			}
		};
		child.stdout?.on("data", pushLog);
		child.stderr?.on("data", pushLog);

		await waitForServerReady(baseUrl, child, logs);

		let stopped = false;
		const stop = async () => {
			if (stopped) return;
			stopped = true;
			try {
				if (child.exitCode === null) {
					child.kill("SIGTERM");
					await new Promise<void>((resolveStop) => {
						const timer = setTimeout(() => {
							if (child.exitCode === null) child.kill("SIGKILL");
							resolveStop();
						}, 5000);
						child.once("exit", () => {
							clearTimeout(timer);
							resolveStop();
						});
					});
				}
			} finally {
				if (!persistent) {
					await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
				}
			}
		};
		const killHard = async () => {
			if (stopped) return;
			stopped = true;
			if (child.exitCode !== null || child.signalCode !== null) return;
			const exited = new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
			child.kill("SIGKILL");
			await exited;
		};

		return {
			baseUrl,
			port,
			pid: child.pid ?? -1,
			tempDir,
			persistent,
			dbPath,
			registeredWorkspaceId,
			sandboxPassword,
			sandboxAccounts,
			stop,
			killHard,
		};
	} catch (error) {
		if (!persistent) {
			await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		}
		throw error;
	}
}
