---
id: task-shipped-agent-profiles
type: task-spec
status: done
title: Narrow the profiles shipped with Personal Agent
parent: submodule-server-orchestrator
depends-on: []
references: [task-workspace-agent-files]
implements: []
covers: []
tags: [orchestrator, agent-profile]
---

# 随包 Profile

## Intent

按「技能写步骤，Profile 只定义一个窄身份」整理随包角色。内置四角色继续覆盖通用侦察、方案、实现和审阅。随包只放它们没覆盖、并且工具边界能强制住的职责。

## Acceptance

- 随包为 `flash-worker`、`test-writer`、`doc-writer`、`security-auditor`。
- `security-auditor` 无 `edit` / `write`，只报告能对上路径的安全问题。
- 不新增 explore、plan、implementer、reviewer、researcher、design-doc-writer、design-doc-reviewer。

## Design

- `flash-worker` 在契约内处理审阅意见；意见越出契约就停。
- `test-writer` 沿用现有测试写法，一个测试只覆盖任务点名的一个行为；发现产品缺陷就停。
- `doc-writer` 不把点名修改展开成设计文档。
- 不恢复已删除的自定义 `security-auditor` 数据库行。同名已保存 Profile 仍优先。
