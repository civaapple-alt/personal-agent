---
id: task-sidebar-density
type: task-spec
status: done
title: "Tighten left sidebar density, casing, and icon actions"
parent: module-web
depends-on: []
references: []
implements: []
covers: []
tags: [web, sidebar, ui]
---

## Intent

整块左栏更干净：收紧间距/字号、英文 Title Case、创建动作只留 `+`、归档改小图标。

## Acceptance

1. Section 标题：`Projects` / `Repositories`（非全大写）。
2. 创建 Project：仅 `+`（aria/title 保留完整说明）。
3. New Chat：去掉右侧「新建对话」重复文案。
4. 归档：Project 与个人对话改为图标按钮。
5. 临时问答侧栏名不再叠「· 临时」。
6. SPEC 同步；e2e 选择器适配。

## Design

- 样式：section `gap`/`py` 略收；Repos 与 Projects 标题样式对齐（去掉 `uppercase tracking-wide`）。
- 归档图标：内联 SVG archive box，`aria-label`/`title` 保留「归档」。
