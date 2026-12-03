---
name: pa-space-deliverables
description: "Use when creating or updating formal cross-project plans, research briefs, review summaries, or non-code deliverables in a PA Space via save_space_page / read_space."
---

# PA Space Deliverables

Maintain formal cross-project documents and deliverables in PA Spaces without duplicating code-repository `SPEC.md` files.

## Outside PA

Without `read_space` / `save_space_page`, ask the user to provide the current page and revision, prepare a local draft, and ask them to save it. A local file does not provide Space ACL, ownership, revision checks, or publication.

## Workflow

1. **Confirm the right home.**
   - **Code-side engineering truth** (boundaries, invariants, module decisions) belongs in the repository's `SPEC.md` graph — never double-write it into a Space.
   - **Cross-project proposals, research notes, delivery reports, and non-code artifacts** belong in a PA Space (`save_space_page`). `sourcePath` copies a workspace file into Space and records its path; use it only when a separate snapshot is intended.
   - Keep routine replies in chat rather than creating noisy Space pages.
2. **Read before updating.** Call `read_space` on any existing page first and pass its current `revision` to prevent overwriting concurrent human edits.
3. **Verify before saving.** Run required checks in the same turn so saved conclusions rest on observed evidence (per **pa-external-repo-evidence**).
4. **Write a clean structure.** Put the conclusion first, followed by focused sections, checks, results, and known limits; keep raw logs out of the Space page.

## Ending

This workflow ends once `save_space_page` succeeds and the saved title/revision is reported concisely.
