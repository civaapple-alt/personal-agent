---
id: task-release-0-10-7
type: task-spec
status: done
title: "Release Personal Agent 0.10.7"
parent: module-web
tags: [release]
---

## Intent

将 Unreleased 的本地市场、插件按次派发、随包窄职责画像、英文画像说明、子代理标签与成果展示收敛为 `0.10.7` 正式发版，并推送远端、创建 GitHub Release。

## Acceptance

1. `package.json` / lock 版本 `0.10.7`；`docs/releases/v0.10.7.md`；CHANGELOG 迁入 `[0.10.7]`。
2. README / docs/README 指向 0.10.7。
3. `check`、`build`、`test`、`check:docs`、`check:startup` 通过；release 提交 + `v0.10.7` tag；`package:release` 产出包；推送 main 与 tag；GitHub Release 上传四个产物。
