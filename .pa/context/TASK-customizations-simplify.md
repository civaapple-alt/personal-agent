---
id: task-customizations-simplify
type: task-spec
status: done
title: "Simplify Customizations to Agents, pi-install plugins, and slash commands"
parent: module-web
depends-on: []
references: [submodule-server-server]
implements: []
covers: []
tags: [web, customizations, agent-profile, pi-commands]
---

## Intent

Customizations 与设置「技能 / 扩展」重复。收口为只展示：子 Agent Profiles（含新建）、`pi install` 插件、Composer `/` 斜杠命令；技能仅保留「技能浏览」跳转。去掉 Skills 清单、MCP 段，以及非目标的总览噪音。

## Acceptance

1. 页头保留「技能浏览」→ Settings 技能；无 Skills & Rules 列表段。
2. 保留 Custom Agents +「+ 新建 Agent」（创建/删除/内置防劫持行为不变）。
3. 仅展示 runtime `sourceKind=pi_package`（`pi install` 包）。
4. 展示与 Composer `/` 全量一致的 Pi 原生命令（含 `/skill:…`），按 `source`（skill / extension / prompt）分 section。
5. 去掉 MCP Servers 段与 PA 宿主扩展清单；副标题与搜索占位同步。
6. 更新 `e2e/customizations.spec.ts` 与 `apps/web/SPEC.md`。

## Decisions

- **插件源**：仅 `pi_package`。
- **斜杠**：全量（含 skill）；用 section 按 source 区分。
- **作用域**：宿主级 `GET /api/pi/commands`，无工作区选择器。

## Design

- 前端并联：`fetchAgentProfiles`（或瘦身后的 customizations 只取 agents）、`fetchRuntimeOverview` 滤 `pi_package`、`fetchPiCommands`。
- UI 四块：Agents | Pi install 插件 | Commands·skill | Commands·extension | Commands·prompt（空段可折叠或隐藏计数 0）。
- 不强制改服务端 `/api/customizations` 契约本轮可仍拉取但前端忽略 skills/mcp/extensions；优先直接换数据源以免继续展示错扩展。
- 验证：`e2e/customizations.spec.ts` + 相关 web 单测（若有）。
