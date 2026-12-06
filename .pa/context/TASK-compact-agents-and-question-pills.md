---
id: task-compact-agents-and-question-pills
type: task-spec
status: done
title: "Collapsed Agents strip and question cards shrink to left pills"
parent: module-web
tags: [web, composer, ui]
---

## Intent

Above the composer, the collapsed Agents strip still spans a full-width bordered row, and a collapsed DialogBroker question card stays a full-width card floating over the transcript, hiding chat content.

## Confirmed decisions

- Collapsed Agents strip is a left-aligned pill (`▸ Agents N`, plus 「运行中 N」 when any run); expanding restores the current panel with its hint text and chips.
- A collapsed question card is a left-aligned 「问题」 pill (pulsing accent dot, full heading in the tooltip); clicking it expands the card.
- The Agents strip moves inside the composer's positioning wrapper, so floating question cards/pills sit above the strip instead of covering it, with an 8px gap (`pb-2`) so stacked pills do not touch.

## Acceptance

- Temp-instance browser check of the collapsed Agents pill and its expansion.
- Question pill check (requires a pending dialog; otherwise covered by build/lint and noted as unverified live).

## Verification

- Temp instance (copied DB), lab repo chat: collapsed Agents shows as a left pill and expands to the 7-chip panel.
- A fake pending `select` dialog injected via a browser `fetch` wrapper: the expanded card floats above the Agents pill; 「收起」 leaves a left 「问题」 pill and the transcript is visible again. No real model dialog was exercised.
