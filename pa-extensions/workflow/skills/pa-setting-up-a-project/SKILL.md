---
name: pa-setting-up-a-project
description: "Use when initializing or onboarding a code workspace's spec graph (empty repo, existing codebase without specs, or extending an existing spec graph), or when triggered via /skill:pa-setting-up-a-project."
---

# Setting Up a Project (Sub-Router)

Inspect the bound code workspace to classify its spec state and hand off to the matching setup worker. Do not draft specs inside this router.

## Classify

1. **Check for durable specs.** Use **spec-graph** to inspect the graph (native tools or CLI/file fallback). Ignore ephemeral `.pa/context/` `task-spec` files — only durable specs (`type !== "task-spec"`) count as an existing spec graph.
2. **If no durable specs exist, inspect the workspace root** (`ls` / `find`) to tell whether source code already exists (ignore `.git`, `.pa`, README-only boilerplate, or empty scaffolds).

## Route

| Workspace state | Route |
| --- | --- |
| Empty or effectively empty workspace (no source code, no durable specs) | Read and follow **pa-starting-a-new-project** |
| Existing codebase with no durable specs | Read and follow **pa-importing-a-codebase** |
| Durable spec graph already exists | Do not re-import; confirm what the user wants to add or revise, apply **pa-writing-specs** directly for doc-only spec extensions, or route behavior changes to **pa-brainstorming** |

## Handoff

Name exactly one target: **pa-starting-a-new-project**, **pa-importing-a-codebase**, **pa-brainstorming**, or direct spec extension under **pa-writing-specs**.
