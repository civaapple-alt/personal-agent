---
id: submodule-server-server
type: submodule-design
status: active
title: "server — Hono HTTP 路由、鉴权与 SSE 事件总线"
parent: module-server
depends-on: [module-contracts, module-pi-extensions]
tags: [server, http, sse, auth]
---

## 职责

`packages/server/src/server` 承载全部对外 HTTP/SSE 接口、身份认证与多组织 RBAC 中间件、以及前端静态资源托管。路由按职责拆分为 10 个模块：

- **单轨核心（`routes/unified.ts`）**：`/api/projects`（含 `POST`/`PATCH` 的 `workspaceIds` 绑定与 `status` 归档/恢复、`GET /api/projects/:id/workspaces`、`PATCH` 更新名称/分组，以及 `myRole`/`canExecute` 权限字段）、`/api/chats`（含 `POST`/`PATCH` 的 Main `modelSelection`——经 `validateModelSelection` 与常用模型池校验，`null` 清除；子代理拒绝设置——以及标题/`status`、消息发送——仅 Project 子代理对话在运行中走 `steer`、空闲走 `user_direct_subagent`；Main（Project 与个人/仓库）这一轮未结束时拒绝（409）、中止、运行记录）、`/api/agent-profiles`、`/api/customizations`、`/api/pi/commands`、`/api/projects/:id/board`、`/api/projects/:id/runs`（含 `POST /api/projects/:id/runs/:runId/resume` 中断显式续接）、`/api/projects/:id/background-commands`（列表、日志与停止）、只读规格图谱（`GET /api/projects/:id/specs`、`GET /api/projects/:id/specs/:specId`，零磁盘写路由）、`/api/dialogs/:dialogId/respond`。
- **资料空间（`routes/spaces.ts`）**：`/api/spaces`、按 `ownerDir` 隔离的 `docs/` 与 `artifacts/` 目录文件树与文档读写、附件上传管理与预览（无 Git 历史与版本反馈路由）。
- **组织、工作区与预览（`routes/deliverables-orgs.ts`、`routes/workspace-folders.ts`）**：组织与工作区登记/授权、目录浏览器、工作区 Pi 信任与定制发现、本地预览服务管理。
- **认证、协作与管理（`routes/admin-auth.ts`、`routes/auth-collaborators.ts`）**：`/api/bootstrap`、`/api/runtime`、`/api/runtime/insights`、登录/注册/令牌、组织成员与邀请、平台设置与审计。
- **模型、信任与检索（`routes/model-settings.ts`、`routes/skill-trust.ts`、`routes/web-access.ts`、`routes/local-resources.ts`）**：模型目录与配置、按作用域浏览 Skill 和只读预览、网页检索与环境变量管理。超级管理员或本机回环所有者可用 `GET /api/admin/runtime/local-resources` 列出已登记市场，`GET /api/admin/runtime/local-resources/detail` 查看一个插件或目录里的技能、子智能体、MCP、规则和命令，并用 `POST /api/admin/runtime/local-resources` 登记目录或启用其中一个插件。`DELETE` 同一路径、正文 `{ path, item }` 只取消该插件的副本（见 [module-pi-rpc](../../../../packages/pi-rpc/SPEC.md)）。
- **实时通道**：`/api/events` SSE 事件流推送运行态增量。

## 边界与不变量

- 所有写路由必须经过身份与组织/项目/工作区 ACL 校验，入参统一使用 `@pa/contracts/schemas`（Valibot）校验。
- 路由层只做鉴权、校验、调用服务与响应组装，不直接拼装 Pi CLI 参数或编写 SQL 事务细节。
- `bootHost` 必须确保 `defaultWorkspacesRoot`（默认 `.data/team-workspaces`）目录存在：`GET /api/models` 等 Pi 探测以该路径为 cwd，缺失时 Node `spawn` 会误报为可执行文件 ENOENT。
- `bootHost` 经 `ensureScratchWorkspace` 登记固定「临时问答」Workspace（id 优先 `ws_pa_scratch`，路径为 `PA_DEFAULT_WORKSPACE_DIR` 或 `~/.pa/workspaces/default`，并种子最小 `AGENTS.md`），供落地 New Chat 在不代入业务仓上下文时使用。

## 关键决策与权衡

- **Specs 路由严格只读、零磁盘写接口**：`GET /api/projects/:id/specs` 与 `GET /api/projects/:id/specs/:specId` 直接复用 `pi-extensions/spec-graph/core` 的惰性重验读索引，不暴露 `PATCH`/`POST` 写路由；所有 Spec 变更归 Agent 通过 `spec_*` 工具在写队列保护下完成，避免 HTTP 与运行期子进程并发写盘竞争。
- **兄弟依赖边归父 Spec**：本模块与同级子模块（`orchestrator`、`storage`、`extensions`）之间的依赖关系统一记录在父级 [packages/server/SPEC.md](../../SPEC.md)，不在叶子重复维护。

- 目录入口：[README.md](README.md)。
