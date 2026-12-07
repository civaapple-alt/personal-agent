---
id: task-skill-linked-agents
type: task-spec
status: done
title: "List a plugin's agents when the user selects its skill"
parent: submodule-server-orchestrator
depends-on: [task-plugin-agent-dispatch]
references: [module-pi-rpc]
implements: []
covers: []
tags: [orchestrator, skills, subagent]
---

## Intent

用户用 `/skill:<name>` 选中一个已添加插件里的技能时，主会话这一轮能看到该插件的 `agents/*.md`，并按已有约定 `invoke_subagent`。这些角色不写入 Profile，也不出现在可编辑的子智能体列表。

## Decisions

- 关联范围是同一个已添加插件副本里的全部 `agents/*.md`，不是技能正文里点到的名字。
- 只在用户消息以 `/skill:<name>` 开头的主会话回合附加。消息本身不改写。没有落在 `pa-local` 已添加插件里的技能不附加。
- 稳定的「可用子 Agent Profile」列表仍只有已保存 Profile。插件角色写在另一段：名字、简介，以及「直接 invoke_subagent，不要 define_subagent」。正文仍在派发时从副本读取。
- 同名已保存 Profile 仍优先。这一段要标明该名字已被占用，避免主会话再定义一条。

## Acceptance

1. 用户发送 `/skill:modernize-harden` 时，主会话提示能看到该插件副本里的 `security-auditor` 等角色，且数据库不新增 Profile。
2. 普通消息的主会话提示与现在的 Profile 列表一致，不出现这些角色。
3. 同名 Profile 已存在时，这段说明标明被占用；`define_subagent` 仍会覆盖已保存 Profile，本任务不改变那条路径。
