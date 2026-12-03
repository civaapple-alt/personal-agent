---
id: task-sidebar-project-workspaces
type: task-spec
status: done
title: "Sidebar project editor and project_workspaces API"
parent: module-web
depends-on: [module-contracts, submodule-server-server, submodule-server-storage]
tags: [web, projects, sidebar]
---

## Goal

Close the sidebar Projects/Repositories UX gap: simplify Customizations labeling, create/edit Projects via modal (rename + bind existing workspaces), strengthen Repositories hierarchy, and wire the existing `project_workspaces` table through contracts/API.

## Product

1. Sidebar nav label is **Customizations** only (no bilingual title, no Agents/Skills badge). Collapsed rail aria/title match.
2. **+ Create Project** opens a modal (not inline): name (required), optional group, multi-select of already-registered workspaces the actor can access.
3. Existing Projects can be renamed and have workspace bindings edited via the same modal.
4. Repositories list reads as a section with nested repo/chat children (clearer parent vs child than project-row card styling).
5. Out of scope: composer model/provider switching.

## Design

- Add `workspaceIds: string[]` on `ProjectDto`; keep `ProjectWorkspaceDto` for row shape.
- `UnifiedRepo`: `listProjectWorkspaceIds`, `setProjectWorkspaces` (replace-all in transaction); `createProject` / `updateProject` accept optional `workspaceIds`.
- Sync Project Main chat `workspaceId` to the first bound workspace (or `null` when empty) so Specs/composer anchors keep working without a second binding path.
- HTTP: `POST/PATCH /api/projects` accept `workspaceIds`; validate each with `canAccessWorkspace`; responses include `workspaceIds`.
- Web: `ProjectEditorModal` (create/edit) using `ModalDialog`; sidebar opens it; project row gets an edit control.
- Repositories: parent workspace row as quiet header + nested chat rows with stronger indent/muted styling; keep `+` new personal chat.
- Update e2e create-project flow to use the dialog; add storage/API coverage for workspace binding.

## Verification

- Unit: project workspace set/replace + Main chat sync; contract schema.
- E2E: create via dialog; edit rename; Customizations label; Repositories hierarchy smoke.
- `npm run check`, targeted tests, `npm run e2e` for unified-projects.
