import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
	PA_SCRATCH_WORKSPACE_ID,
	PA_SCRATCH_WORKSPACE_NAME,
} from "@pa/contracts";
import type { PersonalAgentStore } from "../storage/repositories.ts";
import type { WorkspaceLink } from "../storage/types.ts";

const SCRATCH_AGENTS_MD = `# 临时问答工作区

这是 Personal Agent 的独立临时工作区（非业务仓库）。
用于短问答与通用推理，不要假设某个产品仓库的 AGENTS.md、Specs 或本地改动。
`;

/** Resolves cwd for unbound / scratch chats (`PA_DEFAULT_WORKSPACE_DIR` or `~/.pa/workspaces/default`). */
export function resolveScratchWorkspaceDir(options?: {
	defaultWorkspaceDir?: string;
	envValue?: string | null;
	homeDir?: string;
}): string {
	const fromOption = options?.defaultWorkspaceDir?.trim();
	if (fromOption) return resolve(fromOption);
	const fromEnv = (options?.envValue ?? process.env.PA_DEFAULT_WORKSPACE_DIR)?.trim();
	if (fromEnv) return resolve(fromEnv);
	return resolve(options?.homeDir ?? homedir(), ".pa/workspaces/default");
}

/** Ensures the scratch directory + minimal AGENTS.md exist and are registered as a Workspace. */
export function ensureScratchWorkspace(
	store: PersonalAgentStore,
	input: {
		orgId: string | null;
		defaultWorkspaceDir?: string;
		envValue?: string | null;
		homeDir?: string;
	},
): WorkspaceLink {
	const repoPath = resolveScratchWorkspaceDir(input);
	mkdirSync(repoPath, { recursive: true });
	const agentsPath = join(repoPath, "AGENTS.md");
	if (!existsSync(agentsPath)) {
		writeFileSync(agentsPath, SCRATCH_AGENTS_MD, "utf8");
	}

	const byPath = store.listWorkspaces().find((ws) => resolve(ws.repoPath) === repoPath);
	if (byPath) {
		return store.upsertWorkspace({
			orgId: input.orgId,
			name: PA_SCRATCH_WORKSPACE_NAME,
			repoPath,
			defaultBranch: byPath.defaultBranch || "main",
			description: "独立临时问答工作区（不代入业务仓库上下文）",
			sourceType: "local",
			visibility: "org",
		});
	}

	const byId = store.getWorkspace(PA_SCRATCH_WORKSPACE_ID);
	return store.upsertWorkspace({
		id: byId ? undefined : PA_SCRATCH_WORKSPACE_ID,
		orgId: input.orgId,
		name: PA_SCRATCH_WORKSPACE_NAME,
		repoPath,
		defaultBranch: "main",
		description: "独立临时问答工作区（不代入业务仓库上下文）",
		sourceType: "local",
		visibility: "org",
	});
}
