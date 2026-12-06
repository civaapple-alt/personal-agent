---
id: task-lite-subagent-main-wakeup
type: task-spec
status: done
title: "Repo/personal chat: wake Main after lightweight subagents settle"
parent: submodule-server-orchestrator
tags: [server, unified, subagent, bug]
---

## Intent

In a repo/personal chat (no Project), Main can `invoke_subagent` a lightweight specialist, but the specialist ran fire-and-forget: nothing handed its result back, so Main (whose shared system prompt promises "你被唤醒后优先 read_space…短收口") said "等回报后继续" and the turn ended for good. Observed on the Lab chat: Main settled 13:49:24, scout-backend completed 13:50:15 with a Space doc, no further Main run.

User decision: the lite mode keeps what Project mode can do — results must come back to Main. Lite still means no board, no subagent chat, no follow-up messages on the specialist tab.

## Design

- Mirror Project's turn loop inside `runPersonalDirectTurn`: after a Main round that dispatched specialists, the chat turn stays active (`isRunning`), awaits all of that round's specialist turns, then runs a Main aggregation round titled `汇总子代理结果` with a single-batch handoff prompt (same wording as Project, Space docs first, summary = concluding segment, ≤1200 chars). Max 8 Main rounds; aggregation rounds may dispatch again.
- Because the turn stays active, a message sent meanwhile gets the same 409 as Project (the "defer until Main finishes" choice is satisfied by the turn boundary); Stop aborts specialists and skips aggregation.
- Main cancelled/failed/waiting_human: no aggregation (as Project).
- Adopt path: if the aggregation run wrote no Space doc, copy the specialists' `space_doc` artifacts onto it (`space-handoff.ts`, shared with Project).

## Acceptance

- Offline runtime test: Main dispatches a specialist → aggregation Main round receives its summary / Space pointer, title `汇总子代理结果`, chat stays running until it ends; abort skips aggregation.
- `npm run check`, `npm test`, `npm run build`; SPEC + CHANGELOG updated.
