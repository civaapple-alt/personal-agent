---
id: task-inspect-chat-aggregation-wake
type: task-spec
status: done
title: "inspect-chat labels host-woken aggregation rounds"
parent: module-pa-extensions
tags: [skills, retrospective]
---

## Intent

The Lab chat retrospective (2026-12-06) read host-woken「汇总子代理结果」Main rounds as user messages: they are recorded with trigger `user_main`, and `inspect-chat.mjs` printed that raw value.

## Confirmed decisions

- Runs with trigger `user_main` and title `汇总子代理结果` get `aggregationWake: true` and render as `user_main (aggregation wake-up)`; the raw `triggerSource` is kept.
- No commit/staging rule is added to the workflow skills; staging scope is left to the agent (user decision).

## Acceptance

- `test/inspect-chat.test.ts` covers the label; `npm run check`, `npm run check:docs`.
