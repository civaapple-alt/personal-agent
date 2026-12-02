---
id: module-extension-api
type: module-design
status: active
title: "@pa/extension-api — 内部双半边扩展全量契约"
parent: architecture
depends-on: [module-contracts]
tags: [extensions, api]
---

## 职责

`@pa/extension-api` 定义 PA 宿主扩展（`pa-extensions/*`）与宿主引擎/前端之间的双半边契约，明确分离服务端能力装配与浏览器端卡片/面板渲染接口。

## 公开面

- `@pa/extension-api/server`：服务端扩展定义助手、宿主上下文服务接口与扩展注册表契约。
- `@pa/extension-api/web`：前端扩展定义助手、工具卡片渲染器（ToolRenderer）与 UI 交互通道契约。
- 目录补充说明：[README.md](README.md)

## 边界

- **严格半边隔离**：`./web` 严禁引用 `node:*` 或 `./server`；`./server` 严禁引用 `react` 或 `./web`（由 `npm run check:boundaries` 强制校验）。
- 仅依赖 `@pa/contracts` 与对应端允许的纯类型依赖。

## 不变量

- 扩展与核心宿主仅通过本包声明的显式契约交互，核心模块不直接耦合扩展内部实现细节。
