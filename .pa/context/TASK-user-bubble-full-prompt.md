---
id: task-user-bubble-full-prompt
type: task-spec
status: done
title: "User bubble shows the full prompt with Space references as chips"
parent: module-web
tags: [web, server, storage, unified, space]
---

## Intent

The user bubble on a run shows `run.title`, which the server cuts to the first 80 characters of the prompt. With Space references appended by the composer, the bubble ended mid-reference (`- backend submodu`) and showed the raw reference block.

## Confirmed decisions

- Store the full user prompt on the TaskRun: additive column `task_runs.prompt_text TEXT NOT NULL DEFAULT ''`, DTO `promptText?` (empty → omitted). Set for user-triggered runs (`user_main` first round, `user_direct_subagent`); `title` stays the 80-char summary for lists.
- `unified_chat_started` also carries `promptText`, so the live placeholder bubble is complete before reload.
- The web bubble shows `promptText` (fallback `title` for old runs). The composer's reference block (`composePromptWithSpaceDocs` format) is parsed back into doc chips; a chip opens the doc in the right pane when the doc is in the current Space index, otherwise it is shown inert.

## Acceptance

- Round trip: composed prompt → split back into body + refs (unit test).
- Run store persists and returns `promptText`; migration adds the column to existing DBs.
- Bubble shows full text + chips on a temp instance.
- `npm run check`, `npm test`, `npm run build`, `check:docs`.

## Verification

- `test/space-doc-refs.test.ts`: compose → split round trip, malformed block left intact; `promptText` persisted on both the unified and personal-agent DBs (absent when empty).
- Temp instance (DB copy): the migration added `prompt_text`; with it filled for the screenshot's run, the bubble shows「这个是之前 分配的 scout总结的文档」plus a「backend submodule-design 边界侦察报告」chip that opens the doc in the right pane.
- Found during verification: repo-chat `reload()` cleared the Space doc index (`setSpaceDocs([])`), racing the index hook, so chips could render inert; removed.
- Runs created before this change keep the truncated title.
