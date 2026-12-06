---
id: task-time-hints-and-hover-actions
type: task-spec
status: done
title: "Sidebar hover actions, chat recency, prompt time and run duration"
parent: module-web
tags: [web, sidebar, transcript, ui]
---

## Intent

The sidebar shows every row action (`+`, edit, archive) permanently, which is noisy, and gives no sense of how recent each chat is. In the transcript, user prompts carry no time and finished runs show no duration.

## Confirmed decisions

- Sidebar row actions (section `+`, repo `+`, project edit/archive, chat archive) are hidden until the row is hovered or focused within; devices without hover keep them visible.
- Each repo chat row ends with an always-visible compact age of its latest activity (`刚刚`, `40m`, `5h`, `3d`, `2w`); the archive button appears next to it on hover and takes no space while hidden, so the age stays flush right.
- Latest activity is `ChatDto.lastActivityAt`: the newest `task_runs.created_at` of the chat, falling back to `updated_at`, computed in the personal chat list query (new index `task_runs(chat_id, created_at)`).
- Hovering a user prompt bubble reveals its send time below it (`5m前`, from `run.createdAt`); pending bubbles have none.
- Runs that have ended (`startedAt` and `endedAt` set) show their duration in the header as `1h 2m 3s` / `2m 3s` / `45s`.

## Acceptance

- Unit tests for the compact age and duration formatters.
- Repo test: `lastActivityAt` follows the newest run and falls back to `updatedAt`.
- Temp-instance browser check of the sidebar, bubble hover and run header.

## Verification

- `test/time-hints.test.ts`: compact age steps, run duration formats, `lastActivityAt` from the newest run with `updatedAt` fallback.
- Temp instance (copied DB): chat rows show 3d / 36m / 3d flush right, archive appears on row hover; bubble hover shows 「37m前」; run headers show 「用时 16s」/「用时 30s」.
