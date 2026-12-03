---
id: task-release-0-10-5
type: task-spec
status: done
title: "Release Personal Agent 0.10.5"
parent: module-web
depends-on: []
references: []
implements: []
covers: []
tags: [release]
---

## Intent

将 Unreleased 工作台抛光、scratch 选仓、Customizations/slash、工作流 Light polish 与节奏匹配收敛为 `0.10.5` 正式发版。

## Acceptance

1. `package.json` / lock 版本 `0.10.5`；`docs/releases/v0.10.5.md`；CHANGELOG 迁入 `[0.10.5]`。
2. README / docs/README 指向 0.10.5。
3. `check:docs` 通过；release 提交 + `v0.10.5` tag；`package:release` 产出包。
