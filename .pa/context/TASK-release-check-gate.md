---
id: task-release-check-gate
type: task-spec
status: done
title: Run repository check inside the release packager
parent: module-server
tags: [release]
---

# 发版脚本先跑 check

## Bug

`package:release` 只构建并检查启动。Biome 格式错误在 CI 的 `npm run check` 失败，本机打包门禁发现不了。

## Acceptance

- 打包在快照里、构建之前运行 `npm run check`。失败时打印该命令的输出。
- `stage5-step1-db-and-routes.test.ts` 的画像名单断言通过 Biome。
