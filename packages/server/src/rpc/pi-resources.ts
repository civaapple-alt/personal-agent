import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { WorkspaceLink } from "../storage/types.ts";
import { readPiProjectTrustState } from "./pi-trust.ts";

/** Trusted local resources only; reject symlinks escaping the workspace. */
export function resolveTrustedProjectResources(workspace: WorkspaceLink | null): {
	trusted: boolean;
	skillDirs: string[];
	contextFile?: string;
} {
	if (!workspace || workspace.sourceType === "cloned" || readPiProjectTrustState(workspace.repoPath).decision !== true)
		return { trusted: false, skillDirs: [] };
	const root = realpathSync(workspace.repoPath);
	const safePath = (path: string): string | undefined => {
		if (!existsSync(path)) return undefined;
		const actual = realpathSync(path);
		const rel = relative(root, actual);
		return rel &&
			!rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) &&
			rel !== ".." &&
			!isAbsolute(rel)
			? actual
			: undefined;
	};
	const skillDirs = [resolve(root, ".pi/skills"), resolve(root, ".agents/skills")]
		.map(safePath)
		.filter((path): path is string => Boolean(path));
	const contextFile = safePath(resolve(root, "AGENTS.md")) ?? safePath(resolve(root, "CLAUDE.md"));
	return { trusted: true, skillDirs, contextFile };
}
