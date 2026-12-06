export interface InspectTarget {
	kind: "chat" | "project" | null;
	id: string | null;
	origin: string | null;
}

export interface InspectEvent {
	seq: number;
	type: string;
	producer: string;
	consumer: string;
	runId: string | null;
	wakeupSuppressed: boolean;
	createdAt: string;
	payload: Record<string, unknown>;
}

export interface InspectData {
	project: { id: string; name: string; summary?: string; status: string; orgId?: string | null } | null;
	chats: Array<Record<string, unknown> & { id: string }>;
	boardMembers: Array<Record<string, unknown>>;
	runs: Array<Record<string, unknown>>;
	running: boolean | null;
	pendingDialogs: unknown[] | null;
	events: InspectEvent[] | null;
	runtime: unknown;
}

export interface ReportRun {
	id: string;
	chatId: string;
	createdAt: string;
	instanceName: string;
	triggerSource: string;
	aggregationWake: boolean;
	status: string;
	duration: string | null;
	model: string | null;
	parentRunId: string | null;
	parentInstance: string | null;
	prompt: string;
	output: string;
	tools: string[];
	artifacts: string[];
	error: string | null;
	piSessionFile: string | null;
}

export interface InspectReport {
	project: InspectData["project"];
	runs: ReportRun[];
	events: InspectEvent[] | null;
	gaps: string[];
	[key: string]: unknown;
}

export interface RecentItem {
	kind: "chat" | "project";
	id: string;
	title: string;
	workspaceId: string | null;
	status: string;
	lastActivityAt: string;
}

export function parseTarget(target: string | null): InspectTarget;
export function loadFromDb(dbPath: string, target: { kind: "chat" | "project"; id: string }): InspectData;
export function recentFromDb(dbPath: string, limit: number): RecentItem[];
export function inspectSession(sessionFile: string | null, full: boolean): Record<string, unknown>;
export function buildReport(
	data: InspectData,
	opts: { sourceUsed: string; target: string; sessions: boolean; insights: boolean; full: boolean; dbPath?: string },
): InspectReport;
