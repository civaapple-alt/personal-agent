---
id: task-taskrun-markdown
type: task-spec
status: done
title: "Render TaskRun assistant replies with MarkdownView"
parent: module-web
depends-on: [task-project-view-chrome]
tags: [web, ux, markdown, unified]
---

## Goal

Stop showing raw Markdown source in the middle chat stream; assistant `TaskRun.outputText` should render via the shared `MarkdownView`.

## Product

- Bug: after left/right chat restyle, `UnifiedTaskRunCard` used `<pre>` + plain token links, so headings/lists/bold appeared as source (`#`, `**`, etc.).
- Same component backs Project Main/@ tabs and personal/repo chats (e.g.「lab 对话」)—one fix covers both.
- Empty / running-with-no-text stays a short muted placeholder; artifact Space chips unchanged.

## Design

- Replace custom `INLINE_TOKEN_RE` / `<pre>` body with `<MarkdownView content={run.outputText} />`.
- Reuse existing `apps/web/src/MarkdownView.tsx` + `markdown.css` (no new dependency).
- Amend `apps/web/SPEC.md` + CHANGELOG; no server/contract change.

## Note

Opened after the code change to restore brainstorming bookkeeping (small behavior change still needs a task-spec, even when the fix is obvious).
