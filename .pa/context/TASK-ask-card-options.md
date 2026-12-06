---
id: task-ask-card-options
type: task-spec
status: done
title: "Ask card: options + inline「其他」+ per-question「跳过」"
parent: module-web
tags: [web, server, dialog, ask-user-question, ux]
---

## Intent

The `ask_user_question` card showed the model's options plus four fixed buttons — `Other…` (opens a second input card), `Discuss this…`, `Chat about this`, `取消` (declines the whole questionnaire). The user expects Cursor-style: options + one free-form「其他」(e.g.「都看不懂，请重新问」「1 和 2 都可以」) and a「跳过」that skips only the current question.

## Confirmed decisions

- **Discuss / Chat**: hide in the web card only; the extension keeps offering them (no upstream divergence for these).
- **「其他」inline**: an input in the card, one-step submit. Host adaptation: the web answers the select with `Other…` plus `followUpInput`; `DialogBroker` answers the extension's very next `input` dialog for that chat with the text without showing it. Registered in `pi-compatibility.md`.
- **「跳过」= current question only**: small extension change — single-select gets a reserved `Skip` choice that records no answer and moves on (the result already reports unanswered questions). The card drops「取消」for ask selects; skipping every question still declines the batch.

## Acceptance

- Ask select card: option buttons, inline「其他」input + 提交, 跳过; no Discuss / Chat /取消. Other dialogs unchanged.
- `Skip` → next question; final result lists the skipped question as declined.
- Inline 其他 → custom answer with the typed text; the follow-up input never shows; queued text is dropped on cancel/stop or if the next dialog is not an `input`.
- Tests for the extension skip, broker follow-up, and card helpers; `npm run check`, `npm test`, `npm run build`.

## Verification

- `test/ask-card-options.test.ts` (Skip → next question + declined note; layout detection; broker follow-up answers only the next `input`); `npm run check`, `npm test` (215 tests, 214 pass, 1 skip), `npm run build`.
- Not verified: the card in a browser and a real Pi turn (a pending ask dialog needs a live model run).
