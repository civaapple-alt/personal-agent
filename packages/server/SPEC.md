---
id: module-server
type: module-design
status: active
title: "@pa/server — Engine Host 引擎宿主"
parent: architecture
depends-on: [module-contracts, module-pi-rpc, module-extension-api, module-pa-extensions]
tags: [server, engine-host]
---

## 职责

`packages/server` 是三环架构中的 **Engine Host 环**，负责引导 HTTP/SSE 服务、强制执行组织与工作区 RBAC、驱动单轨统一编排引擎（`UnifiedChatRuntime`）、持久化 SQLite 元数据与无 Git 目录隔离资料空间，并按注册表装配 PA 宿主扩展与便携 Pi 扩展。

## 子模块与内部依赖边

- `orchestrator/`（[orchestrator/SPEC.md](src/orchestrator/SPEC.md)）：`UnifiedChatRuntime`、Pi RPC 执行装配、SQLite 轻总线（`project-event-bus`）、纯异步子代理委派与调度（`subagent-tools` / `subagent-scheduler`）、同仓写串行队列、跨模型独立审验、人机确认与运行洞察。依赖 `storage/`、`rpc/`、`extensions/`。
- `storage/`（[storage/SPEC.md](src/storage/SPEC.md)）：SQLite（`user_version = 1001`，15 张基础设施表 + 12 张统一引擎表，共 27 张）、`UnifiedRepo` 及 `.data/spaces/` 无 Git 目录隔离资料空间管理（`SpaceFileStore`）。无业务编排依赖。
- `server/`（[server/SPEC.md](src/server/SPEC.md)）：Hono HTTP 路由、鉴权与 ACL 中间件、SSE 事件总线与静态前端托管。依赖 `orchestrator/`、`storage/`、`extensions/`。
- `rpc/`（[rpc/SPEC.md](src/rpc/SPEC.md)）：宿主侧对 `@pa/pi-rpc` 的适配、进程生命周期管理与 `DialogBroker` 桥接。
- `extensions/`（[extensions/SPEC.md](src/extensions/SPEC.md)）：PA 宿主服务端扩展注册表与扩展发现装配。

## 公开面

- `@pa/server/boot`：供 `apps/cli` 与测试沙盒调用的标准启动入口。
- HTTP/SSE API：全部 Wire 契约定义在 `@pa/contracts`。

## 边界与不变量

- **禁止依赖**：`apps/web`、`react`、`pa-extensions/*/web`（由 `npm run check:boundaries` 强制校验）。
- **权限在宿主强制落地**：所有 API 与空间工具读写均经服务端 ACL 校验，绝不依赖前端隐藏按钮或提示词声明。
- **Pi 契约零豁免**：全模块严守 `npm run check:pi-contract` 规则，适配点登记在 [pi-compatibility.md](../../pi-compatibility.md)。
