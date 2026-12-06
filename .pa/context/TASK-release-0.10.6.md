---
id: task-release-0-10-6
type: task-spec
status: done
title: "Release Personal Agent 0.10.6"
parent: module-web
tags: [release]
---

## Intent

将 Unreleased 的仓库对话子代理回流、对话内容完整保留、对话区与侧栏减负、唤醒抑制修正、复盘与工作流技能对齐收敛为 `0.10.6` 正式发版，并推送远端、创建 GitHub Release。

## Acceptance

1. `package.json` / lock 版本 `0.10.6`；`docs/releases/v0.10.6.md`；CHANGELOG 迁入 `[0.10.6]`。
2. README / docs/README 指向 0.10.6。
3. `check`、`build`、`test`、`check:docs` 通过；release 提交 + `v0.10.6` tag；`package:release` 产出包；推送 main 与 tag；GitHub Release 上传四个产物。
