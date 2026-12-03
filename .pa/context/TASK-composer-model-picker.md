---
id: task-composer-model-picker
type: task-spec
status: done
title: "Composer model/provider picker for Main chats"
parent: module-web
depends-on: [module-contracts, submodule-server-server, submodule-server-orchestrator, submodule-server-storage]
tags: [web, composer, models]
---

## Goal

Restore model/provider (and thinking-level) selection on the unified chat composer so users can override Main’s effective model without visiting Admin settings.

## Product

Confirmed:
- **Session-level**: selection persists on the Chat; subsequent Main turns use it until changed or cleared.
- **Main only**: picker shown on Main tab; subagent tabs keep profile/`modelPin` behavior.
- Unset = inherit platform default → Pi default (existing Admin/`/api/models` semantics).
- Options come from `/api/models` `choices` (non-empty 常用模型池 narrows the list).

## Design

### Storage / contracts
- Add nullable `chats.model_selection_json` (ensureColumn on open; also in `UNIFIED_010` CREATE for fresh DBs).
- `ChatDto.modelSelection: ModelSelection | null`.
- `updateChat` + `PATCH /api/chats/:chatId` accept `modelSelection` (null clears). Validate via existing `validateModelSelection` when non-null. Only `chatRole === "main"` may set it.

### Runtime
- When starting a **Main** TaskRun (personal direct + project `runUnifiedTurn` main path), set `requestedModel` from `chat.modelSelection` (already pool-validated on write; re-validate or trust stored value with pool check on run if pool changed).
- Subagent / steer paths unchanged.
- `pi-rpc-executor` already honors `run.requestedModel` provider/model/thinking.

### Web
- `UnifiedComposerDock`: compact `ModelPicker` / `MatterModelControl`-style control in the composer chrome **only when** `activeAgentTab === "main"` and `canExecute`.
- On change: `PATCH` chat `modelSelection`; optimistic UI; surface 400 pool errors.
- Hide on subagent tabs; read-only viewers see no picker.

### Out of scope
- Per-send ephemeral override; subagent tab model override; changing Admin pool UX.

## Verification

- Unit: chat patch persists modelSelection; non-main rejected; pool rejection.
- Runtime smoke: Main turn passes requestedModel into executor when set; null leaves Pi default.
- Web/e2e: Main composer shows picker; selection survives reload; subagent tab has no picker.
- Sync `apps/web` / server / storage SPECs + CHANGELOG.
