---
id: module-pi-rpc
type: module-design
status: active
title: "@pa/pi-rpc — 纯 Pi RPC 子进程原语底座"
parent: architecture
depends-on: [module-contracts]
tags: [pi-rpc, subprocess, protocol]
---

## 职责

`@pa/pi-rpc` 封装与本机 `pi --mode rpc` 子进程的底层通信原语：进程拉起、JSONL 帧编解码、会话命令（`prompt`、`abort`、`get_commands`）、流式事件订阅、超时/清理以及 `ctx.ui` 对话框往返桥接（`DialogBroker`）。本包只关心 Pi RPC 协议本身，不含任何 PA 业务模型或 SQLite 逻辑。

## 公开面

- 进程会话控制器、RPC 命令发送器、事件订阅与中断句柄。
- `DialogBroker`：将 Pi 子进程发出的结构化 UI 确认/提问请求挂起为可响应句柄，供宿主 HTTP 接口（`/api/dialogs/:id/respond`）回填结果。
- 目录补充说明：[README.md](README.md)

## 边界

- **允许依赖**：Node.js 内置模块与 `@pa/contracts`（仅类型/共享协议常量）。
- **禁止依赖**：`packages/server`、`apps/*`、`react`、`node:sqlite` 或任何业务仓储（由 `npm run check:boundaries` 强制校验）。

## 不变量

- 严禁在同一子进程上重叠发送冲突的 `prompt` 请求；取消操作必须可靠透传 `abort` 并回收子进程句柄。
- 所有 Pi 协议适配与版本假设必须同步登记在 [pi-compatibility.md](../../pi-compatibility.md)。
