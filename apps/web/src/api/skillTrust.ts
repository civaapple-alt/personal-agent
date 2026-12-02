import type {
	ManagedSkillDetailDto,
	ManagedSkillEntryDto,
	PiNativeSkillDetailDto,
	PiNativeSkillDto,
	SkillTrustScope,
} from "@pa/contracts/skill-trust";
import { requestJson } from "./client.ts";

export type { ManagedSkillDetailDto, ManagedSkillEntryDto, PiNativeSkillDetailDto, PiNativeSkillDto, SkillTrustScope };

export interface ManagedSkillsListResponse {
	skills: ManagedSkillEntryDto[];
	piNativeSkills?: PiNativeSkillDto[];
	piNativeSkillsError?: string | null;
}

export function fetchManagedSkills(options?: { refresh?: boolean }): Promise<ManagedSkillsListResponse> {
	const path = options?.refresh ? "/api/skills?refresh=1" : "/api/skills";
	return requestJson<ManagedSkillsListResponse>(path);
}

export function fetchManagedSkillDetail(params: {
	scope: SkillTrustScope;
	scopeId: string;
	skillName: string;
}): Promise<{ detail: ManagedSkillDetailDto }> {
	const query = new URLSearchParams({
		scope: params.scope,
		scopeId: params.scopeId,
		skillName: params.skillName,
	});
	return requestJson<{ detail: ManagedSkillDetailDto }>(`/api/skills/detail?${query.toString()}`);
}

export function fetchPiNativeSkillDetail(params: {
	name: string;
	source: string;
}): Promise<{ detail: PiNativeSkillDetailDto }> {
	const query = new URLSearchParams({
		name: params.name,
		source: params.source,
	});
	return requestJson<{ detail: PiNativeSkillDetailDto }>(`/api/skills/native-detail?${query.toString()}`);
}
