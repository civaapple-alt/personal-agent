---
name: proposal-design
description: Design or revise a project proposal, RFC, or phased implementation plan with coherent scope, decisions, stages, and acceptance criteria. Use when the user asks to turn an initiative into a reviewable proposal or assess and restructure an existing plan.
---

# Proposal design

Turn the user's intent into a plan that can be reviewed and acted on without losing the relationship between the problem, the proposed solution, and its delivery. Scale the detail to the task; a small change may need only a short plan.

A proposal is the repository's durable planner: it holds stages, acceptance, and decisions across sessions and agents. It does not replace the other layers. A single change belongs in a `task-spec` via **pa-brainstorming**; write a proposal when the work needs staged delivery, spans several modules, or needs a reviewable decision record. Current behavior stays in `SPEC.md`; a completed proposal's outcome is reflected there, not kept as the only source.

## Establish the context

1. Identify the user's requested outcome, constraints, and intended audience. Inspect the relevant current behavior and project instructions before making claims; distinguish observed facts from assumptions and proposals.
2. Look for existing proposal, RFC, ADR, or planning conventions and related decisions. Follow the user's instructions and applicable project conventions for format, location, numbering, and status. Reuse an existing document when appropriate.
3. If no convention exists, choose a lightweight structure suited to the work. Use the user's requested location; otherwise use a suitable existing documentation location or present the plan in conversation when a file was not requested. Do not create a proposal system merely to write one plan.

## Shape the proposal

- Explain the problem, desired outcome, scope, and meaningful exclusions. Describe the current baseline and the evidence behind it; identify unknowns that affect the outcome.
- Develop a solution grounded in the existing system. Compare alternatives when the choice materially affects product behavior, architecture, cost, or reversibility. Record decisions and their reasons, including relevant dependencies, migration, compatibility, and operational boundaries.
- Resolve consequential product or architectural choices with the user when their preference cannot be inferred. Continue independent investigation while waiting. Mark unresolved choices and their effect on the plan rather than presenting assumptions as decisions.
- When staged delivery helps, group work into coherent outcomes in dependency order. For each stage state its scope, prerequisites, deliverables, and observable acceptance criteria. Include integration, documentation, and verification needed for the outcome; implementation steps may evolve as the work is learned.
- Check coverage in both directions: every in-scope goal and identified deliverable has an owner or an explicitly deferred disposition, and each stage contributes to an in-scope outcome. Make the mapping explicit when it is hard to see. Identify cross-stage integration and overall acceptance that individual stages do not establish.
- Specify how to verify important behavior and boundaries, including appropriate failure and compatibility scenarios. Separate planned checks from evidence actually obtained; describe what each kind of evidence can and cannot establish.

## Keep the plan usable

Keep current decisions, scope, stage status, and acceptance conditions easy to find. If the plan changes, reconcile affected goals, stages, dependencies, and acceptance criteria; retain historical decisions or progress as dated history so they cannot be mistaken for current status. Identify any work deliberately deferred and its owner or follow-up when known.

Present the proposal and its unresolved decisions for review. When the user asks only for a proposal, do not start implementation. If the user also authorizes implementation, proceed within the authorized scope and follow **proposal-scoped-execution**.
