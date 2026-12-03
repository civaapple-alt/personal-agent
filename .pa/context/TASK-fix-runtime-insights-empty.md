---
id: task-fix-runtime-insights-empty
type: task-spec
status: done
title: "Fix Settings → 运行洞察 empty scan + broken open navigation"
parent: module-server
depends-on: []
tags: [server, web, insights, regression]
---

## Bug

1. **Empty report**: Settings → 运行洞察 always showed 分析会话 = 0.
   - Cause: `GET /api/runtime/insights` stubbed to `buildSessionInsightsReport([])` after P-1005 teardown.
   - Specs already required ACL-scoped Pi `.jsonl` scan (`right`).
2. **Open 403**:「打开事项」navigated with **chatId as projectId** → `无权访问该 Project` /「轻量仓库对话」shell.
   - Cause: restored sources set `matterId: chatId` while Settings `onOpenMatter` expects Project id.

## Fix (landed)

- Rebuild sources from `task_runs.pi_session_file` (`UnifiedRunStore.listRecentPiSessionFiles`) with Project membership / loopback ACL; solo disk fallback under `.data/unified-sessions`.
- Wire `matterId` = **projectId**, `chatId` = unified chat id; UI opens `#/projects/:id` or `#/repo-chats/:id`.
- Tests: `test/session-insights.test.ts` expects non-empty HTTP report when a TaskRun session exists.
- CHANGELOG updated.
