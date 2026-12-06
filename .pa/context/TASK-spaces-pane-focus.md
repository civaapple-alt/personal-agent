---
id: task-spaces-pane-focus
type: task-spec
status: done
title: "Right-pane Spaces list: chat outputs first, grouped by owner, compact rows"
parent: module-web
tags: [web, space, ui]
---

## Intent

With many subagents and collaboration docs, the right-pane Spaces list has no focus: one filter pill per owner wraps into several rows, docs are flat two-line cards in no time order with no timestamps, the docs this chat produced are indistinguishable from other chats' docs in the shared workspace Space, and every card carries a「加入对话」column.

## Confirmed decisions

- Top section「本对话成果」(Project:「本项目成果」): docs whose ids appear in the current runs' `artifacts[].docId`, newest first; front-end only (doc `matterId` is null in practice). These docs are not repeated in the groups below.
- Remaining docs grouped by owner dir (Main first, then by latest update), each group collapsible with `@name · N 篇 · relative time`; docs inside sorted by update time. Many groups: the 3 most recent stay expanded; a search query expands all.
- Owner pills removed; a search box (title / owner dir) plus a 全部 / 文档 / 成果 segmented switch.
- One-line rows: title + relative time; only artifacts get a small tag; 「加入对话」becomes a `+` icon shown on hover/focus.

## Acceptance

- Pure helpers (artifact doc ids, filter, grouping, owner label) unit-tested.
- Browser check on a temp instance with the lab chat (8 docs, 7 owners).
- `npm run check`, `npm test`, `npm run build`, `check:docs`.

## Verification

- `test/space-doc-groups.test.ts`; `npm run check`, `npm test`, `npm run build`, `check:docs`.
- Temp instance (DB + spaces copy), lab repo chat: 「本对话成果 · 7」pinned with relative times, Main group below, search「inspector」narrows to 2.
- Pinned rows show no owner label (tooltip has the path); multi-group collapsing is covered by unit tests only, since every subagent doc in this chat is pinned.
