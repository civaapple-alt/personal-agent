---
id: task-disable-market-item
type: task-spec
status: done
title: "Cancel an added market plugin"
parent: module-pi-rpc
depends-on: []
references: []
implements: []
covers: []
tags: [pi-rpc, marketplace]
---

## Intent

已添加的市场插件要能取消。取消删掉 `pa-local/<市场>/<插件>/` 里的副本，并从 `enabled.json` 去掉该条目。来源目录保持不动。用 `pi install` 登记的个人包没有这份副本，仍显示「已添加」。

## Acceptance

1. 市场列表和插件详情里，已添加的条目有「取消」。
2. 取消后按钮回到「添加」，副本目录不存在，来源文件仍在。
3. 再次添加会重新复制。
