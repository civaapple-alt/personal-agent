# PA Runtime, MCP & Extension Troubleshooting

## 1. Missing Tool in a Turn

Check the actual Pi session tool list and the unified runtime launch configuration. Registry entries do not prove a tool is mounted. `ask_user_question` is mounted for Main sessions with a dialog handler; subagents return questions to Main.

## 2. MCP Server Not Available
- PA passes `--extension builtin:mcp` to Pi workers; MCP server definitions live in Pi's own config (`~/.pi/agent/mcp.json` or trusted workspace `.pi/mcp.json`).
- Verify `GET /api/runtime` under `pi-builtin-mcp` to see which roles declared `mcpDependencies`.
- Never claim an MCP tool ran unless a `tool_execution_end` event with `isError: false` is observed.

## 3. Skill Not Discovered

Check the Skill directory, its `SKILL.md` frontmatter, Pi resource discovery and workspace trust. Use Pi `get_commands` to check manual `/skill:*` commands; do not parse the system prompt.

## 4. `pi-web-access` Search Issues
- Provider priority is `Exa → DeepSeek → Kimi` (`auto`), configurable in **Settings → 扩展插件** or `.env`.
- `worker-runtime` strips per-call `proxy` overrides and tags GitHub `fetch_content` results with `temporary_clone` vs `github_api` evidence.
