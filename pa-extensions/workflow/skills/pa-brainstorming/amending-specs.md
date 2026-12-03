# Amending Specs — Brainstorming's Shared Tail

Entry: the accepted change is implemented and verified (`pa-brainstorming` Build step). Saves: updated durable spec graph and retired `task-spec`. Ends: `pa-brainstorming`.

Specs stay ground truth only when every behavioral change lands in them. Updating specs is your own responsibility — do it top-down without an extra approval round, and report the changes concisely. Read **pa-writing-specs** first.

1. **Identify durable spec impact** from the actual diff (not the initial plan):
   - `goal-and-requirements.md`, if a capability was added/removed or a principle changed;
   - `architecture.md`, if topology, cross-module edges, or repo-wide invariants moved;
   - the owning module/submodule `SPEC.md`, for responsibility, boundary, contract, decision, or known limitation changes (or create a module spec via **spec-graph** for a genuine new boundary);
   - for a `silent` or `wrong` bug, the spec that should record the intended behavior.
2. **Amend top-down** (`goal` → `architecture` → `modules`). Use **spec-graph** for creation and frontmatter, and file tools for prose. State each decision once in the owning spec and link by `id`.
3. **Verify reality.** Ensure touched specs match what was actually built, validate via **spec-graph**, and fix every reported issue.
4. **Nothing durable changed?** (E.g. a `right` bug where specs already matched.) Make no unnecessary spec edits.
5. **Retire the task-spec.** Once durable decisions are in the tree, mark `.pa/context/TASK-<slug>.md` `status: done` using **spec-graph** (never delete it; finished task-specs drop out of default search).
6. **Report in 1–2 lines:** which specs changed by name and any unconfirmed assumption left inline.

## Ending

This workflow ends here.
