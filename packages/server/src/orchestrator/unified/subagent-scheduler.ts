/**
 * Single-instance FIFO subagent scheduler for P-1010 S2.
 * Guarantees at most 1 active TaskRun per `instanceName` while different instances run concurrently.
 * Additional tasks dispatched to a busy instance queue in strict FIFO order.
 */

export interface ScheduledSubagentTask {
	runId: string;
	instanceName: string;
	title: string;
	task: string;
	dispatchedSeq: number;
}

export interface SubagentSchedulerOptions {
	/** Maximum total subagent task executions per project turn (circuit breaker, default 32). */
	maxSteps?: number;
	signal?: AbortSignal;
	runTask: (task: ScheduledSubagentTask) => Promise<void>;
}

export class SubagentScheduler {
	private readonly maxSteps: number;
	private readonly signal?: AbortSignal;
	private readonly runTask: (task: ScheduledSubagentTask) => Promise<void>;
	private readonly queues = new Map<string, ScheduledSubagentTask[]>();
	private readonly activeInstances = new Set<string>();
	private readonly activePromises = new Set<Promise<void>>();
	private totalSteps = 0;
	private circuitBroken = false;

	constructor(options: SubagentSchedulerOptions) {
		this.maxSteps = options.maxSteps ?? 32;
		this.signal = options.signal;
		this.runTask = options.runTask;
	}

	/** True when the given instance currently has a running or queued task. */
	isInstanceBusy(instanceName: string): boolean {
		return this.activeInstances.has(instanceName) || (this.queues.get(instanceName)?.length ?? 0) > 0;
	}

	/** Enqueues a dispatched subagent task. Starts immediately if idle, or queues FIFO if busy. */
	enqueue(task: ScheduledSubagentTask): "running" | "queued" {
		if (this.signal?.aborted || this.circuitBroken) return "queued";
		const queue = this.queues.get(task.instanceName) ?? [];
		queue.push(task);
		this.queues.set(task.instanceName, queue);

		if (this.activeInstances.has(task.instanceName)) {
			return "queued";
		}

		this.startInstanceLoop(task.instanceName);
		return "running";
	}

	private startInstanceLoop(instanceName: string): void {
		this.activeInstances.add(instanceName);
		const promise = (async () => {
			try {
				while (!this.signal?.aborted && !this.circuitBroken) {
					const queue = this.queues.get(instanceName);
					const next = queue?.shift();
					if (!next) break;
					if (this.totalSteps >= this.maxSteps) {
						this.circuitBroken = true;
						break;
					}
					this.totalSteps += 1;
					await this.runTask(next);
				}
			} finally {
				this.activeInstances.delete(instanceName);
				const remaining = this.queues.get(instanceName);
				if (remaining && remaining.length === 0) {
					this.queues.delete(instanceName);
				} else if (remaining && remaining.length > 0 && !this.signal?.aborted && !this.circuitBroken) {
					this.startInstanceLoop(instanceName);
				}
			}
		})();

		this.activePromises.add(promise);
		void promise.finally(() => {
			this.activePromises.delete(promise);
		});
	}

	/** Waits until every running and queued subagent task has settled. */
	async drain(): Promise<void> {
		while (this.activePromises.size > 0) {
			await Promise.allSettled(Array.from(this.activePromises));
		}
	}

	get stats(): { totalSteps: number; circuitBroken: boolean } {
		return { totalSteps: this.totalSteps, circuitBroken: this.circuitBroken };
	}
}
