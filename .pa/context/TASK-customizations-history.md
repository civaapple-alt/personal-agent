---
id: task-customizations-history
type: task-spec
status: done
title: "Let the browser back button leave Customizations subpages"
parent: module-web
depends-on: []
references: []
implements: []
covers: []
tags: [web, navigation]
---

## Intent

Customizations 的市场、管理和插件详情要写进地址，浏览器后退能回到上一层。

## Acceptance

1. `#/customizations/market`、`#/customizations/manage`、`#/customizations/market/<市场>/<插件>`、`#/customizations/package/<路径>` 能打开对应页面。
2. 从详情或管理按浏览器后退，回到进入之前的市场或已安装清单。
