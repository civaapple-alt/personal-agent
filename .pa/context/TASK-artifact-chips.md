---
id: task-artifact-chips
type: task-spec
status: done
title: Show artifact owner and separate workspace files
parent: module-web
depends-on: []
references: []
implements: []
covers: []
tags: [web, space]
---

# 成果胶囊

## Intent

“Space copy” 是模型写进自报名称的前缀，不是资料空间的副本类型。能对上文档时，胶囊左侧用所属代理，右侧用文档标题，并带更新时间。仓库文件不跟文档混在同一种胶囊里。

## Acceptance

- 已对上的 Space 文档不再显示 “Space copy”。
- 胶囊左侧是 `Main` 或 `@实例`，右侧是文档标题。
- `workspace_file` 单独标成仓库文件，显示文件名。
