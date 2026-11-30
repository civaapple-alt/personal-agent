import type { BoardMemberRecord, BoardPostRecord, MatterEventRecord } from "../../storage/repos/board-repo.ts";
import type { PersonalAgentStore } from "../../storage/repositories.ts";
import type { TeamMember } from "../../storage/types.ts";
import type { DispatchMatterInput } from "../types.ts";
import { toBoardMemberDto, toBoardPostSummaryDto, toMatterEventDto } from "./board-mappers.ts";
import type { BoardRunState } from "./board-run-state.ts";

export function createBoardEmitters(input: DispatchMatterInput, matterId: string) {
	return {
		emitMember: (member: BoardMemberRecord) => {
			input.onBoardMemberUpdated?.({ matterId, member: toBoardMemberDto(member) });
		},
		emitPost: (post: BoardPostRecord) => {
			input.onBoardPostCreated?.({ matterId, post: toBoardPostSummaryDto(post) });
		},
		emitEvent: (event: MatterEventRecord) => {
			input.onMatterEventAppended?.({ matterId, event: toMatterEventDto(event) });
		},
	};
}

export function ensureBoardCoordinator(
	store: PersonalAgentStore,
	matterId: string,
	coordinatorBaseMember: TeamMember,
	emitMember: (member: BoardMemberRecord) => void,
): void {
	let coordinatorRecord = store.getBoardMember(matterId, "coordinator");
	if (!coordinatorRecord) {
		coordinatorRecord = store.upsertBoardMember({
			matterId,
			agentId: "coordinator",
			sourceMemberId: coordinatorBaseMember.id,
			displayName: coordinatorBaseMember.displayName,
			boardRole: "coordinator",
			brief: "Matter Coordinator: decompose tasks, dynamically spawn builders/verifiers with ownedScope and acceptanceCriteria, observe by default, intervene on exceptions, and deliver final verified summary.",
			status: "waiting",
			lastReadPostNo: 0,
		});
		emitMember(coordinatorRecord);
	} else if (coordinatorRecord.status === "stopped") {
		coordinatorRecord =
			store.updateBoardMemberState(matterId, "coordinator", { status: "waiting" }) ?? coordinatorRecord;
		emitMember(coordinatorRecord);
	}
}

export function createBoardEnqueueAgent(
	store: PersonalAgentStore,
	matterId: string,
	state: BoardRunState,
): (agentId: string) => void {
	return (agentId) => {
		const normalized = agentId.trim().replace(/^@+/, "");
		if (!normalized) return;
		if (state.activeWorkers.has(normalized)) {
			state.pendingRewake.add(normalized);
			return;
		}
		if (state.queuedSet.has(normalized)) return;
		const member = store.getBoardMember(matterId, normalized);
		if (!member || member.status === "stopped" || member.status === "retired" || member.status === "blocked_human") {
			return;
		}
		state.queuedSet.add(normalized);
		state.wakeQueue.push(normalized);
	};
}
