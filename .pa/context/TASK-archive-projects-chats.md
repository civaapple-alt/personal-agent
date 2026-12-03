---
id: task-archive-projects-chats
type: task-spec
status: done
title: "Archive and restore Projects and personal chats"
parent: module-web
depends-on: [module-contracts, submodule-server-server, submodule-server-storage]
tags: [web, projects, chats, archive]
---

## Goal

Restore logical archive/restore for both Projects and personal Repositories chats. Archived items leave the main sidebar lists; restore lives under Settings (not an Archived sidebar tab).

## Product

1. Sidebar Projects and Repositories show only `status === "open"` items.
2. Users can archive a Project (row/edit) and a personal chat (row action).
3. Settings lists archived Projects and personal chats with Restore.
4. Out of scope: hard delete, Archived tab in sidebar, composer model switching.

## Design

- Contracts: expose `status` on create/update patches where missing; `UpdateProjectSchema` + chat patch schema include `status: open | archived`.
- Storage: `updateProject` accepts `status`; add `updateChatStatus(chatId, status)` (or `updateChat` patch).
- HTTP: `PATCH /api/projects/:id` already exists — accept `status`. Add `PATCH /api/chats/:chatId` for owner (personal) or project member with execute rights; validate container invariants.
- List endpoints already return all statuses — filter `open` in sidebar; Settings fetches and filters `archived`.
- Web: archive control on project row and personal chat row (confirm via existing modal pattern or compact ModalDialog). Settings section "已归档" with restore buttons.
- After archive of active item, navigate away to a safe route (`projects` empty / new chat).

## Verification

- Unit: storage status flip; route ACL smoke if easy.
- E2E or component-level: archive hides from Projects/Repos section; restore from Settings returns to list.
- `npm run check`, targeted tests, docs/SPEC/CHANGELOG.
