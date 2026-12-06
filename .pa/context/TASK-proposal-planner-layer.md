---
id: task-proposal-planner-layer
type: task-spec
status: done
title: "Layer repository proposals above task-specs as the durable planner"
parent: module-pa-extensions
tags: [workflow, skills, proposals]
---

## Intent

The spec-first workflow (`pa-choosing-a-workflow` → `pa-brainstorming`) and the repo-local proposal skills (`proposal-design`, `proposal-scoped-execution`) do not know about each other. A request like "advance P-1013 S2" matches both: brainstorming re-runs product/technical phases already settled in the proposal, while proposal execution never opens a task-spec or amends specs.

## Confirmed decisions

- Layers: repository proposals are the durable in-repo planner (stages, acceptance, decisions); a task-spec is the work order for one change; `SPEC.md` is current truth; PA Projects/chats are runtime execution.
- Shipped workflow skills (`pa-extensions/workflow`) never name the repo-local proposal skills or `docs/proposed/`: the router is unchanged; brainstorming only gains generic rules (staged multi-module initiatives go to the workspace's own planning convention; slices of an approved plan treat its decisions as accepted design).
- This repository's entry to proposal work is `AGENTS.md`, pointing at `proposal-design` / `proposal-scoped-execution`.
- Proposal execution: each code slice inside a stage still opens a task-spec linking the proposal/stage, treats the proposal's accepted design as approved (skip product/technical/review phases), builds, amends specs, then records acceptance evidence back in the proposal.
- Proposal design: one change → task-spec; multi-stage, cross-module or review-worthy initiatives → proposal.
- Proposal skills stay repo-local (not shipped in `pa-extensions/workflow`).

## Acceptance

- `AGENTS.md`, brainstorming, both proposal skills, `docs/proposed/README.md` and `docs/reference/cross-agent-workflows.md` describe the same handoffs.
- `npm run check:docs`, `node --test test/workflow-extension.test.ts`, `npm run check`.
