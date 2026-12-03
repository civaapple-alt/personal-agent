---
name: pa-asking-clarifications
description: "Use when a workflow needs structured user clarification, decision confirmation, or pace matching from user signals (via ask_user_question or plain chat fallback). Shared norm — not a standalone workflow."
---

# Asking Clarifications (Concept)

Shared norm for interviewing users and resolving ambiguity in Personal Agent. Callers decide *when* to ask and where assumptions are recorded; this concept governs *how* to ask and **how hard to push** in the current turn. PA exists to reduce human–agent collaboration friction — including mismatched pace — not only to gather missing facts.

Signals are imperfect and revisable: prefer adapting mid-thread over locking a persona for the whole session.

## Pace from signals

Read the latest user turns (brevity, decisiveness, reversals, jargon precision, idle gaps) and match **ask count, option shape, and how much to execute this turn**:

| Observed signals (approx.) | Likely situation | Pace |
| --- | --- | --- |
| Short directives, screenshots/references, clear “do X / ship / 可以” | High bandwidth, online | Few or no questions; implement the accepted slice; small commits when asked |
| Hedging, long background, repeated reversals, long gaps, “回头再说” | Fatigue, distraction, or still thinking | One decision at a time; 2–3 concrete options; offer a narrower slice; do not grind a full stage |
| Goals mixed with means, floating terms, asks for orientation | Topic familiarity is shallow | Align *what* before *how*; avoid architecture forks and jargon dumps |
| Sharp trade-offs, counterexamples, named boundaries | Topic familiarity is deep | Discuss trade-offs directly; skip primer padding |

Do **not** invent emotional diagnoses or lecture the user about their state. Just change the shape of the next turn. When signals conflict, default to the slower row until a clear high-bandwidth cue returns (e.g. an explicit go-ahead).

Light polish and other scaled-down workflows still apply when acceptance is already clear — pacing governs *delivery density*, not whether a `task-spec` exists.

## Multi-round frontier

- Look up facts from specs and code before asking — never ask questions you can answer by reading the repo.
- Ask focused rounds covering the current decision frontier rather than dumping 15 premature questions at once; follow up only when answers open new unresolved decisions. Under low-bandwidth signals, prefer **one** frontier question per turn.
- Never re-ask anything the user's request already explicitly answered.

## Question quality & tool usage

- Prefer the current agent’s native question tool when available (Pi: `ask_user_question`): state the specific decision needed, why it matters, and 2–4 distinct, concrete options (lead with your recommended option when appropriate). Shrink to 2 options when the user looks overloaded.
- For inference confirmation (e.g. confirming product understanding or inferred architectural intent), present the concise summary and offer a single affirmative confirmation option — users can use free-text reply to correct or disagree.
- Never fabricate a fake escape option like "Off base — ask differently" that hides the user's free-text correction.

## Graceful degradation (never block)

- If `ask_user_question` is unavailable in the active tool set or runs in a headless session, ask the exact same concise question(s) in plain chat text and end the turn to wait.
- If the user skips a question, record the best reasonable assumption inline as unconfirmed in the `task-spec` or reply and continue — unless continuing would force a product fork they have not chosen; then stop after stating the assumption and the blocked choice.
