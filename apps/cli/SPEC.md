---
id: module-cli
type: module-design
status: active
title: "@pa/cli — 薄启动器与预构建产物入口"
parent: architecture
depends-on: [module-server]
tags: [cli, launcher]
---

## 职责

`apps/cli` 是 Personal Agent 的薄启动器，负责解析基础启动环境、调用 `@pa/server/boot` 启动 HTTP/SSE 引擎宿主并输出监听地址。它同时作为 `npm run build:cli` 打包单文件自包含预构建产物 `apps/cli/dist/main.js` 的入口。

## 公开面

- 源码入口：`apps/cli/src/main.ts`（`npm run start:web` 使用）
- 预构建入口：`apps/cli/dist/main.js`（发布包与 `npm run check:startup` 使用）
- 目录补充说明：[README.md](README.md)

## 边界

- **允许依赖**：`@pa/server`（通过 `@pa/server/boot` 启动）。
- **禁止承担**：任何业务逻辑、数据库迁移、路由定义或编排决策——所有引擎能力归 `packages/server`。

## 不变量

- 源码入口与预构建入口必须保持启动行为一致，由 `npm run check:startup` 使用临时数据库做离线回归校验。
