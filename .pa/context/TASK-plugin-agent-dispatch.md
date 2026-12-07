---
id: task-plugin-agent-dispatch
type: task-spec
status: draft
title: "Dispatch plugin agents by name without saving profiles"
parent: submodule-server-orchestrator
depends-on: []
references: [module-pi-rpc, module-web]
implements: []
covers: []
tags: [orchestrator, marketplace, subagent]
---

## Intent

已添加的市场插件里，`agents/*.md` 是可派发角色的参考，不是 `AgentProfile`。主会话按名字 `invoke_subagent`。角色正文来自文件，这一次的工具白名单和任务范围由派发的主会话决定。

## Decisions

- 不把这些文件写入 `agent_profiles`，也不调用 `define_subagent`。取消插件并删除副本后，名字即解析不到。
- 同名的已有 Profile（含已停用的）优先，不回落到插件文件，也不覆盖。多个已添加插件同名时，用副本目录创建时间更早的一份。`enabled.json` 的字母序不是添加顺序。详情标明后添加的同名已被先添加的插件占用。
- 文件 frontmatter 里的工具名不是白名单。`invoke_subagent` 在名字落到插件角色时必须带本次的 Pi 工具列表。缺省、空列表、`*`、`define_subagent` 或 `invoke_subagent` 都拒绝。已有 Profile 的工具不因调用参数放宽。任务范围写在 `task` 里。
- 技能文件不改。主会话提示说明：技能要 spawn / 派发的名字不在已保存 Profile 里时，仍 `invoke_subagent`，`profile` 用该名字，任务原文入 `task`，本次工具入 `tools`；同名并行换 `instanceName`。解析不到则告诉用户。
- 只有市场里点过「添加」的插件参与解析。`pi install` 只登记路径的包不参与。仅 Main 可派。这些角色不出现在可编辑的子智能体列表。

## Acceptance

1. 对已添加插件中的 `architecture-critic` 调用 `invoke_subagent`，且传入 Pi 工具和任务正文时，该次子代理使用文件正文，工具以这次传入的为准，数据库不新增 Profile。
2. 不传工具，或名字已被已有 Profile 占用，或两个插件同名时点名后添加的那份，调用按上面的规则拒绝或落到先添加的一份。
3. 取消插件后，同名调用解析不到。
