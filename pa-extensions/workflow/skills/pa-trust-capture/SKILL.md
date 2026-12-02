---
name: pa-trust-capture
description: "Use when a proven multi-step workflow, user correction, or deterministic helper script is worth capturing via propose_skill (Step 2 of PA's Four-Step Trust progression)."
---

# PA Trust Capture (`propose_skill`)

Distill proven, repeatable workflows or deterministic helper scripts into standard `SKILL.md` + `scripts/*` proposals under PA's four-step trust progression (**probe → capture → confirm → autonomous**).

## Workflow

1. **Check worthiness.** Propose only workflows, user-corrected rules, or helper scripts that just succeeded with concrete evidence. Never propose unverified guesses or one-off status notes.
2. **Select the narrowest `storageScope`.**
   - Infer from task context first (repo-specific commands/paths → `workspace` directly without interrupting).
   - If scope is genuinely ambiguous across `workspace` / `org` / `global` / `personal`, clarify via **pa-asking-clarifications**.
   - Match abstraction to scope: `workspace` (repo-specific), `org` (shared stack standards across repos), `global` (repo-agnostic methodology), `personal` (individual preferences).
3. **Author concise `SKILL.md` + optional `scripts/*`.**
   - Trigger-only `description` ("Use when ..."), concise body (`<150` lines), one home per fact, no no-op guardrails.
   - Attach `scripts/<safe-filename>` only when deterministic code beats prose; include a shebang and set `executable: true`.
4. **Stage via `propose_skill`.** `propose_skill` never writes directly to disk; it surfaces a confirmation card for human review and approval before entering graduated `confirm` / `autonomous` trust.

## Ending

This workflow ends once `propose_skill` stages the confirmation card and summarizes the proposed skill name, scope, and scripts.
