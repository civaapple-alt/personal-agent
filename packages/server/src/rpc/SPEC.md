---
id: submodule-server-rpc
type: submodule-design
status: active
title: "rpc — 宿主侧 Pi RPC 适配与会话桥接"
parent: module-server
depends-on: [module-pi-rpc, module-contracts]
tags: [rpc, pi-rpc, dialog-broker]
---

## 职责

`packages/server/src/rpc` 将底层无业务耦合的 `@pa/pi-rpc` 接入 PA 引擎宿主，负责向宿主提供受控的 Pi RPC 子进程工厂、命令查询（`get_commands`）、运行期日志/错误归类以及 `DialogBroker` 实例生命周期管理。

## 边界与不变量

- 协议级帧解析与子进程底层通信归 `packages/pi-rpc`，本模块不重复实现 JSONL 协议解析。
- 所有向 Pi 暴露的环境变量与 CLI flags 保持精简、可观测，并受 `npm run check:pi-contract` 约束。
- 目录入口：[README.md](README.md)。
