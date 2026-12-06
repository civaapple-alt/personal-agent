---
name: pa-brainstorming
description: "Use before implementing any feature, behavior change, or bug fix in a code workspace — however small. Not for plain questions, read-only checks, or edits that change no behavior."
---

# Brainstorming

Every feature, behavior change, or bug fix in a code workspace goes through this workflow. Depth scales with the change and never drops to zero: a small specified change gets one brief check and a few lines of `task-spec`. **Light polish** (below) is the smallest valid scale — not a bypass.

## Doc map

- `fixing-a-bug.md` — bug classification branch (step 4).
- `amending-specs.md` — autonomous top-down spec update and task-spec retirement (step 10; ends this workflow).

## Workflow

1. **Orient.** Use **spec-graph** (native `spec_*`, or its CLI/file fallback) to locate specs governing the target area; read code second to confirm details. Do not read unrelated specs.
2. **Scope check.** If the request mixes independent product decisions or subsystems, split them instead of blending unrelated work into one `task-spec`. A `task-spec` covers one change; if one initiative needs staged delivery across several modules and the workspace defines its own durable planning convention (proposals, RFCs, roadmaps), plan it there and run each slice through this workflow.
3. **Open a task-spec.** Create a `task-spec` using **spec-graph** at `.pa/context/TASK-<slug>.md` (`status: draft`, `parent`: nearest owning module). Update it as decisions settle. When the change implements part of an already-approved plan in the workspace, link that plan, copy its acceptance criteria, treat its recorded decisions as the accepted design, and skip to **Build** unless the slice opens a decision the plan left unresolved.
4. **Bug?** If the request reports broken or unexpected behavior, read and follow `fixing-a-bug.md` now; it returns here at step 6 (actually a feature) or step 9 (ready to build).
5. **Light polish?** If **all** of the following hold, record **Intent** + **Acceptance** in the `task-spec` (a few lines), skip Product / Technical / Review phases, and go to **Build**:
   - Scope is UI chrome, copy, density/spacing, layout polish, or an equivalent non-architectural surface tweak (no new domain object, API, ACL, or runtime contract).
   - The user already gave clear acceptance: numbered criteria, an approved short plan, and/or a concrete visual reference (screenshot / “match X”).
   - No open product fork remains (no competing behaviors to choose).
   If any criterion fails, continue with the full path.
6. **Product phase.** Clarify *what* and *why* before *how*: user value, visible behavior (empty/error/edge states), and acceptance criteria. Use **pa-asking-clarifications** (including pace matching) until no product decision is left assumed; look up facts instead of asking. Confirm product understanding before technical choices (skip asking only what the request already explicitly answered).
7. **Technical phase.** Settle open technical choices: boundaries, compatibility, verification plan, and rejected alternatives with trade-offs (never silently pick between server/web or contract/display). Record **Design** in the `task-spec`.
8. **Review once.** Present one cohesive design scaled to the change. Ask for approval only when the request has not already approved it; revise if adjusted.
9. **Build.** Implement against the accepted design (for multi-specialist execution or independent verification, invoke **pa-team-collaboration**; Main still owns final spec amendment). Self-review the diff and run relevant checks before amending specs.
10. **Amend specs.** Read and follow `amending-specs.md`.

## Red flags — stop

- Editing source code before the design is accepted (for light polish, “accepted” means the user’s written acceptance / reference already in the `task-spec`).
- Rationalizing "it's small" or "the prompt already specifies it" to skip the `task-spec` or amending specs.
- Re-running product or technical phases for decisions an approved workspace plan already records.
- Calling light polish when a product fork, new API/ACL/runtime contract, or multi-surface redesign is still open.
- Proposing technical options before product intent is confirmed (full path).
- Handing off without running `amending-specs.md`.

## Ending

`amending-specs.md` ends this workflow.
