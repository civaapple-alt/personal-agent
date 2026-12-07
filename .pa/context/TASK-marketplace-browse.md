---
id: task-marketplace-browse
type: task-spec
status: done
title: "Replace skill browser entry with a local market browser"
parent: module-web
depends-on: []
references: [module-pi-rpc, submodule-server-server]
implements: []
covers: []
tags: [web, marketplace, skills]
---

## Intent

Customizations 的「技能浏览」改成「浏览市场」。市场页按已复制的本地目录列出条目；本地路径安装放在市场的管理页。

## Acceptance

1. 「浏览市场」不再跳进设置·技能。设置里的技能文件预览仍在。
2. 市场页有搜索、管理、来源芯片和「从磁盘导入」。条目来自已复制的 `pa-local` 市场，以及 `pi list` 的用户包，并标为已添加。
3. 管理页用绝对路径安装。技能组和 Claude 插件复制进 Pi 用户技能；Pi 包仍走 `pi install`。
4. 不提供远端发现、GitHub 导入或团队市场。

## Design

用户给出的市场截图里，安装入口在管理页。PA 没有远端插件市场，所以发现区和第三方目录不造假数据。
