---
id: task-agent-tabs-open-on-demand
type: task-spec
status: done
title: "Agent tabs open on demand + Agents strip in repo chats"
parent: module-web
tags: [web, unified, subagent, tabs]
---

## Intent

The agent tab bar lists every subagent the chat/Project ever had, so old finished subagents clutter it. Repo chats also lack the Agents strip above the composer, so there is no way to reach a subagent that is not already a tab.

## Confirmed decisions

- Applies to both repo chats and Project mode.
- Main is always a tab. A subagent tab opens automatically only when a run for it starts after the view loaded (Main invoked or created it during this session); subagents with only runs present at load stay closed.
- Subagent tabs have a close (×) button; closing the active tab returns to Main. A closed tab reopens automatically only for a new run.
- The Agents strip above the composer shows in repo chats too (when the chat has subagents), listing them with profile and running state; clicking one opens and selects its tab. Sidebar requests and `@agent` links in the transcript also open the tab.
- Many subagents: compact chips (`@name` + status dot, pulsing when running), running first, task title in the tooltip, header shows the running count, list capped at ~2 rows with scroll.
- Open tabs are view state only (reset on chat switch / reload).

## Acceptance

- Opening a chat with finished subagents shows only Main; a newly dispatched subagent's tab appears without stealing focus.
- Strip and × behave as above in both modes.
- Pure helpers unit-tested; `npm run check`, `npm test`, `npm run build`; browser check on a temp instance.

## Verification

- `test/agent-tabs.test.ts`; `npm run check`, `npm test`, `npm run build`, `check:docs`.
- Temp instance (DB copy): the repo chat opens with only Main; the Agents strip (7) opens `@scout-frontend` as a closable tab; × returns to Main; the lab Project shows only Main with its member in the strip.
- Compact strip on a temp instance with one run marked running in the DB copy: one row of 7 chips, `@scout-inspector` first with a pulsing dot, header「运行中 1」.
- Not verified live: auto-open on a new subagent run (needs a real model run; covered by the unit test of the seen-run baseline).
