# 统一子代理委派便携扩展（`pi-extensions/unified-board/`）

对应 `P-1004` / [P-1010](../../docs/proposed/p-1010.md) 的极简 3 工具便携 Pi 扩展，零 `@pa/*` / `packages/*` 依赖，严格遵循 `npm run check:pi-contract`（0 豁免）：

- [index.ts](index.ts)：
  - 仅在 `PA_UNIFIED_ROLE=main` 时注册 `define_subagent` 与纯异步 `invoke_subagent`（防止子 Agent 递归派生）；
  - 为 `main` 与 `subagent` 注册 `report_artifacts`（登记本次产出的资料空间或代码文件引用）；
  - 在 `session_start` 仅以只读方式读取 `pi.getActiveTools()` 上报 `/ready`，绝不调用 `setActiveTools(getAllTools())` 或在 `before_agent_start` 拼接动态 `Active tools:`。
- 内置轻量示例协作 Skill（均声明 `disable-model-invocation: true`，通过 Pi 原生 `get_commands` 按需 `/skill:<name>` 触发）：
  - [team-queue](skills/team-queue/SKILL.md)
  - [independent-review](skills/independent-review/SKILL.md)
