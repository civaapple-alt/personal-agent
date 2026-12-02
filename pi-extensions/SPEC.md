---
id: module-pi-extensions
type: module-design
status: active
title: "pi-extensions/* — 便携纯 Pi 扩展家族"
parent: architecture
depends-on: []
tags: [extensions, pi-extensions, portable]
---

## 职责

`pi-extensions/*` 存放不依赖 Personal Agent 宿主架构、可直接被原生 `pi` 加载运行的便携扩展与配套 Skills。它们只通过标准 Pi Extension API 与工具契约工作，供 PA 复用也面向原生 Pi 生态保持可移植性。

## 当前扩展家族（4 个功能扩展 + `shared`）

- `human-question`：提供 `request_clarification` 工具，借 Pi `ctx.ui` 发起结构化澄清提问。
- `next-steps`：提供 `suggest_next_steps` 工具，输出结构化后续建议。
- `unified-board`：提供多专家公告板协作工具（`board_spawn`、`board_post`、`board_status` 等）与配套 Skills（`independent-review`、`team-queue`）。
- `visualize`：提供内联图表与 HTML 预览工具。
- `shared`：跨便携扩展复用的零宿主依赖辅助模块。

## 边界与不变量

- **零宿主依赖**：严禁 import 任何 `@pa/*` 包、PA 数据库表结构或宿主内部路径（由 `npm run check:boundaries` 强制校验）。
- **严守 Pi 契约**：必须通过 `npm run check:pi-contract` 全仓 0 豁免检查（不覆写 `--tools` 白名单、不破坏 Prompt Cache、不劫持 `/` 斜杠命令）。
