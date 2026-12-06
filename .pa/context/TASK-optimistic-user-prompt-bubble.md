---
id: task-optimistic-user-prompt-bubble
type: task-spec
status: done
title: "Show the user's prompt bubble as soon as it is sent"
parent: module-web
tags: [web, chat, ux, bug]
---

## Intent

Sending a message should show the user's bubble immediately; the agent reply block may appear later. Today the bubble is derived from the TaskRun (`title` + `triggerSource`), which is created asynchronously after the send request, so it only shows once the run reaches the browser (previously only after settle). Steered messages to a running subagent never create a run and never show.

## Confirmed decisions

- **Scope = web only** (user choice): no new storage or API.
- **Steered messages included** (user choice): shown in the session until reload; persisting them across reload would need a server API exposing `task.steered`, out of scope.
- The `unified_chat_started` `title` / `triggerSource` payload added earlier stays: it lets the run card take over the bubble as soon as the run starts.

## Design

- On send, push a local pending prompt `{ chatId, text (full), sentAt, baselineRunIds }` before the request; remove it on request error (composer keeps its text as today).
- A normal pending prompt is hidden once a run not in `baselineRunIds` shows its own user bubble in that tab. After hand-off the bubble shows the run `title` (first 80 chars) — accepted trade-off.
- `delivery: "steered"` marks the pending prompt as kept; it is placed among runs by `sentAt`.
- Pure helpers live in `components/unified/pending-prompts.ts`; the bubble markup is shared with `UnifiedTaskRunCard`.

## Acceptance

- Sending in Main / subagent / personal chat shows the bubble before any run event; exactly one bubble after the run arrives.
- A failed send removes the bubble.
- A steered message shows below the running run card.
- `npm run check`, `npm test`, `npm run build:web` pass; unit tests cover hand-off, tab/chat filtering and steered ordering.
