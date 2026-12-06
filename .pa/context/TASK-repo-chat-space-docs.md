---
id: task-repo-chat-space-docs
type: task-spec
status: done
title: "Repo chat: open Space artifact chips and add Space docs to the chat"
parent: module-web
tags: [web, spaces, composer, bug]
---

## Intent

Two gaps observed on the Lab repo chat after scout-backend saved a Space doc:

1. **Bug**: the run card's「自报成果汇总」chip did nothing. The Space doc index (`spaceDocs`) was only loaded from a Project's `sharedSpaceId`, so repo chats never matched the artifact; and the chip handlers opened the Project right pane (`rightPaneOpen`) instead of the personal one (`personalSpacesOpen`).
2. **Missing feature**: a Space doc in the right pane could not be handed to Main.

## Confirmed decisions

- **Send mode = reference** (user choice): append `pageId` + path pointers; Main reads the latest version with `read_space`. No inlined content, no snapshot.
- **Entry = Spaces list rows only** (user choice), not the open doc tab.

## Design

- `resolveChatSpaceId(sharedSpaceId, workspaceId)` in `api/space.ts`, shared by the view's doc index and `UnifiedSpacesPane`.
- `openRightPane()` picks the right pane state by chat kind for the chip handlers.
- Spaces rows get「加入对话」(only when the user can send; switches a view-only specialist tab back to Main). The composer shows removable `Space` chips; on send `composePromptWithSpaceDocs` appends the pointer block (`components/unified/space-doc-refs.ts`).

## Verification

- `npm run check`, `npm test` (212 tests, 211 pass, 1 skip), `npm run build:web`, `npm run check:docs`; `test/space-doc-refs.test.ts`.
- Browser on a temp DB/spaces copy (port 4321): the chip opens the doc tab in the right pane; 加入对话 shows the chip and enables send.
- Not verified: an actual send with a reference (needs a real model turn).
- `UnifiedProjectView.tsx` was at 994/1000 lines; since split to 696 (see `module-web` in `apps/web/SPEC.md`).
