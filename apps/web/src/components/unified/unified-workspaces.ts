import { type ChatDto, isScratchWorkspace, type ProjectDto, type WorkspaceDto } from "@pa/contracts";

/** Workspaces bound to the current container, active tab's chat first, deduplicated. */
export function collectBoundWorkspaces(input: {
	workspaces: WorkspaceDto[];
	project: ProjectDto | null;
	chats: ChatDto[];
	activeAgentTab: string;
	fallbackWorkspaceId: string | null;
}): WorkspaceDto[] {
	const wsById = new Map(input.workspaces.map((ws) => [ws.id, ws]));
	const seen = new Set<string>();
	const list: WorkspaceDto[] = [];
	const pushWs = (wsId: string | null | undefined) => {
		if (!wsId || seen.has(wsId)) return;
		const found = wsById.get(wsId);
		if (found) {
			seen.add(wsId);
			list.push(found);
		}
	};
	const { project, chats, activeAgentTab } = input;
	if (project) {
		const activeChat =
			activeAgentTab !== "main"
				? chats.find((c) => c.chatRole === "subagent" && c.instanceName === activeAgentTab)
				: chats.find((c) => c.chatRole === "main");
		pushWs(activeChat?.workspaceId);
		for (const ch of chats) pushWs(ch.workspaceId);
		for (const wsId of project.workspaceIds) pushWs(wsId);
	} else {
		pushWs(input.fallbackWorkspaceId);
	}
	return list;
}

/** Landing composer workspace picker order: scratch workspaces first, then by name. */
export function sortWorkspaceChoices(workspaces: WorkspaceDto[]): WorkspaceDto[] {
	return [...workspaces].sort((a, b) => {
		const aScratch = isScratchWorkspace(a) ? 0 : 1;
		const bScratch = isScratchWorkspace(b) ? 0 : 1;
		if (aScratch !== bScratch) return aScratch - bScratch;
		return a.name.localeCompare(b.name);
	});
}
