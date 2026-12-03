---
id: task-simplify-runtime-config
type: task-spec
status: done
title: "Simplify Settings → Runtime config for everyday users"
parent: module-web
depends-on: []
tags: [web, settings, runtime, ux]
---

## Goal

Reduce cognitive load on Settings → 运行配置 so everyday users see only actionable context; keep full transparency for operators without dumping it by default.

## Product

**Are all fields useful to users?** No. Confirmed direction: **hard-cull** — drop unimportant keys from the Settings UI entirely (not merely collapse / secondary “全部细节”).

### Keep (Settings → 运行配置)
| Key | Why |
| --- | --- |
| `PORT` / `PA_HOST` | How to reach this instance |
| `PA_DB_PATH` | Where state lives / multi-instance isolation |
| `PA_LOCAL_PI_RESOURCES` | Skill discovery / isolation policy users actually change |
| `authMode` | Personal vs forced-auth expectation |
| `.data/pi-sessions` | Session persistence location |
| Any item with `overridden: true` | Surfacing non-defaults that affect behavior |

### Drop from Settings UI
- Entire **Pi RPC 与桥接参数** section (`commandTimeoutMs`, `bridgeTimeout`, …)
- Orchestrator internals: `writeQueue`, `sseHeartbeat`, `previewManager`
- Path inventory noise: `roles/`, `.data/roles/`, `.data/uploads`, `apps/web/dist/`
- Timeout knobs rarely touched in UI: `PA_TURN_TIMEOUT_MS`, `PA_PROMPT_TIMEOUT_MS`, `PA_IDLE_TIMEOUT_MS`
- `PA_PI_EXTENSIONS` env blurb (extensions page already covers assembly)

### UI shape
- One flat compact list (no section filter tabs / no “全部节”)
- Drop duplicate in-page `h2`
- Prefer human label + value; show env key as muted mono secondary
- Still read from `overview.configSections` (filter client-side) — optional later: slim server payload

Rejected: keep full dump behind expand; delete the page; super-admin-only (owners also need the keep-list).

## Design

- Filter in [`SettingsView.tsx`](apps/web/src/views/SettingsView.tsx) with an allowlist of keys (+ always include `overridden`).
- Amend `apps/web/SPEC.md` + CHANGELOG; no contract change unless we later slim `buildRuntimeOverview`.

## Verification

- Config page shows ≤ ~6–8 rows in typical personal mode; overridden extras still appear.
- Dropped keys no longer visible in Settings (still exist in server overview JSON if needed for other callers).
