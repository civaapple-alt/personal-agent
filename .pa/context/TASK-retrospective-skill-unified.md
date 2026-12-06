---
id: task-retrospective-skill-unified
type: task-spec
status: done
title: "Rewrite pa-matter-retrospective for the unified Project / Chat / TaskRun model"
parent: module-web
tags: [skills, retrospective, tooling]
---

## Intent

`.agents/skills/pa-matter-retrospective` still targets the matter model removed in `82d1bbf1` (0.10.1 single-track): `inspect-matter.mjs` fails with `no such table: matters`, `board-evidence.mjs` calls deleted `/api/matters/*` routes, and SKILL.md describes Solo/Lead/Board modes and `session-insights --matter`, none of which exist.

## Confirmed decisions

- Keep the skill directory name (stable entry from AGENTS.md); retitle it to 对话与架构复盘 and keep sections 2–4 (method) with current concepts: Project (Main + named subagents, board, events), repo chats (Main + lightweight subagents sharing the chat), TaskRun trigger sources, DialogBroker, Space handoff.
- Replace both scripts with one read-only `scripts/inspect-chat.mjs`:
  - Target: workbench URL (`#/repo-chats/<chatId>`, `#/projects/<projectId>`) or bare `chat_*` / `proj_*` id; `--recent [N]` lists recent chats.
  - Sources: HTTP by default (`/api/chats/:id/runs`, `/api/projects/:id/board`, `/api/projects/:id/runs`, `/api/runtime`), `PA_TOKEN` or `PA_EMAIL`/`PA_PASSWORD` (temporary session, logged out); `--source db` reads SQLite read-only (`chats`, `task_runs`, `projects`, `unified_board_members`, `project_events`); `--local-db` allows DB enrichment (project events) and fallback only when the server is unreachable, never on HTTP errors.
  - Report: container and workspace, chats, board members, run timeline (time, instance, trigger, status, duration, model, prompt/output previews, tool names, artifacts, errors, parent run), project events (DB only), pending dialogs, explicit evidence gaps.
  - `--sessions` parses each run's `pi_session_file` (read-only); `--insights` runs `session-insights.mjs --chat <id>`; `--full`, `--json`.
- Update the AccountView token hint to the new script and URL shape.

## Acceptance

- `test/inspect-chat.test.ts`: against an in-memory-built temp SQLite file, `--source db` reports a personal chat with a delegated subagent run and a project with events; `--recent` lists both; unknown id errors cleanly.
- Real read-only run against a copy of `.data` for the lab repo chat.

## Verification

- `test/inspect-chat.test.ts`: URL/id parsing, repo chat with delegated run (parent, duration), project events, `--recent`, CLI markdown and unknown-id exit code.
- Read-only runs: DB copy of `.data` (lab repo chat 29 runs; lab Project 4 runs + 2 events; `--sessions --insights`), and HTTP against the local 4310 instance (repo chat, Project with `--local-db`, `--recent`).
- Found while verifying: host restart sets `wakeup_suppressed = 1` on every event, consumed or not, so the flag cannot show whether a settlement woke Main; SKILL.md says so.
