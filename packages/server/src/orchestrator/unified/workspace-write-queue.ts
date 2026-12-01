/** In-process per-workspace serial write queue for P-1004-D Stage 4 (realpath-normalized, AbortSignal-aware). */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Canonicalizes a workspace path using `realpathSync` (resolving symlinks and aliases such as `/tmp` -> `/private/tmp`),
 * falling back to `path.resolve` when the path does not yet exist on disk.
 */
export function canonicalizeWorkspacePath(rawPath: string): string {
	const resolved = resolve(rawPath);
	try {
		return realpathSync(resolved);
	} catch {
		return resolved;
	}
}

interface QueueWaiter {
	resolve: () => void;
	reject: (error: Error) => void;
	cleanupAbort: () => void;
}

interface PathLockState {
	held: boolean;
	waiters: QueueWaiter[];
}

function createAbortError(signal: AbortSignal): Error {
	if (signal.reason instanceof Error) return signal.reason;
	const err = new Error(typeof signal.reason === "string" ? signal.reason : "Workspace write lock wait aborted");
	err.name = "AbortError";
	return err;
}

/**
 * Lightweight in-process serial write queue keyed by canonical `realpath` workspace paths.
 *
 * Guarantees:
 * - Same-repo potential writers (`edit` / `write` / `bash` / unknown tools) serialize FIFO across turns and matters.
 * - Cross-repo writers run concurrently without blocking each other.
 * - Multi-folder locks are acquired in sorted canonical order to prevent AB/BA deadlocks.
 * - Queued waiters immediately leave the queue when `AbortSignal` fires, unblocking subsequent waiters.
 * - Scope boundary: governs only tasks within this single PA process (not external OS processes).
 */
export class WorkspaceWriteQueue {
	private readonly locks = new Map<string, PathLockState>();

	private getState(canonicalPath: string): PathLockState {
		let state = this.locks.get(canonicalPath);
		if (!state) {
			state = { held: false, waiters: [] };
			this.locks.set(canonicalPath, state);
		}
		return state;
	}

	private acquireSingle(canonicalPath: string, signal?: AbortSignal): Promise<() => void> {
		if (signal?.aborted) {
			return Promise.reject(createAbortError(signal));
		}

		const state = this.getState(canonicalPath);
		if (!state.held) {
			state.held = true;
			return Promise.resolve(this.createReleaser(canonicalPath, state));
		}

		return new Promise<() => void>((resolveAcquire, rejectAcquire) => {
			const waiter: QueueWaiter = {
				resolve: () => {
					waiter.cleanupAbort();
					resolveAcquire(this.createReleaser(canonicalPath, state));
				},
				reject: (error) => {
					waiter.cleanupAbort();
					rejectAcquire(error);
				},
				cleanupAbort: () => {},
			};

			if (signal) {
				const onAbort = () => {
					const idx = state.waiters.indexOf(waiter);
					if (idx >= 0) {
						state.waiters.splice(idx, 1);
					}
					waiter.reject(createAbortError(signal));
				};
				signal.addEventListener("abort", onAbort, { once: true });
				waiter.cleanupAbort = () => signal.removeEventListener("abort", onAbort);
			}

			state.waiters.push(waiter);
		});
	}

	private createReleaser(canonicalPath: string, state: PathLockState): () => void {
		let released = false;
		return () => {
			if (released) return;
			released = true;
			const next = state.waiters.shift();
			if (next) {
				next.resolve();
			} else {
				state.held = false;
				this.locks.delete(canonicalPath);
			}
		};
	}

	/** Acquires exclusive write locks for one or more workspace paths in deterministic canonical order. */
	async acquire(paths: readonly string[], signal?: AbortSignal): Promise<() => void> {
		const canonical = [...new Set(paths.map((p) => canonicalizeWorkspacePath(p)))].sort((a, b) =>
			a < b ? -1 : a > b ? 1 : 0,
		);
		if (canonical.length === 0) return () => {};

		const releases: Array<() => void> = [];
		try {
			for (const path of canonical) {
				const release = await this.acquireSingle(path, signal);
				releases.push(release);
			}
		} catch (error) {
			for (let i = releases.length - 1; i >= 0; i -= 1) {
				releases[i]?.();
			}
			throw error;
		}

		let releasedAll = false;
		return () => {
			if (releasedAll) return;
			releasedAll = true;
			for (let i = releases.length - 1; i >= 0; i -= 1) {
				releases[i]?.();
			}
		};
	}

	/** Runs `fn` while holding the per-workspace write lock(s), releasing immediately when `fn` settles. */
	async runExclusive<T>(paths: readonly string[], signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
		const release = await this.acquire(paths, signal);
		try {
			return await fn();
		} finally {
			release();
		}
	}
}
