---
id: submodule-server-extensions
type: submodule-design
status: active
title: "extensions — 宿主服务端扩展注册表与装配"
parent: module-server
depends-on: [module-extension-api, module-pa-extensions]
tags: [extensions, registry]
---

## 职责

`packages/server/src/extensions` 是 Engine Host 侧装配 `pa-extensions/*/server` 与配套 Pi 扩展/Skills 路径的单一注册表入口，确保核心编排与路由代码无需硬编码具体扩展内部实现。

## 边界与不变量

- 新增或移除宿主扩展只需更新注册表与对应扩展包，不影响核心编排边界。
- 仅导入 `@pa/extension-api/server` 与 `pa-extensions/*/server`，严禁接触任何 `./web` 模块。
- 目录与子模块说明：[README.md](README.md)、[web-access](web-access/README.md)、[workbench-help](workbench-help/README.md)。
