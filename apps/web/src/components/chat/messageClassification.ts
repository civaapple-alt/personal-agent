import { readHumanDecision } from "@pa/contracts/human-decision";
import type { MatterMessageDto, TeamMemberDto } from "../../api.ts";
import { getMemberThemeById } from "../../utils.ts";

export interface MessageClassificationContext {
	members: TeamMemberDto[];
	leadMemberId: string | null | undefined;
	memberName: (id: string) => string;
}

export interface MessageClassification {
	decision: ReturnType<typeof readHumanDecision>;
	isUser: boolean;
	isSystem: boolean;
	isRosterSnapshot: boolean;
	isWorkbenchHelp: boolean;
	isObserver: boolean;
	isLeadReply: boolean;
	turnSegmentIndex: number | null;
	isDiscussionReply: boolean;
	msgMode: "conversation" | "discussion" | "ai_request" | "dispatch";
	isDiscussion: boolean;
	isAiRequest: boolean;
	authorName: string | null;
	authorRole: string | null;
	aiReqStatus: string;
	aiReqTone: "success" | "neutral" | "warn";
	aiReqText: string;
	isConvMsg: boolean;
	hidePlaceholder: boolean;
	speakerTheme: { bg: string; tilt: string };
	leadFallback: string | undefined;
	memberLabel: string;
	memberRoleBadge: { tone: "info" | "neutral" | "observer"; label: string } | null;
	copyLabel: string;
	copyTitle: string;
	userBubbleClass: string;
	memberBubbleClass: string;
}

export function classifyMessage(msg: MatterMessageDto, context: MessageClassificationContext): MessageClassification {
	const decision = readHumanDecision(msg.metadata);
	const isUser = msg.senderType === "user";
	const isSystem = msg.senderType === "system";
	const isRosterSnapshot = isSystem && msg.metadata?.matterRosterSnapshot === true;
	const isWorkbenchHelp =
		isSystem && (typeof msg.metadata?.workbenchHelpTopic === "string" || msg.metadata?.humanDecisionHelp === true);
	const isObserver = msg.metadata?.observerIntervention === true;
	const isLeadReply = msg.senderType === "member" && msg.metadata?.matterLeadReply === true;
	const turnSegmentIndex =
		msg.metadata?.turnSegment === "intermediate" && typeof msg.metadata.segmentIndex === "number"
			? msg.metadata.segmentIndex
			: null;
	const isDiscussionReply = !isUser && !isSystem && !isObserver && msg.metadata?.discussionTurn === true;
	const rawMode = isUser && typeof msg.metadata?.mode === "string" ? msg.metadata.mode : "dispatch";
	const msgMode =
		rawMode === "conversation" || rawMode === "discussion" || rawMode === "ai_request" ? rawMode : "dispatch";
	const isDiscussion = isUser && msgMode === "discussion";
	const isAiRequest = isUser && msgMode === "ai_request";
	const authorName = isUser && typeof msg.metadata?.authorName === "string" ? msg.metadata.authorName : null;
	const authorRole = isUser && typeof msg.metadata?.authorRole === "string" ? msg.metadata.authorRole : null;
	const aiReqStatus =
		isAiRequest && typeof msg.metadata?.aiRequestStatus === "string" ? msg.metadata.aiRequestStatus : "pending";
	const approvedBy =
		isAiRequest && typeof msg.metadata?.approvedByName === "string" ? msg.metadata.approvedByName : "所有者";
	const isConvMsg = msg.metadata?.mode === "conversation" || msg.metadata?.conversationRouted === true;
	const hidePlaceholder =
		!isUser && !isSystem && Boolean(decision) && msg.content.trim() === "等待你在卡片里提交决定。";
	const speakerTheme = getMemberThemeById(context.members, msg.senderId);
	const leadFallback =
		!isSystem && msg.senderId
			? context.memberName(msg.senderId)
			: context.leadMemberId
				? context.memberName(context.leadMemberId)
				: undefined;
	const memberLabel = isRosterSnapshot
		? "事项名册"
		: isWorkbenchHelp
			? "功能说明"
			: isSystem
				? "系统提示"
				: context.memberName(msg.senderId);
	const aiReqTone = aiReqStatus === "approved" ? "success" : aiReqStatus === "dismissed" ? "neutral" : "warn";
	const aiReqText =
		aiReqStatus === "approved"
			? `已由${approvedBy}确认派发`
			: aiReqStatus === "dismissed"
				? "已忽略"
				: "待所有者确认";
	let memberRoleBadge: { tone: "info" | "neutral" | "observer"; label: string } | null = null;
	if (turnSegmentIndex !== null) {
		memberRoleBadge = { tone: "neutral", label: `阶段回复 ${turnSegmentIndex}` };
	} else if (isLeadReply) {
		memberRoleBadge = { tone: "info", label: "主责" };
	} else if (isDiscussionReply) {
		memberRoleBadge = { tone: "info", label: "讨论参与" };
	} else if (isObserver) {
		memberRoleBadge = { tone: "observer", label: "旁听补充" };
	}
	const copyLabel = isUser ? "复制" : "复制 Markdown";
	const copyTitle = isUser ? "复制消息内容" : "复制原始 Markdown 内容";
	const userBubbleClass =
		!isConvMsg && isDiscussion
			? "bg-info-bg text-ink border border-info-border"
			: !isConvMsg && isAiRequest
				? "bg-warn-bg text-ink border border-warn-border"
				: "bg-subtle text-ink border border-line";
	const memberBubbleClass =
		isSystem && !isRosterSnapshot && !isWorkbenchHelp
			? "bg-warn-bg text-warn-text border border-warn-border"
			: isObserver
				? "bg-surface-accent text-ink border border-accent-border border-l-[3px] border-l-accent"
				: "bg-sidebar text-ink border border-line";

	return {
		decision,
		isUser,
		isSystem,
		isRosterSnapshot,
		isWorkbenchHelp,
		isObserver,
		isLeadReply,
		turnSegmentIndex,
		isDiscussionReply,
		msgMode,
		isDiscussion,
		isAiRequest,
		authorName,
		authorRole,
		aiReqStatus,
		aiReqTone,
		aiReqText,
		isConvMsg,
		hidePlaceholder,
		speakerTheme,
		leadFallback,
		memberLabel,
		memberRoleBadge,
		copyLabel,
		copyTitle,
		userBubbleClass,
		memberBubbleClass,
	};
}
