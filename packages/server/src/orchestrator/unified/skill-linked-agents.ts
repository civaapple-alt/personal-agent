/** Plugin agents to mention when the user message starts with `/skill:<name>`. */

import { defaultPiSkillsRoot, listAgentsForSelectedSkill, parseSelectedSkillName } from "@pa/pi-rpc/local-resources";
import type { UnifiedRunStore } from "./run-state.ts";

export function skillLinkedAgentsForPrompt(
	store: UnifiedRunStore,
	prompt: string,
): Array<{ name: string; description: string; occupied: boolean }> | undefined {
	const name = parseSelectedSkillName(prompt);
	if (!name) return undefined;
	const agents = listAgentsForSelectedSkill(defaultPiSkillsRoot(), name);
	if (agents.length === 0) return undefined;
	return agents.map((agent) => ({
		name: agent.name,
		description: agent.description,
		occupied: store.getAgentProfileByName(agent.name) !== null,
	}));
}
