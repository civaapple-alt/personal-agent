---
id: task-simplify-extensions-settings
type: task-spec
status: done
title: "Simplify Settings → Extensions page density"
parent: module-web
depends-on: []
tags: [web, settings, extensions, ux]
---

## Goal

Reduce parallel information on Settings → 扩展插件 so each row answers “what is this / is it on?” at a glance; details stay secondary.

## Product

Problem: header summary, filter tabs with counts, dual badges, absolute paths, description+scope, and tool pill rows compete in one viewport.

Confirmed intent (from request): simplify; cut parallel channels, not remove the page or change runtime detection.

Proposed default (pending approval):
- **One filter control** with counts on tabs only; drop the title-adjacent `可用 · 按条件 · 外部` strip.
- **Compact rows**: name + single status badge on the primary line; source as muted text (not a second badge); hide `entryPath` behind row expand / `title` tooltip.
- **Secondary line**: one truncated description (fold `scopeSummary` into expand).
- **Tools**: always visible on the collapsed row as a muted mono list (`tool · tool`); not accent Badge pills.
- Keep special inline panels (`pi-web-access`, MCP declared roles) inside expanded detail.
- Keep one short footer note; drop the near-duplicate intro under the header if PageShell subtitle already covers it.

## Design

Touch only [`apps/web/src/views/SettingsView.tsx`](apps/web/src/views/SettingsView.tsx) extensions section (+ light SPEC/CHANGELOG). No API/contract changes.

Row model: collapsed by default; click/disclosure expands path, full description, tools, errors, embedded settings.

## Verification

- Filters still work (all / active|conditional / external).
- Conditional/builtin items remain identifiable; paths available without cluttering the default list.
- Amend `apps/web/SPEC.md` + CHANGELOG; mark task-spec done.
