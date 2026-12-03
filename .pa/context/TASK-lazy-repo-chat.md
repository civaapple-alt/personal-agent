---
id: task-lazy-repo-chat
type: task-spec
status: done
title: "Lazy create for Repositories workspace chats"
parent: module-web
depends-on: []
tags: [web, sidebar, composer, chat]
---

## Goal

Stop Repositories `+` from eagerly creating empty personal chats; open a workspace-bound draft composer and persist only on first send, matching top `+ New Chat`.

## Bug

- **Observed:** `SidebarContainersSection` `handleCreateRepoChat` calls `createChat({ workspaceId, title: "${ws.name} 对话" })` then navigates to `#/repo-chats/:id`, producing empty sidebar rows (e.g. `lab 对话`). Composer is not autofocused after open.
- **Expected:** No DB row until the user sends; composer is focused and bound to the clicked workspace.
- **Spec class:** `silent` — durable specs do not require eager create; landing New Chat already documents create-on-send.

## Product

Confirmed:
- Repositories workspace `+` = draft start (same UX family as top `+ New Chat`), not immediate create.
- Bind `selectedWorkspaceId` to the clicked workspace so first send creates a chat with that `workspaceId`.
- Autofocus composer on landing and when opening a personal/repo chat.
- Existing empty chats: no bulk auto-archive; keep manual 归档. Forward path stops creating more empties.

## Design

```mermaid
flowchart LR
  plusClick["Repos + under workspace"] --> setWs["setSelectedWorkspaceId(ws.id)"]
  setWs --> land["navigate #/projects landing"]
  land --> focus["autofocus composer"]
  focus --> typeSend["user types and sends"]
  typeSend --> create["POST createChat with workspaceId"]
```

1. **Sidebar `+` → draft, not create**
   - Replace eager `createChat` in `handleCreateRepoChat` with: set selected workspace + `onNavigate({ tab: "projects" })` (clear `unifiedChatId` / `projectId`).
   - Thread `onStartRepoChat(workspaceId)` (or `setSelectedWorkspaceId`) from App / Sidebar into `SidebarContainersSection`.

2. **Reuse landing create-on-send**
   - `AppStageRouter` already passes `defaultWorkspaceId={selectedWorkspaceId}`.
   - `UnifiedProjectView` send path already `createChat({ workspaceId: defaultWorkspaceId, ... })` when `!unifiedChatId`.
   - Composer workspace anchor already reflects `defaultWorkspaceId` on landing.

3. **Autofocus**
   - When entering landing (`!projectId && !unifiedChatId`) or switching `unifiedChatId`, `requestAnimationFrame` → `composerRef.current?.focus()`.

### Out of scope

- Server-side GC / auto-archive of historical empty chats.
- Project create or subagent chat creation paths.

## Verification

- Repo `+` does not call `createChat`; navigates to landing with that workspace selected.
- First send creates one chat bound to the workspace; leave without send → no new sidebar row.
- Composer focuses after `+` and when opening an existing personal/repo chat.
- Amend `apps/web/SPEC.md` Repositories bullet + CHANGELOG; mark this task-spec `done`.
