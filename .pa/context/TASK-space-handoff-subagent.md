---
id: task-space-handoff-subagent
type: task-spec
status: done
title: "Subagent → Space handoff; Main reads Space then adopts or rewrites"
parent: submodule-server-orchestrator
depends-on: [module-pa-extensions]
references: []
tags: [unified, space, subagent, handoff, ux]
---

## Goal

Make Space the durable handoff between subagents and Main so users see real deliverables (not a short Main “收口” chat line with no body), while Main still owns user-facing synthesis when needed.

## Product

Confirmed:
- Subagent completes work; for **substantive** deliverables (scout/plan/review/handoff) writes a complete Space doc; quick one-liner checks may stay chat-only.
- Main reads Space; **OK → adopt** subagent Space as-is; **flawed / multi-merge →** write a **new** doc under `main/`.
- Main Tab on adopt: **short closing + clickable Space card**; body in Space / right pane, not pasted into chat.
- Enforcement: **soft convention + hard display** — never block settle; strengthen prompts; wakeup prefers `space_doc`; UI surfaces Space cards; no Space → short summary fallback.
- Rewrite card: **only** Main’s new doc. Subagent source docs stay on that subagent’s TaskRun / activity.
- Wakeup: if `space_doc` present → titles/docId/path + “read_space first; adopt = short close, don’t restate; rewrite/merge = new `main/` doc”; else truncated chat summary.

## Design

Landed in `unified-runner.ts` (`buildUnifiedSystemPrompt`, `formatSettledBatchPrompt`, `promoteAdoptedSpaceDocsIfNeeded`), `runtime-collaboration.md`, `orchestrator/SPEC.md`, `test/unified/space-handoff.test.ts`, CHANGELOG.
