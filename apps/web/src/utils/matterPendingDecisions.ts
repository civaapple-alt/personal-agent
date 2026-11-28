import { isCurrentHumanDecision, readHumanDecision } from "@pa/contracts/human-decision";
import { hasRoleProposalActions } from "@pa/contracts/role-proposal-state";
import type { MatterDetailPayload } from "../api.ts";

export function collectPendingDecisions(
	matterDetail: MatterDetailPayload | null,
): Array<{ id: string; label: string }> {
	if (!matterDetail || matterDetail.matter.status === "archived") return [];
	const items: Array<{ id: string; label: string }> = [];
	const seenRoleProposals = new Set<string>();
	const messages = matterDetail.userMessages;
	for (const [index, message] of messages.entries()) {
		if (message.senderType !== "member") continue;
		const decision = readHumanDecision(message.metadata);
		if (
			decision?.status === "pending" &&
			isCurrentHumanDecision(message, decision, matterDetail.matter, messages.slice(index + 1))
		) {
			items.push({ id: message.id, label: decision.requests[0]?.question ?? "答复澄清" });
		}
	}
	for (const message of messages.toReversed()) {
		if (message.senderType !== "member" || seenRoleProposals.has(message.senderId)) continue;
		const roleProposals = message.metadata?.roleProposals;
		const hasActions = hasRoleProposalActions(roleProposals);
		const hasClarification = readHumanDecision(message.metadata)?.kind === "role_clarification";
		if (!hasActions && !hasClarification) continue;
		seenRoleProposals.add(message.senderId);
		if (
			hasActions &&
			!hasClarification &&
			roleProposals &&
			typeof roleProposals === "object" &&
			"status" in roleProposals &&
			roleProposals.status === "pending" &&
			message.metadata?.orgId === (matterDetail.matter.orgId ?? null) &&
			message.metadata?.workspaceId === matterDetail.matter.workspaceId
		) {
			items.push({ id: message.id, label: "确认角色提案" });
		}
	}
	return items;
}
