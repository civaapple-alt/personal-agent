---
id: module-pa-extensions
type: module-design
status: active
title: "pa-extensions/* — PA 宿主双半边扩展家族"
parent: architecture
depends-on: [module-contracts, module-extension-api, module-pi-extensions]
tags: [extensions, pa-extensions]
---

## 职责

`pa-extensions/*` 承载与 Personal Agent 宿主状态（无 Git 目录隔离资料空间、Skill 四步信任、`DialogBroker`、会话洞察、工作流 Skills、网页检索配置）深度联动的双半边扩展。每个扩展按端严格拆分 `./server`、`./web`（以及可选 `./pi` 钩子与 `skills/`）。

## 当前扩展家族（8 个）

- `ask-user-question`：对接 `DialogBroker` 与 `pi-extensions/ask-user-question`，展示 Pi 对话并提交答复；兼容历史 `request_clarification` 工具记录。
- `next-steps`：对接 `pi-extensions/next-steps`，在回合结束呈现可一键发送的下一步建议。
- `self-inspect`：提供只读自检工具与运行状态展示（内置 Skill：[pa-self-inspection](self-inspect/skills/pa-self-inspection/SKILL.md)）。
- `skill-capture`：提供 `propose_skill` 提案确认、落盘与 `skill_trust_policies` 四步信任 `tool_call` 门禁。
- `space`：提供 `read_space` / `save_space_page` 等按 `ownerDir` 隔离的资料空间读写工具与前端空间文档卡片。
- `visualize`：对接 `pi-extensions/visualize`，在对话中渲染 Mermaid 图表与沙盒 HTML 可视化预览。
- `web-access`：管理网页检索插件配置与检索结果展示。
- `workflow`：承载 PA 三角色工作流 Skills 与仅对 Main Agent 注入的 3 行 `pa-workflow` 命名段路由扩展（Router：[pa-choosing-a-workflow](workflow/skills/pa-choosing-a-workflow/SKILL.md)、[pa-setting-up-a-project](workflow/skills/pa-setting-up-a-project/SKILL.md)；Worker：[pa-starting-a-new-project](workflow/skills/pa-starting-a-new-project/SKILL.md)、[pa-importing-a-codebase](workflow/skills/pa-importing-a-codebase/SKILL.md)、[pa-brainstorming](workflow/skills/pa-brainstorming/SKILL.md) 含 [fixing-a-bug.md](workflow/skills/pa-brainstorming/fixing-a-bug.md) 与 [amending-specs.md](workflow/skills/pa-brainstorming/amending-specs.md)、[pa-team-collaboration](workflow/skills/pa-team-collaboration/SKILL.md)、[pa-space-deliverables](workflow/skills/pa-space-deliverables/SKILL.md)、[pa-trust-capture](workflow/skills/pa-trust-capture/SKILL.md)；Concept：[pa-writing-specs](workflow/skills/pa-writing-specs/SKILL.md)、[pa-asking-clarifications](workflow/skills/pa-asking-clarifications/SKILL.md)、[pa-external-repo-evidence](workflow/skills/pa-external-repo-evidence/SKILL.md)）。

## 边界与不变量

- `./server` 与 `./web` 严禁交叉引用；`./web` 严禁引入 `node:*` 或服务端仓储（由 `npm run check:boundaries` 强制校验）。
- 全部扩展须通过宿主单一注册表装配，并遵守 `npm run check:pi-contract` 零豁免红线。

## 关键决策与权衡

- **无运行时状态机的纯 Skill 工作流**：`workflow` 不维护 YAML 流水线或宿主 DAG 状态机；工作流以 Router / Worker / Concept 三角色 Skill + `<150` 行 Sibling Docs 组织，扩展新流程只需新增 Skill 目录与一条路由行。
- **已知限制**：长会话经 Pi `session_compact` 压缩后，当前依靠 3 行 `pa-workflow` 命名段中的“重读当前工作流 `SKILL.md`”指令兜底，暂未在宿主侧维护独立的 `skillCarryover` 正文重挂机制。
