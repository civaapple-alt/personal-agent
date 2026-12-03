---
name: pa-asking-clarifications
description: "Use when a workflow needs structured user clarification or decision confirmation via ask_user_question (or plain chat fallback when unavailable). Shared norm — not a standalone workflow."
---

# Asking Clarifications (Concept)

Shared norm for interviewing users and resolving ambiguity in Personal Agent. Callers decide *when* to ask and where assumptions are recorded; this concept governs *how* to ask.

## Multi-round frontier

- Look up facts from specs and code before asking — never ask questions you can answer by reading the repo.
- Ask focused rounds covering the current decision frontier rather than dumping 15 premature questions at once; follow up only when answers open new unresolved decisions.
- Never re-ask anything the user's request already explicitly answered.

## Question quality & tool usage

- Prefer the current agent’s native question tool when available (Pi: `ask_user_question`): state the specific decision needed, why it matters, and 2–4 distinct, concrete options (lead with your recommended option when appropriate).
- For inference confirmation (e.g. confirming product understanding or inferred architectural intent), present the concise summary and offer a single affirmative confirmation option — users can use free-text reply to correct or disagree.
- Never fabricate a fake escape option like "Off base — ask differently" that hides the user's free-text correction.

## Graceful degradation (never block)

- If `ask_user_question` is unavailable in the active tool set or runs in a headless session, ask the exact same concise question(s) in plain chat text and end the turn to wait.
- If the user skips a question, record the best reasonable assumption inline as unconfirmed in the `task-spec` or reply and continue.
