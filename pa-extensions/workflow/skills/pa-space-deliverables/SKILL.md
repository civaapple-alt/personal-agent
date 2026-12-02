---
name: pa-space-deliverables
description: "Use when creating or updating formal cross-project plans, research briefs, review summaries, or non-code deliverables in a PA Git Space via save_space_page / read_space."
---

# PA Space Deliverables

Maintain formal cross-project documents and deliverables in PA Git Spaces without duplicating code-repository `SPEC.md` files.

## Workflow

1. **Confirm the right home.**
   - **Code-side engineering truth** (boundaries, invariants, module decisions) belongs in the repository's `SPEC.md` graph — never double-write it into a Space.
   - **Cross-project proposals, research notes, delivery reports, and non-code artifacts** belong in a PA Git Space (`save_space_page`). Pass `sourcePath` when linking a repository file instead of copying it.
   - Keep routine replies in chat rather than creating noisy Space pages.
2. **Read before updating.** Call `read_space` on any existing page first and pass its current `revision` to prevent overwriting concurrent human edits.
3. **Verify before saving.** Run required checks in the same turn so saved conclusions rest on observed evidence (per **pa-external-repo-evidence**).
4. **Write clean structure & `changeNote`.**
   - `changeNote`: 1–3 concise sentences stating the conclusion, key changes, and verification evidence.
   - Body: executive summary first, focused sections second, checks/results/known limits last (keep raw logs out of the Space page).

## Ending

This workflow ends once `save_space_page` succeeds and the saved title/revision is reported concisely.
