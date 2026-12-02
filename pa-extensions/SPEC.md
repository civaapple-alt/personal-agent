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

`pa-extensions/*` 承载与 Personal Agent 宿主状态（Git Spaces、Skill 四步信任、`DialogBroker`、会话洞察、工作流 Skills、网页检索配置）深度联动的双半边扩展。每个扩展按端严格拆分 `./server`、`./web`（以及可选 `./pi` 钩子与 `skills/`）。

## 当前扩展家族（8 个）

- `human-question`：对接 `DialogBroker` 与 `pi-extensions/human-question`，渲染结构化人机澄清卡片并提交答复。
- `next-steps`：对接 `pi-extensions/next-steps`，在回合结束呈现可一键发送的下一步建议。
- `self-inspect`：提供只读自检工具与运行状态展示（内置 Skill：[pa-self-inspection](self-inspect/skills/pa-self-inspection/SKILL.md)）。
- `skill-capture`：提供 `propose_skill` 提案确认、落盘与 `skill_trust_policies` 四步信任 `tool_call` 门禁。
- `space`：提供 `read_space` / `save_space_page` 等 Git 资料空间读写工具与前端空间文档卡片。
- `visualize`：对接 `pi-extensions/visualize`，在对话中渲染 Mermaid 图表与沙盒 HTML 可视化预览。
- `web-access`：管理网页检索插件配置与检索结果展示。
- `workflow`：承载 PA 内置工作流 Skills（[pa-external-repo-evidence](workflow/skills/pa-external-repo-evidence/SKILL.md)、[pa-space-deliverables](workflow/skills/pa-space-deliverables/SKILL.md)、[pa-team-collaboration](workflow/skills/pa-team-collaboration/SKILL.md)、[pa-trust-capture](workflow/skills/pa-trust-capture/SKILL.md)）及 Pi 侧工作流扩展入口。

## 边界与不变量

- `./server` 与 `./web` 严禁交叉引用；`./web` 严禁引入 `node:*` 或服务端仓储（由 `npm run check:boundaries` 强制校验）。
- 全部扩展须通过宿主单一注册表装配，并遵守 `npm run check:pi-contract` 零豁免红线。
