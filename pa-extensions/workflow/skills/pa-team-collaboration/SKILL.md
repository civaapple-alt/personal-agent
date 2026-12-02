---
name: pa-team-collaboration
description: "Use when orchestrating multi-specialist collaboration on UnifiedBoard (board_add / board_post), running same-repo serial worker queues, or requesting independent cross-model ReviewEvidence."
---

# PA Team Collaboration

Coordinate named `AgentProfile` specialists (`scout`, `planner`, `worker`, `reviewer`) on `UnifiedBoard` while keeping user communication and final Spec reconciliation owned by Main Agent.

## Workflow

1. **Choose the collaboration pattern** (Say-each-thing-once — follow the portable `pi-extensions/unified-board` skills by name rather than repeating their steps):
   - Multi-slice reconnaissance + serialized implementation + review → apply **team-queue**.
   - Standalone read-only code & test verification → apply **independent-review**.
2. **Spawn with concrete briefs (`board_add`).** Every brief states: exact goal, relevant file paths / spec IDs, scope bounds, and required verification evidence. Respect the active model pool (never guess models outside a strict pool).
3. **Coordinate via `@mention` (`board_post`).** Mention explicit member names (never `@all`). Same-repo write-capable instances (`worker`) automatically serialize via `WorkspaceWriteQueue`; read-only instances (`scout`, `planner`, `reviewer`) run concurrently.
4. **Own user clarification and Spec closure.**
   - Subagents never talk to the user directly; when a subagent posts a blocker `@main`, resolve it or escalate via **pa-asking-clarifications**.
   - Subagents only carry read-only `spec_*` tools; Main Agent owns final Spec creation/updates (return to `pa-brainstorming`'s `amending-specs.md` when called from a code change).
5. **Integrate evidence.** Synthesize returned `ReviewEvidence` (`fresh`/`stale`, `confirmed`/`unconfirmed`) and verified outputs into a concise user reply.

## Ending

This workflow ends when Main delivers the integrated outcome (or returns to **pa-brainstorming** step 9 to amend durable specs).
