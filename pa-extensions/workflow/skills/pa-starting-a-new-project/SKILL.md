---
name: pa-starting-a-new-project
description: "Use when routed from pa-setting-up-a-project for an empty workspace where the user is starting a new project from scratch."
---

# Starting a New Project

Interview the user in two focused phases to establish a clean, living `goal-and-requirements.md` (and optional `architecture.md`) before writing code. Read **pa-writing-specs** before creating any spec.

## Workflow

1. **Product phase.** Interview what the project is for using **pa-asking-clarifications**:
   - Problem being solved and target users/audience.
   - Smallest useful first build (core capabilities).
   - Explicit non-goals (decisions to exclude, not a future roadmap).
   - Durable principles or hard constraints.
   Confirm product understanding before discussing implementation details.
2. **Architecture sketch (optional).** If the user is ready to decide stack, topology, or key boundaries, interview those technical choices and show rejected alternatives with trade-offs. Otherwise stop after the goal doc.
3. **Create the root spec(s).**
   - Create `goal-and-requirements.md` using **spec-graph** (`id: goal-and-requirements`, `type: goal-and-requirements`, `status: draft`).
   - If architecture decisions settled, create `architecture.md` using **spec-graph** (`id: architecture`, `type: architecture-design`, `parent: goal-and-requirements`, `status: draft`).
   - Write crisp prose following **pa-writing-specs** (no `[TBD]` placeholders, no V1/V2/roadmap splits).
4. **Validate and summarize.** Validate using **spec-graph** and fix any issues. Report created specs and any unconfirmed assumptions in 2–4 concise lines.

## Ending

This workflow ends here. When the user is ready to build the first feature, proceed via **pa-brainstorming**.
