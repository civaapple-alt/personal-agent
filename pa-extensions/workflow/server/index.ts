import { defineServerExtension } from "@pa/extension-api/server";

export default defineServerExtension({
	name: "workflow",
	title: "PA 协作与交付 Skills",
	description:
		"PA 宿主内置协作/交付/技能沉淀/证据流程 Skills 目录（通过 Pi 原生 --skill 按需发现，不再注入强路由系统提示）。",
	kind: "host-bridge",
	tools: [],
	workflowSkillDir: "pa-extensions/workflow/skills",
});
