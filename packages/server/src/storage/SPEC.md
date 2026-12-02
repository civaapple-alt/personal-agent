---
id: submodule-server-storage
type: submodule-design
status: active
title: "storage — SQLite 26 表与 Git 资料空间存储"
parent: module-server
depends-on: [module-contracts]
tags: [storage, sqlite, git-spaces]
---

## 职责

`packages/server/src/storage` 拥有引擎宿主的全部持久化边界，分为关系型元数据（`node:sqlite`）与 Git 资料空间（`.data/spaces/`）两层：

- **SQLite 元数据（`user_version = 1001`，共 26 张表）**：
  - `schema.ts` 维护 16 张基础设施表（用户与会话/令牌、组织与成员/邀请、工作区目录/链接/授权、资料空间索引与版本反馈、上传索引、平台设置、审计日志与 `skill_trust_policies`）。
  - `unified-schema.ts` 与 `UnifiedRepo` 维护 10 张统一引擎表（`projects`、`project_workspaces`、`project_members`、`agent_profiles`、`org_agent_profile_overrides`、`chats`、`unified_board_members`、`unified_board_posts`、`task_runs`、`review_evidence`）。
- **Git 资料空间**：为每个组织、工作区、个人与自定义空间维护独立 Git 仓库，提供文档正文读写、Commit 历史、Unified Diff、目录附件与并发修订冲突校验。

## 边界与不变量

- **存储不双写**：业务代码仓文件留在业务仓 Git 中，资料空间正文留在 `.data/spaces/` Git 仓库中，SQLite 只存结构化索引与元数据；Pi 会话历史归 Pi `--session` 文件。
- **零编排耦合**：`storage/` 不得依赖 `orchestrator/` 或 `server/` 路由层。
- **个人空间物理隔离**：人类用户的 `user` 个人空间严格仅本人可读写（含超级管理员亦不可越权访问）。

## 关键决策与权衡

- **Fail-closed 库版本（`user_version = 1001`）**：拒绝静默打开或就地迁移旧版 `0.9.x`（`PA70`）数据库，避免保留 10 张已废弃旧表及双轨迁移负担，同时保证旧库文件逐字节不被误改。
- **Node 内置 `node:sqlite`**：选择 `DatabaseSync` 替代原生 C++ SQLite 绑定，消除跨平台原生编译与打包负担（要求 Node `>=22.19.0`）。

完整表结构与索引见 [SQLite 库表设计参考](../../../../docs/reference/database-schema.md)，空间模型见 [资料空间模型参考](../../../../docs/reference/space-model.md)。
