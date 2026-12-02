---
name: spec-graph
description: "Use when searching, navigating, validating, creating, or updating frontmatter of project SPEC.md files and .pa/context/ task-specs via spec_* tools."
---

# Spec Graph

This repository uses a fractal graph of Markdown specs as its engineering ground truth.

## Is-a-spec rule & frontmatter

Any `.md` file inside indexed workspace directories whose YAML frontmatter defines both `id` and `type` is a spec node:

```yaml
---
id: module-example
type: module-design       # goal-and-requirements | architecture-design | module-design | submodule-design | task-spec
status: active            # draft | active | done | deprecated
title: Human-readable title
parent: architecture
depends-on: []
references: []
implements: []
covers: []
tags: []
---
```

- **Durable specs** live alongside code (`goal-and-requirements.md`, `architecture.md`, `**/SPEC.md`). Reviewed durable specs stay `active` (never `done`).
- **Ephemeral task-specs** (`type: task-spec`) live under `.pa/context/TASK-<slug>.md` (auto-excluded via `.git/info/exclude`). When work lands, promote durable decisions into the owning specs and mark the task-spec `status: done` via `spec_update` (never delete it; finished task-specs drop out of default search/grep/graph).

## Tool selection

- `spec_search`: ranked BM25F section lookup by words or multiple phrasings. Start here when locating governing rules.
- `spec_grep`: exact regex lookup with optional `type`/`status`/`tag`/`parent` filters.
- `spec_get`: inspect one node's frontmatter, resolved links, and path (no body). Use `read` for prose.
- `spec_graph`: bounded `subtree`, `ancestors`, or `neighbors` slice (omit `id` for top-level overview).
- `spec_validate`: verify zero duplicate IDs, zero dangling links, and zero parent cycles.
- `spec_create`: create a new spec file with canonical frontmatter.
- `spec_update`: lossless in-place frontmatter update (preserves field order, comments, and body bytes). Never edits prose — use `edit` / `write` for prose.
- `spec_delete`: delete a spec file by `id` or `path`.
