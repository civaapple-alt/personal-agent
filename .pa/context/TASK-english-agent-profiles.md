---
id: task-english-agent-profiles
type: task-spec
status: done
title: English text for builtin and shipped profiles
parent: submodule-server-orchestrator
depends-on: []
references: [task-shipped-agent-profiles]
implements: []
covers: []
tags: [orchestrator, agent-profile]
---

# 内置与随包 Profile 用英文

## Intent

内置四份和随包四份的一行说明与系统提示都用英文。界面分组名仍用现有中文。

## Acceptance

- `scout`、`planner`、`worker`、`reviewer` 与 `flash-worker`、`test-writer`、`doc-writer`、`security-auditor` 的 description 和系统提示不含中文。
- 重开数据库时刷新内置画像的 description 与 system prompt，不改工具、组织模型覆盖和自定义画像。
