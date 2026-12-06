import type { RpcExtensionUIDialogRequest, RpcExtensionUIResponsePayload } from "../rpc/types.ts";

export interface DialogApprovalRequest {
	matterId: string;
	member: { id: string; displayName: string };
	request: RpcExtensionUIDialogRequest;
}

export interface PendingDialogEntry {
	id: string;
	matterId: string;
	memberId: string;
	memberName: string;
	request: RpcExtensionUIDialogRequest;
	createdAt: string;
}

interface PendingWaiter {
	entry: PendingDialogEntry;
	resolve: (payload: RpcExtensionUIResponsePayload) => void;
}

export type DialogEventListener = (
	event:
		| { type: "dialog_requested"; dialog: PendingDialogEntry }
		| { type: "dialog_resolved"; dialogId: string; matterId: string; payload: RpcExtensionUIResponsePayload },
) => void;

/**
 * Bridges synchronous/blocking `PiRpcWorker` extension UI dialogs with
 * asynchronous HTTP + SSE user responses in the V4 workbench.
 */
export class DialogBroker {
	private readonly pending = new Map<string, PendingWaiter>();
	private readonly listeners = new Set<DialogEventListener>();
	/** Text for the next `input` dialog of a matter (inline「其他」: select `Other…` → input), see pi-compatibility. */
	private readonly followUpInputs = new Map<string, string>();

	onEvent(listener: DialogEventListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	listPending(matterId?: string): PendingDialogEntry[] {
		const entries = [...this.pending.values()].map((item) => item.entry);
		return matterId ? entries.filter((entry) => entry.matterId === matterId) : entries;
	}

	requestApproval(ctx: DialogApprovalRequest): Promise<RpcExtensionUIResponsePayload> {
		const followUp = this.followUpInputs.get(ctx.matterId);
		if (followUp !== undefined) {
			this.followUpInputs.delete(ctx.matterId);
			if (ctx.request.method === "input") return Promise.resolve({ value: followUp });
		}
		const entry: PendingDialogEntry = {
			id: ctx.request.id,
			matterId: ctx.matterId,
			memberId: ctx.member.id,
			memberName: ctx.member.displayName,
			request: ctx.request,
			createdAt: new Date().toISOString(),
		};

		return new Promise<RpcExtensionUIResponsePayload>((resolve) => {
			this.pending.set(entry.id, { entry, resolve });
			for (const listener of [...this.listeners]) {
				listener({ type: "dialog_requested", dialog: entry });
			}
		});
	}

	respond(dialogId: string, payload: RpcExtensionUIResponsePayload, followUpInput?: string): boolean {
		const waiter = this.pending.get(dialogId);
		if (!waiter) {
			return false;
		}
		this.pending.delete(dialogId);
		if (followUpInput !== undefined) this.followUpInputs.set(waiter.entry.matterId, followUpInput);
		waiter.resolve(payload);
		for (const listener of [...this.listeners]) {
			listener({
				type: "dialog_resolved",
				dialogId,
				matterId: waiter.entry.matterId,
				payload,
			});
		}
		return true;
	}

	cancelForMatter(matterId: string): number {
		this.followUpInputs.delete(matterId);
		let cancelled = 0;
		for (const [id, waiter] of this.pending.entries()) {
			if (waiter.entry.matterId !== matterId) continue;
			this.pending.delete(id);
			waiter.resolve({ cancelled: true });
			for (const listener of [...this.listeners]) {
				listener({
					type: "dialog_resolved",
					dialogId: id,
					matterId,
					payload: { cancelled: true },
				});
			}
			cancelled++;
		}
		return cancelled;
	}

	cancelAll(): void {
		this.followUpInputs.clear();
		for (const [id, waiter] of this.pending.entries()) {
			this.pending.delete(id);
			waiter.resolve({ cancelled: true });
		}
	}
}
