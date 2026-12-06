---
id: task-restart-suppress-unconsumed-only
type: task-spec
status: done
title: "Restart and Stop only mark unconsumed project events as wakeup_suppressed"
parent: submodule-server-orchestrator
tags: [orchestrator, events, retrospective]
---

## Intent

`recoverInterruptedRunsOnRestart` runs `UPDATE project_events SET wakeup_suppressed = 1 WHERE wakeup_suppressed = 0`, flagging every event ever published, including ones Main already consumed. The `suppressPendingWakeups` project-only and global branches do the same. The orchestrator SPEC and runtime reference say only unconsumed events are suppressed, and after any restart the flag can no longer tell a retrospective whether a settlement woke Main.

## Confirmed decisions

- One shared predicate: an event is pending when `seq > COALESCE(last_consumed_seq of (project_id, consumer), 0)`; restart recovery and all `suppressPendingWakeups` branches mark only pending events.
- Behaviour for pending events is unchanged (still inspectable, never auto-woken).
- Events already over-marked by earlier restarts are left as they are (the original state was not recorded); the retrospective Skill keeps its caveat for history.

## Acceptance

- Unit test: after restart recovery, an event consumed by Main keeps `wakeup_suppressed = 0`, a pending one becomes 1, and the project-only `suppressPendingWakeups` branch respects offsets.
- Existing stage-2 Stop and restart tests still pass.

## Verification

- `test/unified/unified-stage2.test.ts` 「5b」: consumed events keep `wakeup_suppressed = 0` after restart recovery and project-wide suppression, pending ones become 1; it fails against the previous SQL. Existing Stop (4) and restart (5) cases still pass.
