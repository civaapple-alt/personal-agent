/**
 * Lightweight session-scoped background command service (P-1010 S4).
 *
 * Design boundaries:
 * - Independent of single-turn timeout and turn AbortSignal.
 * - Bounded in-memory tail output buffer (never persisted to SQLite; expires cleanly on restart).
 * - Explicitly does NOT hold WorkspaceWriteQueue locks (does not provide concurrent file-write isolation).
 * - Disposes entire process groups (detached + negative PID SIGTERM -> SIGKILL) on stop or server shutdown.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { BackgroundCommandDto, BackgroundCommandStatus } from "@pa/contracts";

const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_STOP_TIMEOUT_MS = 1500;
const MAX_RETAINED_COMMANDS = 100;

export interface StartBackgroundCommandInput {
	projectId: string | null;
	chatId: string;
	ownerInstanceName: string;
	command: string;
	cwd: string;
	maxOutputBytes?: number;
}

export interface BackgroundCommandOutputResult {
	command: BackgroundCommandDto;
	output: string;
}

export interface BackgroundCommandServiceOptions {
	maxOutputBytes?: number;
	onSettled?: (command: BackgroundCommandDto, outputTail: string) => void;
}

interface ManagedBackgroundCommand {
	id: string;
	projectId: string | null;
	chatId: string;
	ownerInstanceName: string;
	command: string;
	cwd: string;
	status: BackgroundCommandStatus;
	exitCode: number | null;
	signal: string | null;
	outputTruncated: boolean;
	outputBytes: number;
	startedAt: string;
	endedAt: string | null;
	maxOutputBytes: number;
	chunks: Buffer[];
	bufferedBytes: number;
	stopRequested: boolean;
	child: ChildProcess | null;
	exitPromise: Promise<void>;
}

function toDto(entry: ManagedBackgroundCommand): BackgroundCommandDto {
	return {
		id: entry.id,
		projectId: entry.projectId,
		chatId: entry.chatId,
		ownerInstanceName: entry.ownerInstanceName,
		command: entry.command,
		cwd: entry.cwd,
		status: entry.status,
		exitCode: entry.exitCode,
		signal: entry.signal,
		outputTruncated: entry.outputTruncated,
		outputBytes: entry.outputBytes,
		startedAt: entry.startedAt,
		endedAt: entry.endedAt,
	};
}

function readBufferedOutput(entry: ManagedBackgroundCommand, tailBytes?: number): string {
	if (entry.chunks.length === 0) return "";
	const combined = Buffer.concat(entry.chunks);
	if (typeof tailBytes === "number" && tailBytes > 0 && combined.length > tailBytes) {
		return combined.subarray(combined.length - tailBytes).toString("utf8");
	}
	return combined.toString("utf8");
}

function killProcessTree(child: ChildProcess, sig: NodeJS.Signals): void {
	const pid = child.pid;
	if (typeof pid === "number" && pid > 0) {
		try {
			// Negative PID kills the entire detached process group on POSIX.
			process.kill(-pid, sig);
			return;
		} catch {
			// Fallback to direct child signal (e.g. Windows or already exited group leader).
		}
	}
	try {
		child.kill(sig);
	} catch {
		// Process already exited.
	}
}

export class BackgroundCommandService {
	private readonly defaultMaxOutputBytes: number;
	private readonly onSettled?: (command: BackgroundCommandDto, outputTail: string) => void;
	private readonly entries = new Map<string, ManagedBackgroundCommand>();

	constructor(options: BackgroundCommandServiceOptions = {}) {
		this.defaultMaxOutputBytes = Math.max(1024, options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES);
		this.onSettled = options.onSettled;
	}

	start(input: StartBackgroundCommandInput): BackgroundCommandDto {
		const cmdText = input.command.trim();
		if (!cmdText) {
			throw new Error("background_command start 需要非空的 command");
		}
		const id = `bgcmd_${randomUUID().slice(0, 12)}`;
		const maxOutputBytes = Math.max(256, input.maxOutputBytes ?? this.defaultMaxOutputBytes);
		const now = new Date().toISOString();

		let resolveExit!: () => void;
		const exitPromise = new Promise<void>((res) => {
			resolveExit = res;
		});

		const child = spawn(cmdText, {
			cwd: input.cwd,
			shell: true,
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
		});

		const entry: ManagedBackgroundCommand = {
			id,
			projectId: input.projectId,
			chatId: input.chatId,
			ownerInstanceName: input.ownerInstanceName,
			command: cmdText,
			cwd: input.cwd,
			status: "running",
			exitCode: null,
			signal: null,
			outputTruncated: false,
			outputBytes: 0,
			startedAt: now,
			endedAt: null,
			maxOutputBytes,
			chunks: [],
			bufferedBytes: 0,
			stopRequested: false,
			child,
			exitPromise,
		};

		const appendChunk = (chunk: Buffer | string) => {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
			if (buf.length === 0) return;
			entry.outputBytes += buf.length;
			entry.chunks.push(buf);
			entry.bufferedBytes += buf.length;
			if (entry.bufferedBytes > entry.maxOutputBytes) {
				entry.outputTruncated = true;
				const combined = Buffer.concat(entry.chunks);
				const sliced = combined.subarray(combined.length - entry.maxOutputBytes);
				entry.chunks = [sliced];
				entry.bufferedBytes = sliced.length;
			}
		};

		child.stdout?.on("data", appendChunk);
		child.stderr?.on("data", appendChunk);

		let settled = false;
		const finalize = (exitCode: number | null, signal: NodeJS.Signals | null, errText?: string) => {
			if (settled) return;
			settled = true;
			if (errText) appendChunk(`\n[spawn error] ${errText}\n`);
			entry.exitCode = exitCode;
			entry.signal = signal;
			entry.endedAt = new Date().toISOString();
			entry.child = null;
			if (entry.stopRequested) {
				entry.status = "stopped";
			} else if (exitCode === 0) {
				entry.status = "completed";
			} else {
				entry.status = "failed";
			}
			resolveExit();
			const dto = toDto(entry);
			const tail = readBufferedOutput(entry, 2048);
			try {
				this.onSettled?.(dto, tail);
			} catch {
				// Never crash on observer callback failure.
			}
		};

		child.once("error", (err) => {
			finalize(null, null, err.message);
		});
		child.once("close", (code, sig) => {
			finalize(code, sig);
		});

		this.entries.set(id, entry);
		this.pruneOldFinished();
		return toDto(entry);
	}

	list(filter?: { projectId?: string | null; chatId?: string; ownerInstanceName?: string }): BackgroundCommandDto[] {
		const result: BackgroundCommandDto[] = [];
		for (const entry of this.entries.values()) {
			if (filter?.projectId !== undefined && entry.projectId !== filter.projectId) continue;
			if (filter?.chatId !== undefined && entry.chatId !== filter.chatId) continue;
			if (filter?.ownerInstanceName !== undefined && entry.ownerInstanceName !== filter.ownerInstanceName) continue;
			result.push(toDto(entry));
		}
		return result.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
	}

	get(id: string): BackgroundCommandDto | null {
		const entry = this.entries.get(id);
		return entry ? toDto(entry) : null;
	}

	output(id: string, options?: { tailBytes?: number }): BackgroundCommandOutputResult {
		const entry = this.entries.get(id);
		if (!entry) {
			throw new Error(`未找到后台命令：${id}`);
		}
		return {
			command: toDto(entry),
			output: readBufferedOutput(entry, options?.tailBytes),
		};
	}

	async stop(id: string, options?: { timeoutMs?: number }): Promise<BackgroundCommandDto> {
		const entry = this.entries.get(id);
		if (!entry) {
			throw new Error(`未找到后台命令：${id}`);
		}
		if (entry.status !== "running" || !entry.child) {
			return toDto(entry);
		}
		entry.stopRequested = true;
		const child = entry.child;
		killProcessTree(child, "SIGTERM");

		const timeoutMs = Math.max(100, options?.timeoutMs ?? DEFAULT_STOP_TIMEOUT_MS);
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await Promise.race([
				entry.exitPromise,
				new Promise<void>((resolveTimeout) => {
					timer = setTimeout(() => {
						if (entry.status === "running" && entry.child) {
							killProcessTree(entry.child, "SIGKILL");
						}
						resolveTimeout();
					}, timeoutMs);
				}),
			]);
			// Wait briefly for close event after SIGKILL if needed.
			if (entry.status === "running") {
				await Promise.race([entry.exitPromise, new Promise<void>((r) => setTimeout(r, 300))]);
			}
		} finally {
			if (timer) clearTimeout(timer);
		}
		return toDto(entry);
	}

	async disposeForChat(chatId: string, options?: { timeoutMs?: number }): Promise<void> {
		const runningIds = Array.from(this.entries.values())
			.filter((e) => e.chatId === chatId && e.status === "running")
			.map((e) => e.id);
		await Promise.allSettled(runningIds.map((id) => this.stop(id, options)));
	}

	async dispose(options?: { timeoutMs?: number }): Promise<void> {
		const runningIds = Array.from(this.entries.values())
			.filter((e) => e.status === "running")
			.map((e) => e.id);
		await Promise.allSettled(runningIds.map((id) => this.stop(id, options)));
	}

	private pruneOldFinished(): void {
		if (this.entries.size <= MAX_RETAINED_COMMANDS) return;
		const finished = Array.from(this.entries.values())
			.filter((e) => e.status !== "running")
			.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
		const excess = this.entries.size - MAX_RETAINED_COMMANDS;
		for (const item of finished.slice(0, excess)) {
			this.entries.delete(item.id);
		}
	}
}
