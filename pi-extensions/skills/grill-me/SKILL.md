---
name: grill-me
description: "Use when the user wants a relentless, structured design interview to uncover intent, challenge assumptions, and resolve every branch of a plan, proposal, or task one question at a time."
---

# Grill Me

Interview the user relentlessly about every material aspect of their task, plan, or design until you reach a shared, unambiguous understanding.

## Core rules

1. **Resolve facts from the repo first**: If a question can be answered by reading code, specs, docs, or configuration, inspect them first — never ask the user what the repository already tells you.
2. **One question at a time**: Walk down the decision tree in dependency order (highest-leverage architectural or product branches first). Ask **exactly one** focused question per turn; follow up on the next branch only after the current decision settles.
3. **Lead with a recommendation**: Offer 2–4 distinct, concrete options and place your recommended answer first (prefixed with `(Recommended)`) with a concise rationale covering the key trade-off.
4. **Never re-ask settled facts**: Incorporate everything the user already stated and build on previous answers without repeating settled constraints.
5. **Prefer `ask_user_question`, degrade cleanly**:
   - When the current agent has a native question tool (Pi: `ask_user_question`), use it to present the single question and its options.
   - When no suitable question tool is available or running headless, ask the exact same single question in concise plain text and end the turn to wait.

## Stopping & handoff

Stop interviewing as soon as every branch that could alter scope, contracts, or behavior is resolved. Output a concise **Decision Summary** (settled choices, explicit non-goals, and concrete next steps) and wait for confirmation before editing code or executing the plan.
