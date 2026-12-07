---
id: task-copy-agent-reply
type: task-spec
status: done
title: "Copy a finished agent reply from chat"
parent: module-web
tags: [web, transcript, ui]
---

## Intent

Chat shows each agent reply as markdown, and the only way to take that text away is to select it by hand. A finished reply needs a copy control, matching the icon under the message in the reference screenshot.

## Acceptance

- A finished TaskRun (`completed`, `failed`, `cancelled`, `interrupted`) with non-empty `outputText` shows a copy control under the assistant body.
- Activating it writes that markdown source (the reply text, not tool cards or ask records) to the clipboard, and the control briefly reads「已复制」.
- Open runs (`queued`, `running`, `waiting_human`) and finished runs with an empty body do not show the control.
- If the clipboard is unavailable, the reply stays on screen and the control briefly reads「无法复制」.

## Verification

- `test/unified-task-run-card.test.ts`: finished replies return trimmed markdown; open runs and blank bodies return null.
- Temp instance: the copy control sits under a completed reply, writes that markdown to the clipboard, and shows a compact「已复制」. A chat whose Main tab has 25 finished replies shows 25 controls.
