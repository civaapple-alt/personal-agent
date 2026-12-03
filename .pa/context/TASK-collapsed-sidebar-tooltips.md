---
id: task-collapsed-sidebar-tooltips
type: task-spec
status: done
title: "Show hover labels on collapsed sidebar rail icons"
parent: module-web
depends-on: []
tags: [web, sidebar, ux, a11y]
---

## Goal

When the left sidebar is collapsed to the icon rail, hovering an icon should immediately show the action name (e.g.「新建对话」), not rely only on the delayed native `title` tooltip.

## Product

- Collapsed desktop rail: hover/focus → label to the right of the icon.
- Keep `aria-label` + `title` for a11y / fallback.
- Expanded sidebar unchanged.

## Design

Landed: `CollapsedRailIcon` in `Sidebar.tsx`; collapsed desktop `aside` uses `overflow-visible` + elevated `z-index` so labels paint over the stage.
