---
id: module-contracts
type: module-design
status: active
title: "@pa/contracts — Typed Wire 共享契约环"
parent: architecture
depends-on: []
tags: [contracts, wire, schemas]
---

## 职责

`@pa/contracts` 是三环架构中的 **Typed Wire 环**，定义引擎宿主与网页工作台之间的全部前后端共享 DTO、事件信封（SSE）、错误码与运行时校验 Schema（`@pa/contracts/schemas`，基于 Valibot）。它是前端与后端之间唯一允许的耦合面。

## 公开面

- `@pa/contracts`：领域 DTO 类型（Organization、Workspace、Project、Chat（含可空 `modelSelection`）、AgentProfile、UnifiedBoard、TaskRun、Space、SpecGraph、Skill 发现、Customizations、DialogBroker）与 SSE 事件联合类型。
- `@pa/contracts/schemas`：HTTP 请求体与响应边界的 Valibot 运行时校验 Schema（含 `UpdateChatSchema.modelSelection`）。

## 边界

- **允许依赖**：仅纯运行时无关库（`valibot`）。
- **禁止依赖**：任何 `node:*` 内置模块、`react`、DOM API 或其他 `@pa/*` 工作区包（由 `npm run check:boundaries` 强制校验）。

## 不变量

- 跨边界入参校验统一通过 `@pa/contracts/schemas` 完成，不在路由层手写重复校验分支。
- 契约变更必须同步评估前后端兼容性与对应测试，绝不在 `contracts` 中引入服务端业务状态或数据库耦合。
