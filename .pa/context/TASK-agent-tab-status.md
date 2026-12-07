---
id: task-agent-tab-status
type: task-spec
status: done
title: Show running tabs and the subagent assignment
parent: module-web
depends-on: []
references: [submodule-server-orchestrator]
implements: []
covers: []
tags: [web, orchestrator, subagent]
---

# 标签运行标记与子代理派工内容

## Intent

Main 与子代理标签在该代理仍有排队或运行中的 TaskRun 时显示与 Agents 条相同的闪烁圆点。子代理标签在回复之上展示一行角色简介和这次派工的任务全文。Main 卡片仍只显示短标题，不把派工正文当成用户气泡。

## Acceptance

- Main 或子代理有 `queued` / `running` 的 run 时，对应标签出现运行圆点；结束后圆点消失。
- 子代理标签能看到角色简介和完整任务；只有回复、没有这两段的现状不再出现。
- 新派工把任务写入 `promptText`，把一行简介写入 `roleDescription`。更早的派工没有这两列时，从该次 Pi 会话的第一条用户消息补出任务；简介补不回来则留空。
