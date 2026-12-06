---
id: task-specs-pane-tree
type: task-spec
status: done
title: "Right-pane Specs: compact collapsible tree with type icons"
parent: module-web
tags: [web, specs, ui]
---

## Intent

The Specs pane renders every node as a bordered two-line card (title, CAPS type badge, path, status) with only three indent steps and no collapsing, so a real graph (lab: goal, architecture, 4 modules, 25 submodules) has no visible hierarchy. Reference: a one-line tree with chevrons and a type icon per level.

## Confirmed decisions

- One line per node: chevron (when it has children), type icon (goal / architecture / module / submodule / task), title truncated; fixed 12px indent per depth; no borders or path in the row.
- Status shown only when not `active`; path, status and tags go to the tooltip.
- Default expansion: goal and architecture expanded (modules visible), modules collapsed.
- `task-spec` nodes are collected under their parent as a「任务 N」child, collapsed by default; orphan tasks go to a root-level group.
- Search keeps matches plus their ancestors and expands everything.
- Detail header uses the icon and a Chinese type label instead of the CAPS badge.

- Expansion state is owned by `UnifiedSpecsPane` (scoped to project/workspace), so opening a spec and returning keeps it.

## Acceptance

- Pure helpers (tree build with task groups, search visibility, default expansion) unit-tested.
- Browser check on a temp instance with the lab workspace (31 specs).
- `npm run check`, `npm test`, `npm run build`, `check:docs`.

## Verification

- `test/spec-tree.test.ts`: nesting, task grouping, parent-cycle guard, default expansion, search ancestors.
- Temp instance (copied DB) on the lab repo chat: 31 specs + 5 parentless tasks render as goal → architecture → 4 modules (collapsed), backend expands to 11 submodules, root「任务 5」; search `rbac` shows only the ancestor path; detail header shows icon + 「子模块」.
- Expanded backend + 「任务 5」, opened identity-access, returned: both still expanded.
