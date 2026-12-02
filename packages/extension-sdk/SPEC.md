---
id: module-extension-sdk
type: module-design
status: active
title: "@pa/extension-sdk — 对外精选稳定扩展 SDK"
parent: architecture
depends-on: [module-contracts, module-extension-api]
tags: [extensions, sdk]
---

## 职责

`@pa/extension-sdk` 是面向外部扩展作者的精选稳定表面，隐藏 `@pa/extension-api` 中仅限宿主内部使用的保留字段与实验接口。

## 公开面

- `@pa/extension-sdk/server`：对外稳定的服务端扩展声明与类型导出。
- `@pa/extension-sdk/web`：对外稳定的前端工具渲染器与扩展声明导出。
- 目录补充说明：[README.md](README.md)

## 边界

- **允许依赖**：仅 `@pa/contracts` 与 `@pa/extension-api` 对应半边。
- **禁止依赖**：任何 `node:*` 内置模块、`packages/server`、`apps/*`，且 `./server` 与 `./web` 严禁交叉引用（由 `npm run check:boundaries` 强制校验）。

## 不变量

- 破坏性改动必须视为外部契约变更审慎评估，绝不泄漏宿主内部私有实现类型。
