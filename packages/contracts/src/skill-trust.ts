export type SkillTrustScope = "global" | "org" | "personal" | "workspace";
export interface ManagedSkillEntryDto {
	scope: SkillTrustScope;
	scopeId: string;
	scopeLabel: string;
	name: string;
	description: string;
	filePath: string;
	scripts: string[];
}

export interface ManagedSkillScriptDetailDto {
	path: string;
	content: string;
	truncated?: boolean;
}

export interface ManagedSkillDetailDto {
	scope: SkillTrustScope;
	scopeId: string;
	name: string;
	filePath: string;
	content: string;
	truncated?: boolean;
	scripts: ManagedSkillScriptDetailDto[];
	files?: ManagedSkillScriptDetailDto[];
}

export interface PiNativeSkillDetailDto {
	name: string;
	source: string;
	filePath: string | null;
	content: string;
	truncated?: boolean;
	files: ManagedSkillScriptDetailDto[];
}

export interface PiNativeSkillDto {
	name: string;
	description: string;
	/** Resource source reported by Pi `get_commands` (e.g. `local`, `git:github.com/...`, `npm:...`). */
	source: string;
	/** Scope reported by Pi (`user` | `project` | `temporary`). */
	scope: string;
	/** Origin reported by Pi (`package` | `top-level`). */
	origin: string;
	/** File path reported by Pi `sourceInfo.path` (redacted for non-owner collaborators). */
	filePath: string | null;
}

export function isValidSkillTrustScope(raw: unknown): raw is SkillTrustScope {
	return raw === "global" || raw === "org" || raw === "personal" || raw === "workspace";
}
