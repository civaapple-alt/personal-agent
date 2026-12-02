---
id: submodule-server-server
type: submodule-design
status: active
title: "server — Hono HTTP 路由、鉴权与 SSE 事件总线"
parent: module-server
depends-on: [submodule-server-orchestrator, submodule-server-storage, submodule-server-extensions]
tags: [server, http, sse, auth]
---

## 职责

`packages/server/src/server` 承载全部对外 HTTP/SSE 接口、身份认证与多组织 RBAC 中间件、以及前端静态资源托管。路由按职责拆分为 10 个模块：

- **单轨核心（`routes/unified.ts`）**：`/api/projects`、`/api/chats`（含消息发送、中止、运行记录）、`/api/agent-profiles`、`/api/customizations`、`/api/pi/commands`、`/api/projects/:id/board`、`/api/projects/:id/runs`、只读规格图谱（`GET /api/projects/:id/specs`、`GET /api/projects/:id/specs/:specId`，零磁盘写路由）、`/api/dialogs/:dialogId/respond`。
- **资料空间（`routes/spaces.ts`）**：`/api/spaces`、文档读写、Commit 历史与 Diff、版本反馈、附件管理与预览。
- **组织、工作区与预览（`routes/deliverables-orgs.ts`、`routes/workspace-folders.ts`）**：组织与工作区登记/授权、目录浏览器、工作区 Pi 信任与定制发现、本地预览服务管理。
- **认证、协作与管理（`routes/admin-auth.ts`、`routes/auth-collaborators.ts`）**：`/api/bootstrap`、`/api/runtime`、`/api/runtime/insights`、登录/注册/令牌、组织成员与邀请、平台设置与审计。
- **模型、信任与检索（`routes/model-settings.ts`、`routes/skill-trust.ts`、`routes/web-access.ts`）**：模型目录与配置、Skill 四步信任策略查询/更新、网页检索与环境变量管理。
- **实时通道**：`/api/events` SSE 事件流推送运行态增量。

## 边界与不变量

- 所有写路由必须经过身份与组织/项目/工作区 ACL 校验，入参统一使用 `@pa/contracts/schemas`（Valibot）校验。
- 路由层只做鉴权、校验、调用服务与响应组装，不直接拼装 Pi CLI 参数或编写 SQL 事务细节。
- 目录入口：[README.md](README.md)。
