---
id: task-web-search-env-cwd
type: task-spec
status: done
title: "Fix web-search test missing DEEPSEEK key (env cwd vs workspaces root)"
parent: module-server
depends-on: []
tags: [server, web-access, env, bugfix]
---

## Bug

- **Observed**: Settings「测试搜索」with DeepSeek → `当前选择的供应商 deepseek 未配置对应 API Key`, even when repo-root `.env` has `DEEPSEEK_API_KEY` (user: worked in 0.9; “pa.env” = managed `.env`).
- **Expected**: Test/read/write managed keys against the host root `.env`.
- **Classification**: `right`.
- **Root cause**: `createPersonalAgentServer` set `defaultCwd = defaultWorkspacesRoot ?? cwd`, and `bootHost` only passed `defaultWorkspacesRoot`. Env resolution used `.data/team-workspaces/.env` instead of repo `.env`.

## Design

Landed: `bootHost` passes `defaultCwd: rootDir`; `app.ts` no longer falls back to workspaces root; regression note/test in `test/runtime-settings.test.ts`; CHANGELOG.
