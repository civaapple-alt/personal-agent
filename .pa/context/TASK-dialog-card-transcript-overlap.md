---
id: task-dialog-card-transcript-overlap
type: task-spec
status: done
title: "Pending dialog card hides the latest transcript turn"
parent: module-web
tags: [web, chat, dialog, ui, bug]
---

## Intent

Light polish. When Main calls `ask_user_question`, the DialogBroker card above the composer must not hide the user's latest prompt or the running reply.

## Bug

- **Observed**: In a repo chat, the second prompt「帮你把现有代码库导入 spec graph」is stored and rendered, but the ~550px clarification card squeezes the transcript into a ~150px strip that stays scrolled to the top, so only the first turn is visible. The card renders Markdown previews as raw line-by-line text, and long option buttons overflow the card width.
- **Classification**: `right` (tool call and storage are correct; web layout gap).

## Acceptance

- Pending dialog cards dock directly above the composer at the composer's width and float over the transcript without changing its layout; the stack takes at most about 45% of the viewport height and scrolls internally.
- Each card can be temporarily collapsed to a one-line title bar (and expanded again) so the reply underneath stays readable; new cards start expanded.
- While the user is at the bottom of the transcript, new runs and streaming deltas keep it pinned to the latest content; scrolling up stops the auto-follow.
- Opening a chat lands at the latest turn.
- Dialog title previews and messages render as Markdown; select options wrap inside the card.
