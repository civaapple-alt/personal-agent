# PA Runtime, MCP & Extension Troubleshooting

## 1. Missing Tool in a Turn

Check the actual Pi session tool list and the unified runtime launch configuration. Registry entries do not prove a tool is mounted. `ask_user_question` is mounted for Main sessions with a dialog handler; subagents return questions to Main.

## 2. MCP Server Not Available
- Unified runtime does not explicitly mount `builtin:mcp`; registry presence does not prove availability.
- Never claim an MCP tool ran unless a `tool_execution_end` event with `isError: false` is observed.

## 3. Skill Not Discovered

Check the Skill directory, its `SKILL.md` frontmatter, Pi resource discovery and workspace trust. Use Pi `get_commands` to check manual `/skill:*` commands; do not parse the system prompt.

## 4. `pi-web-access` Search Issues
- Provider priority is `Exa → DeepSeek → Kimi` (`auto`), configurable in **Settings → 扩展插件** or `.env`.
- Check installation and the selected provider key; Main and subagents mount the package only when both are available. Do not expose key values.
