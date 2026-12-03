import { defineServerExtension } from "@pa/extension-api/server";

export const SPACE_TOOLS = ["read_space", "save_space_page"] as const;

export default defineServerExtension({
	name: "space",
	title: "资料空间读写",
	description: "向项目会话提供 read_space 与 save_space_page，按权限读写目录式资料空间。",
	kind: "host-bridge",
	tools: SPACE_TOOLS,
	builtinPiEntry: "pa-extensions/space/pi/index.ts",
});
