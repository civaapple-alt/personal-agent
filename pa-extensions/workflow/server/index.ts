import { defineServerExtension } from "@pa/extension-api/server";

export default defineServerExtension({
	name: "workflow",
	title: "PA 协作与交付 Skills",
	description:
		"PA 宿主内置三角色工作流 Skills（Router / Worker / Concept）与仅对 Main Agent 装配的 3 行 pa-workflow 命名段路由扩展。",
	kind: "host-bridge",
	tools: [],
	workflowSkillDir: "pa-extensions/workflow/skills",
});
