---
id: task-space-new-doc-crash
type: task-spec
status: done
title: "Fix SpacePages「新建资料」crash on undefined matters.length"
parent: module-web
depends-on: []
tags: [web, spaces, bugfix]
---

## Bug

- **Observed**: Click「+ 新建资料」on Spaces empty state → deliverables error boundary: `Cannot read properties of undefined (reading 'length')`.
- **Expected**: Open the new-document editor without crashing.
- **Classification**: `right` — create flow must work; code diverges. Unified `/api/bootstrap` no longer returns `matters`, but `SpaceDocumentEditorForm` used `bootstrap?.matters.length` (optional chain stops before `.length`).
- **Fix**: Use `bootstrap?.matters?.length` / `(bootstrap?.matters ?? []).map`; matter-binding UI stays hidden when `matters` absent (unified).

## Design

Landed in `SpaceDocumentEditorForm.tsx` + CHANGELOG.
