---
id: task-workspace-agent-files
type: task-spec
status: done
title: Recognize workspace agent files as profiles
parent: submodule-server-orchestrator
depends-on: []
references: []
implements: []
covers: []
tags: [orchestrator, agent-profile]
---

# 工作区 Agent 文件

## Intent

加载工作区时，把 `.pi/agents` 与 `.pa/agents` 里的 `*.agent.md` 认成可派发的 Profile。文件形状参考 `.github/agents`。正在运行的 Personal Agent 仓库里的这些文件是随包 Profile，其他工作区的只跟该工作区走。

## Acceptance

- 读取两个目录中的 `*.agent.md`。`name` 收成 slug，正文是系统提示。未写工具时用只读四件套。
- 同名已保存 Profile（含停用）优先，不把文件写入数据库。
- 进程目录是 `personal-agent` 仓库时，这些 Profile 在所有对话可派，列表归入「PA 随包」。本仓库随包 `flash-worker`、`test-writer`、`doc-writer`。
- 其他工作区的文件只在绑定该工作区的对话里可派，列表按工作区名称分组，页面上不能删除。

## Design

- `.pi/agents` 先于 `.pa/agents`，同名用先读到的一份。不扫描 `.github/agents`。
- 含 `*`、`define_subagent`、`invoke_subagent` 的文件不采用。
- 派发工具以文件为准。`profile_id` 为空，正文写入该次 `role_prompt`。
- 随包只认进程所在的 PA 仓库，不把别的检出全局注入。
