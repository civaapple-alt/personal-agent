---
id: task-plain-isolation-copy
type: task-spec
status: done
title: "Plain-language runtime boundary copy on Agent 底座"
parent: module-web
depends-on: [submodule-server-orchestrator]
tags: [web, settings, copy, ux]
---

## Goal

Replace technical “调用隔离策略 / 单轨 UnifiedChatRuntime / CLI flag badges” with plain-language runtime boundary copy for current 0.10.x users.

## Product

Confirmed:
- Do not emphasize single-track / UnifiedChatRuntime / flag soup.
- **Directly contrast 个人版 vs 团队版** (edition = `requireAuth`); mark 当前实例.
- Use **Main / 子代理 / Agent Profile** wording (builtin + agents/*.md-style discovery); do not say legacy 角色/岗位.
- Skill inheritance still explained per edition and `PA_LOCAL_PI_RESOURCES`.

## Design

1. `isolationModes` returns two plain cards: `personal` / `team`.
2. Settings「运行边界」renders both; badge 当前 on the active edition.
3. Update contracts id union, tests, SPEC/CHANGELOG.
