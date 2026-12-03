---
name: pa-brainstorming
description: "Use before implementing any feature, behavior change, or bug fix in a code workspace — however small. Not for plain questions, read-only checks, or edits that change no behavior."
---

# Brainstorming

Every feature, behavior change, or bug fix in a code workspace goes through this workflow. Depth scales with the change and never drops to zero: a small specified change gets one brief check and a few lines of `task-spec`.

## Doc map

- `fixing-a-bug.md` — bug classification branch (step 4).
- `amending-specs.md` — autonomous top-down spec update and task-spec retirement (step 9; ends this workflow).

## Workflow

1. **Orient.** Use **spec-graph** (native `spec_*`, or its CLI/file fallback) to locate specs governing the target area; read code second to confirm details. Do not read unrelated specs.
2. **Scope check.** If the request mixes independent product decisions or subsystems, split them instead of blending unrelated work into one `task-spec`.
3. **Open a task-spec.** Create a `task-spec` using **spec-graph** at `.pa/context/TASK-<slug>.md` (`status: draft`, `parent`: nearest owning module). Update it as decisions settle.
4. **Bug?** If the request reports broken or unexpected behavior, read and follow `fixing-a-bug.md` now; it returns here at step 5 (actually a feature) or step 8 (ready to build).
5. **Product phase.** Clarify *what* and *why* before *how*: user value, visible behavior (empty/error/edge states), and acceptance criteria. Use **pa-asking-clarifications** until no product decision is left assumed; look up facts instead of asking. Confirm product understanding before technical choices (skip asking only what the request already explicitly answered).
6. **Technical phase.** Settle open technical choices: boundaries, compatibility, verification plan, and rejected alternatives with trade-offs (never silently pick between server/web or contract/display). Record **Design** in the `task-spec`.
7. **Review once.** Present one cohesive design scaled to the change. Ask for approval only when the request has not already approved it; revise if adjusted.
8. **Build.** Implement against the accepted design (for multi-specialist execution or independent verification, invoke **pa-team-collaboration**; Main still owns final spec amendment). Self-review the diff and run relevant checks before step 9.
9. **Amend specs.** Read and follow `amending-specs.md`.

## Red flags — stop

- Editing source code before the design is accepted.
- Rationalizing "it's small" or "the prompt already specifies it" to skip the `task-spec` or step 9.
- Proposing technical options before product intent is confirmed.
- Handing off without running `amending-specs.md`.

## Ending

`amending-specs.md` ends this workflow.
