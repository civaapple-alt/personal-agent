/** Unified board @mention scheduler (P-1004-B §3.2): single concurrency per member, coalesced rewake, circuit breaker. */

import type { UnifiedBoardPostRecord, UnifiedRunStore } from "./run-state.ts";

export interface BoardSchedulerLimits {
	/** Maximum total subagent turns across one coordination cycle (default 32). */
	maxSteps?: number;
	/** Maximum consecutive turns for a single subagent instance (default 6). */
	maxConsecutiveTurns?: number;
}

export interface SubagentWakeContext {
	projectId: string;
	instanceName: string;
	unreadPosts: UnifiedBoardPostRecord[];
	maxDeliveredPostNo: number;
	signal: AbortSignal;
}

export interface SubagentWakeOutcome {
	status: "completed" | "failed" | "cancelled" | "interrupted";
	errorMessage?: string;
}

export interface BoardSchedulerResult {
	subagentStepsExecuted: number;
	circuitBroken: boolean;
	circuitBreakReason: string | null;
	cancelled: boolean;
}

interface MemberRuntimeSlot {
	running: boolean;
	pendingRewake: boolean;
	consecutiveTurns: number;
}

/**
 * Coordinates parallel read-only subagents and coalesced `@mention` wakeups on a single Project board.
 *
 * Invariants:
 * 1. At most 1 active `TaskRun` per `instanceName`; extra mentions during an active turn coalesce into `pendingRewake`.
 * 2. `last_read_post_no` advances ONLY when a turn settles as `completed` (never on failure/cancel/interrupt).
 * 3. Distinct pure-read-only members execute concurrently without blocking one another.
 * 4. Total step limit and per-member consecutive turn limit stop enqueuing and surface truncation to Main.
 */
export class UnifiedBoardScheduler {
	private readonly store: UnifiedRunStore;
	private readonly projectId: string;
	private readonly maxSteps: number;
	private readonly maxConsecutiveTurns: number;
	private readonly slots = new Map<string, MemberRuntimeSlot>();
	private readonly activePromises = new Set<Promise<void>>();
	private readonly executeSubagentTurn: (ctx: SubagentWakeContext) => Promise<SubagentWakeOutcome>;

	private totalSteps = 0;
	private pausedForHuman = false;
	private circuitBroken = false;
	private circuitBreakReason: string | null = null;
	private signal: AbortSignal;

	constructor(input: {
		store: UnifiedRunStore;
		projectId: string;
		signal: AbortSignal;
		limits?: BoardSchedulerLimits;
		executeSubagentTurn: (ctx: SubagentWakeContext) => Promise<SubagentWakeOutcome>;
	}) {
		this.store = input.store;
		this.projectId = input.projectId;
		this.signal = input.signal;
		this.maxSteps = input.limits?.maxSteps ?? 32;
		this.maxConsecutiveTurns = input.limits?.maxConsecutiveTurns ?? 6;
		this.executeSubagentTurn = input.executeSubagentTurn;
	}

	private getSlot(instanceName: string): MemberRuntimeSlot {
		let slot = this.slots.get(instanceName);
		if (!slot) {
			slot = { running: false, pendingRewake: false, consecutiveTurns: 0 };
			this.slots.set(instanceName, slot);
		}
		return slot;
	}

	setPausedForHuman(paused: boolean): void {
		this.pausedForHuman = paused;
	}

	/** Enqueues a subagent wakeup; ignores `"main"`, aborts, human-wait pauses, and tripped circuit breakers. */
	enqueue(instanceName: string): void {
		if (instanceName === "main") return;
		if (this.signal.aborted || this.pausedForHuman || this.circuitBroken) return;

		const slot = this.getSlot(instanceName);
		if (slot.running) {
			slot.pendingRewake = true;
			return;
		}
		this.launch(instanceName, slot);
	}

	private launch(instanceName: string, slot: MemberRuntimeSlot): void {
		if (this.signal.aborted || this.pausedForHuman || this.circuitBroken) return;

		if (this.totalSteps >= this.maxSteps) {
			this.tripCircuitBreaker(`公告板协作达到单轮总步数上限（${this.maxSteps} 步），已停止继续派发`);
			return;
		}
		if (slot.consecutiveTurns >= this.maxConsecutiveTurns) {
			this.tripCircuitBreaker(
				`成员 ${instanceName} 达到连续往返熔断上限（${this.maxConsecutiveTurns} 轮），已停止继续唤醒`,
			);
			return;
		}

		const member = this.store.getBoardMember(this.projectId, instanceName);
		if (!member) return;
		const unreadPosts = this.store.listBoardPosts(this.projectId, member.lastReadPostNo);
		if (unreadPosts.length === 0) return;

		const maxDeliveredPostNo = unreadPosts[unreadPosts.length - 1]?.postNo ?? member.lastReadPostNo;
		slot.running = true;
		slot.pendingRewake = false;
		slot.consecutiveTurns += 1;
		this.totalSteps += 1;

		const task = (async () => {
			try {
				const outcome = await this.executeSubagentTurn({
					projectId: this.projectId,
					instanceName,
					unreadPosts,
					maxDeliveredPostNo,
					signal: this.signal,
				});
				if (outcome.status === "completed") {
					this.store.advanceMemberCursor(this.projectId, instanceName, maxDeliveredPostNo);
				} else if (outcome.status === "failed" && !this.signal.aborted) {
					this.store.appendBoardPost({
						projectId: this.projectId,
						authorName: instanceName,
						mentions: ["main"],
						message: `[执行失败] ${outcome.errorMessage ?? "子成员回合异常退出"}`,
					});
				}
			} finally {
				slot.running = false;
				if (slot.pendingRewake && !this.signal.aborted && !this.pausedForHuman && !this.circuitBroken) {
					this.launch(instanceName, slot);
				}
			}
		})();

		this.activePromises.add(task);
		void task.finally(() => {
			this.activePromises.delete(task);
		});
	}

	private tripCircuitBreaker(reason: string): void {
		if (this.circuitBroken) return;
		this.circuitBroken = true;
		this.circuitBreakReason = reason;
		for (const slot of this.slots.values()) {
			slot.pendingRewake = false;
		}
		this.store.appendBoardPost({
			projectId: this.projectId,
			authorName: "board-scheduler",
			mentions: ["main"],
			message: `[熔断截断] ${reason}`,
		});
	}

	/** Waits until all active and coalesced subagent turns settle. */
	async drain(): Promise<BoardSchedulerResult> {
		while (this.activePromises.size > 0) {
			await Promise.all([...this.activePromises]);
		}
		return {
			subagentStepsExecuted: this.totalSteps,
			circuitBroken: this.circuitBroken,
			circuitBreakReason: this.circuitBreakReason,
			cancelled: this.signal.aborted,
		};
	}
}
