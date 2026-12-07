---
id: task-assignment-clamp
type: task-spec
status: done
title: Collapse subagent role and task to three lines
parent: module-web
depends-on: [task-agent-tab-status]
references: []
implements: []
covers: []
tags: [web, subagent]
---

# 派工说明默认三行

## Intent

子代理标签上的角色简介和任务全文默认只显示三行。不超过三行时没有按钮；超出时显示「展开」，展开后再「收起」。

## Acceptance

- 长任务打开子代理标签时先看到三行和「展开」。
- 点「展开」看到全文，点「收起」回到三行。
- 一行角色简介不出现展开按钮。
