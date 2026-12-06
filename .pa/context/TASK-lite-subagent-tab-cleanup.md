---
id: task-lite-subagent-tab-cleanup
type: task-spec
status: done
title: "Repo-chat subagent tabs: no Main prompt bubbles, no next-step suggestions"
parent: module-web
tags: [web, server, unified, subagent, next-steps]
---

## Intent

In a repo chat, a lightweight subagent tab (e.g. `@scout-frontend`) showed prompts the user sent to Main — both before the subagent run and after it — and showed `suggest_next_steps` chips that the read-only tab cannot act on.

## Cause

- Optimistic prompt bubbles are filtered by chat id only; repo-chat subagent tabs share Main's chat id. Takeover is checked against the active tab's runs, so a new Main run never takes over the bubble inside a subagent tab.
- Every role is equipped with `suggest_next_steps`, including lightweight specialists whose output goes to Main.

## Confirmed decisions

- Prompt bubbles belong to the tab they were sent from; takeover checks all runs of the chat.
- Drop `suggest_next_steps` only for lightweight repo-chat specialists (`role: "subagent"` with no Project); Project subagents keep it.

## Acceptance

- A bubble sent on Main never appears in a subagent tab, and disappears once Main's run starts.
- Lightweight specialists are spawned without `suggest_next_steps` in `--tools`/extensions; Main and Project subagents unchanged; runtime-info scope text matches.
- Tests: `test/pending-prompts.test.ts`, executor spawn test; `npm run check`, `npm test`, `npm run build`.
