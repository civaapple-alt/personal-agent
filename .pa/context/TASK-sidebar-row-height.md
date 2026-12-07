---
id: task-sidebar-row-height
type: task-spec
status: done
title: "Keep repo chat row height stable when archive appears"
parent: module-web
tags: [web, sidebar, ui]
---

## Intent

Hovering a repository chat row reveals the archive button by inserting it into the row, which grows the row by about 2px and shifts the list.

## Acceptance

- On a pointer device the archive button overlays the activity age and the row height stays the same.
- The age keeps its slot, so the title does not jump, and fades while the button is shown.
- Touch devices still show the archive button in the row.

## Verification

- Hovering the visualize chat row keeps every repo chat row at 24px. The archive control is absolute, opacity 1, and the age fades to 0 while still occupying its slot. Sibling rows stay at 24px with the age visible.
