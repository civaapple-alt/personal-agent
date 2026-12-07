---
id: submodule-server-storage
type: submodule-design
status: active
title: "storage — SQLite 27 表与无 Git 目录隔离资料空间"
parent: module-server
depends-on: [module-contracts]
tags: [storage, sqlite, spaces]
---

## 职责

`packages/server/src/storage` 拥有引擎宿主的全部持久化边界，分为关系型元数据（`node:sqlite`）与无 Git 普通目录资料空间（`.data/spaces/`）两层：

- **SQLite 元数据（`user_version = 1001`，共 27 张表）**：
  - `schema.ts` 维护 15 张基础设施表（用户与会话/令牌、组织与成员/邀请、工作区目录/链接/授权、资料空间与文档索引、上传索引、平台设置、审计日志与保留但不再使用的旧 `skill_trust_policies`）。
  - `unified-schema.ts` 与 `UnifiedRepo` 维护 12 张统一引擎表（`projects`（含 `group_name`）、`project_workspaces`（`setProjectWorkspaces` 全量替换并同步 Main `chats.workspace_id`）、`project_members`、`agent_profiles`、`org_agent_profile_overrides`、`chats`（含可空 `model_selection_json`，仅 Main 可写）、`unified_board_members`、`unified_board_posts`、`task_runs`（含 `title`/`trigger_source`/`artifacts_json` / `tool_cards_json` / `prompt_text`：用户触发回合的完整提示词，`title` 仅前 80 字；索引 `(chat_id, created_at)` 供个人对话列表计算 `lastActivityAt` = 最新 TaskRun 时间，无运行时回退 `updated_at`）、`review_evidence`（仅保留历史数据）、`project_events`、`project_event_offsets`）。
- **无 Git 目录隔离资料空间（`SpaceFileStore`）**：以普通文件目录存储正文与目录产物，项目空间按 `spaces/<projectId>/<owner>/{docs,artifacts}/` 隔离所有权（每个 Agent 仅可写自有目录、同项目全员可读），强制 canonical 路径校验、symlink 逃逸拒绝与同 `<spaceId>/<ownerDir>` 内存串行写队列。

## 边界与不变量

- **存储不双写**：业务代码仓文件留在业务仓 Git 中，资料空间正文留在 `.data/spaces/` 普通目录中，SQLite 只存结构化索引与元数据；Pi 会话历史归 Pi `--session` 文件。
- **零编排耦合**：`storage/` 不得依赖 `orchestrator/` 或 `server/` 路由层。
- **目录与个人空间隔离**：人类用户的 `user` 个人空间严格仅本人可读写（含超级管理员亦不可越权访问）；子 Agent 绝不回退或越权触碰用户个人空间，也不得越权写入他人 `ownerDir`。

## 关键决策与权衡

- **Fail-closed 库版本（`user_version = 1001`）**：拒绝静默打开或就地迁移旧版 `0.9.x`（`PA70`）数据库，避免保留 10 张已废弃旧表及双轨迁移负担，同时保证旧库文件逐字节不被误改。
- **内置画像文案随预设刷新**：重开数据库时，把 `scope = builtin` 且 `source = builtin` 的 `description` 与 `system_prompt` 写成当前英文预设。不改工具、组织模型覆盖和自定义画像。
- **Node 内置 `node:sqlite`**：选择 `DatabaseSync` 替代原生 C++ SQLite 绑定，消除跨平台原生编译与打包负担（要求 Node `>=22.19.0`）。

完整表结构与索引见 [SQLite 库表设计参考](../../../../docs/reference/database-schema.md)，空间模型见 [资料空间模型参考](../../../../docs/reference/space-model.md)。
