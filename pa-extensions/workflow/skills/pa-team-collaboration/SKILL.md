---
name: pa-team-collaboration
description: "Use when orchestrating multi-specialist collaboration via define_subagent / invoke_subagent, running same-repo serial worker queues, or requesting independent reviewer reports."
---

# PA Team Collaboration

Coordinate named `AgentProfile` specialists (`scout`, `planner`, `worker`, `reviewer`, or custom profiles via `define_subagent`) using pure-async `invoke_subagent` while keeping user communication and final Spec reconciliation owned by Main Agent.

## Outside PA

If PA Board tools are unavailable, use the current agent’s authorized delegation or perform the work directly. Give a human the reports for independent review; do not claim PA scheduling, isolation, Space delivery, or verification.

## Workflow

1. **Choose the collaboration pattern** (Say-each-thing-once — follow the portable `pi-extensions/unified-board` skills by name rather than repeating their steps):
   - Multi-slice reconnaissance + serialized implementation + review → apply **team-queue**.
   - Standalone read-only code & test verification → apply **independent-review**.
2. **Dispatch asynchronously (`invoke_subagent`).** Provide `profile`, `instanceName`, concise `title`, and concrete `task` (exact goal, relevant file paths / spec IDs, scope bounds, and required verification evidence). Respect the active model pool (never guess models outside a strict pool).
3. **Star-topology execution & automatic aggregation.** Subagents never message each other; read-only instances (`scout`, `planner`, `reviewer`) run concurrently while same-repo write-capable instances (`worker`) serialize via `WorkspaceWriteQueue`, and same-instance tasks queue FIFO. Settled results are aggregated back to Main in one batch.
4. **Own user clarification and Spec closure.**
   - Subagents return blockers in their settled output; Main resolves them or escalates via **pa-asking-clarifications**.
   - Subagents carry read-only `spec_*` tools and write deliverables into their own Space directory (`agents/<instanceName>/{docs,artifacts}/`); Main Agent owns final Spec creation/updates.
5. **Integrate evidence.** Synthesize reviewer reports, Space deliverables, and self-reported artifacts into a concise user reply.

## Ending

This workflow ends when Main delivers the integrated outcome (or returns to **pa-brainstorming** step 9 to amend durable specs).
