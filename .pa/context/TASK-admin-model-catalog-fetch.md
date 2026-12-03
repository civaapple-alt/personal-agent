---
id: task-admin-model-catalog-fetch
type: task-spec
status: done
title: "Admin model picker fails to load Pi catalog"
parent: module-web
depends-on: [submodule-server-server]
tags: [web, admin, models, bug]
---

## Goal

Restore Admin「使用 Pi 默认」/「添加模型」so they show the current Pi model catalog as in 0.9.x.

## Bug

- **Observed**: Opening the global default ModelPopover or「添加模型」shows「读取 Pi 模型失败」/ empty catalog. `GET /api/models` → 503.
- **Expected**: Both surfaces list models from the running Pi account.
- **Classification**: `right` (product intent clear; infrastructure gap).
- **Root cause**: `bootHost` sets `defaultWorkspacesRoot` to `.data/team-workspaces` and uses it as Pi probe cwd, but never created the directory. Missing cwd makes `spawn(pi)` fail with ENOENT. Creating the directory restores `/api/models` (39 models verified live).

## Design

- `bootHost`: `mkdirSync(defaultWorkspacesRoot, { recursive: true })` before serving.
- `readPiModelCatalog`: fail closed with an explicit missing-cwd message.
- `model-settings` 503 responses include the underlying probe error detail.
- Spec note on `submodule-server-server` invariant.

## Verification

- Live: mkdir missing root → `/api/models` 200 with models (done on running 4310).
- Offline: targeted unit/boot coverage if cheap; CHANGELOG + SPEC.
