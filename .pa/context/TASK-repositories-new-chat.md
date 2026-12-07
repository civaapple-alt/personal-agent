---
id: task-repositories-new-chat
type: task-spec
status: done
title: "Create a workspace from the Repositories header"
parent: module-web
tags: [web, sidebar, ui]
---

## Intent

Hovering the Repositories header should create a workspace. The first version opened a new chat draft instead.

## Acceptance

- The header `+` is labeled「新建工作区」and opens the existing「登记项目 Git 工作区」dialog on the workspaces page.
- Each workspace row still has its own `+` for a chat draft bound to that workspace.
- Opening the workspaces page any other way does not pop the dialog.

## Verification

- The header button is titled「新建工作区」. Activating it lands on `#/materials` with the「登记项目 Git 工作区」dialog open. `test/web-stores.test.ts` checks the one-shot nonce.
