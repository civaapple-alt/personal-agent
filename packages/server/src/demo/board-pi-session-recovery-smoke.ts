import type { ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PiRpcWorker } from "@pa/pi-rpc";

const HELP = `Board Pi session recovery smoke

Starts Pi against a local fake OpenAI-compatible endpoint, sends one prompt, kills the Pi process,
and reopens the same session file. No external model service or credentials are used.

Usage: npm run demo:board:session-recovery [-- --help]
`;

if (process.argv.includes("--help")) {
	process.stdout.write(HELP);
	process.exit(0);
}

function getChildProcess(worker: PiRpcWorker): ChildProcess {
	const child = (worker as unknown as { child: ChildProcess | null }).child;
	if (!child) throw new Error("Pi RPC child process is not running");
	return child;
}

function openAiChunk(id: string, delta: Record<string, string>, finishReason: string | null = null): string {
	return JSON.stringify({
		id,
		object: "chat.completion.chunk",
		created: 1,
		model: "fake-chat",
		choices: [{ index: 0, delta, finish_reason: finishReason }],
	});
}

const root = await mkdtemp(join(tmpdir(), "pa-board-pi-session-recovery-"));
const cwd = join(root, "workspace");
const sessionDir = join(root, "sessions");
const piDir = join(root, "pi-agent");
await Promise.all([cwd, sessionDir, piDir].map((path) => mkdir(path, { recursive: true })));

let requestCount = 0;
const fakeApi = createServer((_request, response) => {
	requestCount += 1;
	const id = `chatcmpl-local-${requestCount}`;
	const answer = `Local fake response ${requestCount}`;
	response.writeHead(200, {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
		connection: "keep-alive",
	});
	response.write(`data: ${openAiChunk(id, { role: "assistant" })}\n\n`);
	response.write(`data: ${openAiChunk(id, { content: answer })}\n\n`);
	response.write(`data: ${openAiChunk(id, {}, "stop")}\n\n`);
	response.end("data: [DONE]\n\n");
});

await new Promise<void>((resolveListen, rejectListen) => {
	fakeApi.once("error", rejectListen);
	fakeApi.listen(0, "127.0.0.1", resolveListen);
});
const address = fakeApi.address();
if (!address || typeof address === "string") throw new Error("Local fake model endpoint did not start");

await writeFile(
	join(piDir, "models.json"),
	JSON.stringify({
		providers: {
			localtest: {
				baseUrl: `http://127.0.0.1:${address.port}/v1`,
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

const workerOptions = {
	cwd,
	sessionDir,
	provider: "localtest",
	model: "fake-chat",
	env: { PI_CODING_AGENT_DIR: piDir, PI_OFFLINE: "0" },
};
let firstWorker: PiRpcWorker | undefined = new PiRpcWorker(workerOptions);
let resumedWorker: PiRpcWorker | undefined;

try {
	await firstWorker.start();
	const firstResult = await firstWorker.runPromptAndWait("Say a short greeting.");
	const firstState = await firstWorker.getState();
	if (!firstState.sessionFile) throw new Error("Pi did not create a session file after the first prompt");

	const firstChild = getChildProcess(firstWorker);
	const firstExit = new Promise<void>((resolveExit, rejectExit) => {
		firstChild.once("error", rejectExit);
		firstChild.once("exit", () => resolveExit());
	});
	firstChild.kill("SIGKILL");
	await firstExit;
	firstWorker = undefined;

	resumedWorker = new PiRpcWorker({ ...workerOptions, sessionFile: firstState.sessionFile });
	await resumedWorker.start();
	const resumedState = await resumedWorker.getState();
	if (resumedState.sessionFile !== firstState.sessionFile || resumedState.sessionId !== firstState.sessionId) {
		throw new Error("Pi did not reopen the same session file and session ID after process termination");
	}
	const resumedResult = await resumedWorker.runPromptAndWait("Continue with a second short greeting.");
	const finalState = await resumedWorker.getState();
	if (finalState.sessionId !== firstState.sessionId || finalState.messageCount <= firstState.messageCount) {
		throw new Error("The resumed Pi session did not retain and extend its conversation history");
	}
	if (
		firstResult.assistantText !== "Local fake response 1" ||
		resumedResult.assistantText !== "Local fake response 2"
	) {
		throw new Error("Pi did not receive both expected local fake model responses");
	}
	if (requestCount !== 2) throw new Error(`Expected two local model requests, received ${requestCount}`);

	process.stdout.write(
		`${JSON.stringify({
			resumedSameSession: true,
			processWasKilled: true,
			sessionId: finalState.sessionId,
			messageCountBeforeRestart: firstState.messageCount,
			messageCountAfterResume: finalState.messageCount,
			localModelRequests: requestCount,
		})}\n`,
	);
} finally {
	await resumedWorker?.stop().catch(() => {});
	await firstWorker?.stop().catch(() => {});
	await new Promise<void>((resolveClose) => fakeApi.close(() => resolveClose()));
	await rm(root, { recursive: true, force: true });
}
