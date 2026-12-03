---
id: task-lightweight-readonly-subagents
type: task-spec
status: done
title: "Non-Project: lightweight read-only specialists + Spaces/Specs"
parent: module-web
depends-on: []
tags: [web, unified, subagent, spaces, specs]
---

## Goal

Non-Project（轻量仓库对话）支持 Grok-Build 式轻量专家：Main 按 AgentProfile 派工；Tab 只读查看、不可续聊；Spaces/Specs 可用且不强制升 Project。Project 模式保持可续聊分身。

## Product (confirmed)

- Main 可按 AgentProfile 派轻量专家；Tab 只读 +「不支持后续消息」；Project 可续聊分身分轨。
- Spaces：工作区 Space；专家写 `agents/<instanceName>/`；Main 短收口 / adopt。
- Specs：绑定仓只读面板；写 Spec / 建图仅 Main。

## Design (landed)

- `dispatchEphemeralSpecialist` + `SubagentToolHandler` null-`projectId` path；`runPersonalDirectTurn` mounts delegation tools and fire-and-forget specialist turns.
- `resolveUnifiedSpaceId` no longer nulls out non-Project specialists when workspace/user Space exists.
- UI: agent tabs on personal when multiple instanceNames；`lightweightViewOnly` composer；right pane Spaces + Specs.
- `GET /api/workspaces/:id/specs[+/:specId]` read-only.
