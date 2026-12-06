export const STATUS_LABELS: Record<string, string> = {
	open: "推进中",
	waiting_user: "待你确认",
	archived: "已归档",
};

export type ProgressStage = "starting" | "thinking" | "tool" | "waiting_user" | "finalizing";

export const STAGE_ORDER: ProgressStage[] = ["starting", "thinking", "tool", "waiting_user", "finalizing"];

export const STAGE_LABELS: Record<ProgressStage, string> = {
	starting: "准备中",
	thinking: "思考规划",
	tool: "查看/执行",
	waiting_user: "待你确认",
	finalizing: "整理交付",
};

export const SHORT_STAGE_LABELS: Record<ProgressStage, string> = {
	starting: "准备",
	thinking: "思考",
	tool: "执行",
	waiting_user: "确认",
	finalizing: "整理",
};

export const FEEDBACK_RATING_LABELS: Record<string, string> = {
	positive: "认可采纳",
	neutral: "一般 / 补充说明",
	negative: "需修订 / 未达预期",
};

export const DELIVERABLE_TYPE_LABELS: Record<string, string> = {
	document: "文档",
	artifact: "文件产物",
	prototype_image: "原型图",
	service_url: "在线服务",
};

export const BOT_PALETTE = [
	{ bg: "#35b49b", tilt: "0deg" },
	{ bg: "#4e6df5", tilt: "-7deg" },
	{ bg: "#8b5cf6", tilt: "6deg" },
	{ bg: "#ec6a2c", tilt: "-4deg" },
	{ bg: "#0891b2", tilt: "5deg" },
];

export function getBotTheme(index: number): { bg: string; tilt: string } {
	return BOT_PALETTE[index % BOT_PALETTE.length] ?? { bg: "#35b49b", tilt: "0deg" };
}

export type RoleMood = ProgressStage | "idle";

export function inferDelegationMood(stageLabel: string): RoleMood {
	if (/撰写|整理|完成/.test(stageLabel)) return "finalizing";
	if (/确认|等待/.test(stageLabel)) return "waiting_user";
	if (/读取|执行|修改|写入|调用|处理/.test(stageLabel)) return "tool";
	if (/启动|接入/.test(stageLabel)) return "starting";
	return "thinking";
}

export function splitTagsInput(raw: string): string[] {
	return raw
		.split(/[,，、\n]/)
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

export function formatClockTime(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

/** 刚刚 / N 分钟前 / N 小时前 / N 天前, then a calendar date. */
export function formatRelativeTime(iso: string, now: number = Date.now()): string {
	const t = new Date(iso).getTime();
	if (Number.isNaN(t)) return iso;
	const minutes = Math.floor(Math.max(0, now - t) / 60_000);
	if (minutes < 1) return "刚刚";
	if (minutes < 60) return `${minutes} 分钟前`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} 小时前`;
	const days = Math.floor(hours / 24);
	if (days < 7) return `${days} 天前`;
	return new Date(t).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

/** Compact age for dense lists: 刚刚 / 40m / 5h / 3d / 2w. */
export function formatCompactAge(iso: string, now: number = Date.now()): string {
	const t = new Date(iso).getTime();
	if (Number.isNaN(t)) return "";
	const minutes = Math.floor(Math.max(0, now - t) / 60_000);
	if (minutes < 1) return "刚刚";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.floor(hours / 24);
	if (days < 14) return `${days}d`;
	return `${Math.floor(days / 7)}w`;
}

/** Full run duration between two ISO times: 1h 2m 3s / 2m 3s / 45s; null when either is missing. */
export function formatRunDuration(startedAt: string | null, endedAt: string | null): string | null {
	if (!startedAt || !endedAt) return null;
	const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
	if (Number.isNaN(ms)) return null;
	const total = Math.max(0, Math.round(ms / 1000));
	const hours = Math.floor(total / 3600);
	const mins = Math.floor((total % 3600) / 60);
	const secs = total % 60;
	if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
	if (mins > 0) return `${mins}m ${secs}s`;
	return `${secs}s`;
}

export function formatElapsedDuration(totalSeconds: number): string {
	const safe = Math.max(0, Math.round(totalSeconds));
	if (safe < 60) return `${safe}s`;
	const hours = Math.floor(safe / 3600);
	const mins = Math.floor((safe % 3600) / 60);
	const secs = safe % 60;
	if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
	return `${mins}m ${secs}s`;
}

/** Strips inline Markdown markers, headings, and list prefixes for crisp plain-text previews. */
export function stripMarkdownFormatting(text: string): string {
	return text
		.replace(/\r\n/g, "\n")
		.replace(/```[^\n]*\n?/g, "")
		.replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/^\s{0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/gm, "")
		.replace(/(^|\s)#{1,6}\s+/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/\*\*([^*]+)\*\*/g, "$1")
		.replace(/__([^_]+)__/g, "$1")
		.replace(/\*([^*\n]+)\*/g, "$1")
		.replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,;:!?，。；！？])/g, "$1$2")
		.replace(/[ \t]*\n+[ \t]*/g, " ")
		.replace(/[ \t]{2,}/g, " ")
		.trim();
}

export function formatByteSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Formats suggested RoleTemplate tool lists, which do not restrict runtime capabilities. */
export function formatRoleToolTierLabel(tools: string[] | undefined): string {
	if (!tools || tools.length === 0) return "纯文稿";
	if (tools.includes("edit") || tools.includes("write")) return "可改代码";
	if (tools.includes("bash")) return "含命令";
	return "只读";
}
