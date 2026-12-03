---
name: pa-importing-a-codebase
description: "Use when routed from pa-setting-up-a-project for an existing codebase that has no durable spec graph yet."
---

# Importing a Codebase

Reverse-engineer an initial durable spec graph from an existing codebase while preserving the repository's own good documentation in place. Read **pa-writing-specs** before creating or adopting any spec.

## Workflow

1. **Refuse already-specced repos.** Inspect the graph using **spec-graph**; if durable specs already exist, stop and return to **pa-setting-up-a-project**.
2. **Survey the repository.** Inspect top-level structure, build/package manifests, entry points, module boundaries, and existing durable declarative docs (`README.md`, architecture docs, module docs — never plans, changelogs, or scratch notes).
3. **Offer in-place doc adoption & interview missing intent.** Using **pa-asking-clarifications** (inferred answers offered for quick confirmation):
   - Propose adopting suitable existing durable docs **in place** (adding YAML frontmatter only, keeping the author's words and fixing only drifted facts, flagging any correction) rather than duplicating them into parallel files.
   - Ask only for intent the code cannot reveal: product goal/audience, the *why* behind non-obvious architectural decisions, explicit non-goals, and known limitations.
4. **Build the initial spec graph top-down.**
   - Create or adopt `goal-and-requirements.md` (`id: goal-and-requirements`, `type: goal-and-requirements`, `status: draft`).
   - Create or adopt `architecture.md` (`id: architecture`, `type: architecture-design`, `parent: goal-and-requirements`, `status: draft`).
   - Create `SPEC.md` only for genuine module boundaries (`type: module-design`, `parent: architecture`, `status: draft`), keeping sibling dependency edges in `architecture.md`.
   - Mark any unconfirmed inference inline as unconfirmed.
5. **Validate and report.** Validate using **spec-graph** and fix all issues. Report created/adopted specs and any unconfirmed assumptions concisely.

## Ending

This workflow ends here. Subsequent features, behavior changes, or bug fixes enter **pa-brainstorming**.
