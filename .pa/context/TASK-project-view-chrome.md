---
id: task-project-view-chrome
type: task-spec
status: done
title: "Project view chrome: right pane toggle, starter tab, chat bubbles"
parent: module-web
depends-on: []
tags: [web, ux, unified, spaces, layout, chat]
---

## Goal

Simplify UnifiedProjectView chrome (right-pane expand/collapse, `+` starter tab) and present the middle stream as classic left/right chat messages while keeping Main/@ agent tabs.

## Product

Confirmed:
- Header: **expand/collapse right pane** (no “Spaces 资料空间”); Spaces only inside right pane.
- Right pane `+`: **blank starter tab** with in-pane shortcuts (资料空间 / Specs / 任务动态); no clipped dropdown.
- Middle: **user right bubble / assistant left**; Space/summary chips nest on assistant side; keep top `Main | @…` tabs.

## Design

Landed:
- `workbenchStore.rightPaneOpen` + header toggle in `UnifiedProjectView`
- Starter tabs in `UnifiedProjectRightPane`
- Chat-turn restyle in `UnifiedTaskRunCard` + `shouldShowUserPromptBubble`
- `apps/web/SPEC.md`, CHANGELOG, `test/unified-task-run-card.test.ts`, web-stores coverage
