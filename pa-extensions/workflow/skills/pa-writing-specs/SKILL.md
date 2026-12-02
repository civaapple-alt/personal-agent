---
name: pa-writing-specs
description: "Use when a workflow step drafts, adopts, or revises a spec artifact (goal-and-requirements, architecture, or module SPEC.md). Shared quality bar — not a standalone workflow."
---

# Writing Specs (Concept)

Shared quality bar for every spec produced or updated in Personal Agent: **short, honest, on-rails**. Graph mechanics (`spec_*` tools, frontmatter syntax) live in the `spec-graph` skill; this concept governs prose quality and durable structure.

## Short

- Small enough to read in one sitting; maximize signal, not completeness.
- Explain intent, boundaries, contracts, and invariants — never a file listing or a line-by-line restatement of code.

## Honest

- Only settled content appears. Never pad with `[TBD]` or placeholder sections.
- Anything inferred rather than confirmed is marked unconfirmed inline where it stands.
- Agent autonomously maintains durable specs as code evolves (`amending-specs.md`); reviewed durable specs stay `active` (never `done`). Only ephemeral `.pa/context/` `task-spec` files move to `status: done` on retirement.

## On-rails

- Keep rationale in specs rather than long code comments: record decisions, trade-offs, invariants, and bug post-mortems in the owning spec.
- Say each thing once: link by `id` instead of restating; sibling dependency edges live in the parent spec, not duplicated in every leaf.
- One spec per genuine module boundary — never per directory or per file by default.

## Goal doc describes the product, not a roadmap

- `goal-and-requirements.md` states problem, audience, capabilities, non-goals, and durable principles.
- No version splits, phases, or "later" roadmaps inside `goal-and-requirements.md`.
- **Non-goals** record only explicit exclusions; anything neither listed nor excluded remains open.
