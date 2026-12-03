---
name: spec-graph
description: "Use when searching, navigating, validating, creating, or updating frontmatter of project SPEC.md files and .pa/context/ task-specs using native tools, CLI, or file operations."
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
- **Ephemeral task-specs** (`type: task-spec`) live under `.pa/context/TASK-<slug>.md` (prepare local ignore rules before creating files unless the workspace already tracks `.pa/context/`; see below). When work lands, promote durable decisions into the owning specs and mark the task-spec `status: done` using `spec_update` or file editing (never delete it; finished task-specs drop out of default search/grep/graph).

## Tool selection

- `spec_search`: ranked BM25F section lookup by words or multiple phrasings. Start here when locating governing rules.
- `spec_grep`: exact regex lookup with optional `type`/`status`/`tag`/`parent` filters.
- `spec_get`: inspect one node's frontmatter, resolved links, and path (no body). Use `read` for prose.
- `spec_graph`: bounded `subtree`, `ancestors`, or `neighbors` slice (omit `id` for top-level overview).
- `spec_validate`: verify zero duplicate IDs, zero dangling links, and zero parent cycles.
- `spec_create`: create a new spec file with canonical frontmatter.
- `spec_update`: lossless in-place frontmatter update (preserves field order, comments, and body bytes). Never edits prose — use `edit` / `write` for prose.
- `spec_delete`: delete a spec file by `id` or `path`.


## Non-Pi fallback

If `spec_*` tools are unavailable, use `node pi-extensions/spec-graph/cli.mjs` from the PA checkout as documented in its README: `search`, `show`, `graph`, and `validate`. Use `rg` and file reads for exact text and bodies. In another project, pass `--root <workspace>`; the CLI path still points to the PA checkout. Without the CLI, inspect frontmatter and relationships with file tools; report that structural validation was not performed.

Create or edit durable specs with ordinary file tools using the frontmatter above. Preserve existing fields and prose. Before creating a task-spec with file tools, run `node pi-extensions/spec-graph/prepare-context.mjs <workspace-root>` from the PA checkout. It prepares `.pa/.gitignore`, preserves existing rules, and rejects symlinks. In ordinary workspaces it appends `/context/` so new task-specs stay untracked; if `.pa/context/` is already tracked (as in this Personal Agent checkout), it enters tracking mode and does not re-exclude. It also prepares the local file in a non-Git workspace. If it fails, stop and report the reason before creating the task file. `spec_create` uses the same local ignore preparation. In exclusion mode verify with `git check-ignore --no-index .pa/context/TASK-probe.md`; in tracking mode expect those paths to appear in `git status`. After implementation, edit the task-spec status to `done`, validate, and confirm it is hidden from default graph/search. Exclusion is not a security boundary.
