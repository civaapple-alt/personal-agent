# Fixing a Bug — Brainstorming's Bug Branch

Entry: a bug report arrived in `pa-brainstorming` (step 4) with a `task-spec` open. Saves: bug classification and intended behavior in the `task-spec`. Next: returns to `pa-brainstorming` step 5 (if really a feature) or step 8 (ready to build).

A bug is a gap between recorded intent and actual behavior. Classify what the specs say before changing code:

1. **Reproduce or trace.** Confirm the observed failure via tests, commands, or code inspection. Record observed vs. expected behavior in the `task-spec`'s **Bug** section.
2. **Check governing specs.** Use **spec-graph** search or file search to classify the spec state:
   - **`silent`**: specs do not specify this behavior. Confirm intended behavior with the user if non-obvious (per **pa-asking-clarifications**), record it in the `task-spec`, and proceed to `pa-brainstorming` step 8.
   - **`wrong`**: specs state the buggy behavior or contradict another decision. Confirm the corrected intent with the user, record it in the `task-spec`, and proceed to step 8.
   - **`right`**: specs already state the correct behavior and only code diverges. Record root cause and verification plan in the `task-spec`, and proceed directly to step 8.
   - **`feature`**: the "bug" is actually a new capability or product change. Return to `pa-brainstorming` step 5 (Product phase).
3. **Never guess silently.** If the intended fix trades off compatibility or UX, surface the trade-off via **pa-asking-clarifications** before step 8.

## Ending

Return to `pa-brainstorming` step 5 (`feature`) or step 8 (`silent` / `wrong` / `right`), then finish through `amending-specs.md`.
