---
id: task-market-plugin-detail
type: task-spec
status: done
title: "Enable local plugins one by one and show their contents"
parent: module-web
depends-on: []
references: [module-pi-rpc, submodule-server-server]
implements: []
covers: []
tags: [web, marketplace]
---

## Intent

本地市场里的插件不会因为登记目录就全部启用。每一项可以手动添加，也可以点开查看里面的技能、子智能体、MCP、规则和命令。

## Acceptance

1. 登记本地目录只建立市场，不批量复制。
2. 有本地文件且尚未启用的插件显示「添加」；没有本地文件的不能启用。
3. 点名称进入详情，按技能、子智能体、MCP、规则、命令分组；一组超过 5 条时提供「查看另外 N 个」。
