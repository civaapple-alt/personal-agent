---
id: task-ask-question-transcript-record
type: task-spec
status: done
title: "Answered clarification questions vanish from the transcript"
parent: submodule-server-orchestrator
depends-on: [module-web]
tags: [server, web, ask-user-question, transcript, bug]
---

## Bug

- **Observed**: After answering a 3-question `ask_user_question` round in a repo chat, the transcript showed only the work Main did afterwards. The questions, the user's choices, and the findings Main wrote before asking were all missing.
- **Classification**: `silent` (no spec said whether answered questions or pre-tool reply text persist).
- **Root causes**:
  - TaskRun tool cards were limited to `visualize` / `suggest_next_steps` / `web_search`. Answers existed only in the Pi session.
  - On settle the executor replaced `outputText` with Pi `assistantText`, which is only the last non-empty assistant message, so any text before a tool call was dropped.

## Process note

Code was first written ahead of the design review (workflow red flag). This section records the review held afterwards with the user. The build resumes from the decisions below.

## Decisions (confirmed with user)

- **Display vs summary split**: the transcript (`outputText`) shows every assistant segment. The summary handed to Main for a delegated subagent (`task.settled.summary`, first 1200 chars) keeps using the last assistant segment (the conclusion), because the full text would put early narration in the summary window.
- **Q&A display**: answered rounds appear inline where the question was asked and show only each question and the user's answer, not the other options. Option labels are still stored.

## Design

- The executor records a compact `ask_user_question` card at `tool_execution_end` (questions, option labels, answers; no previews). The store stamps `textOffset` = current `outputText` length. The runtime broadcasts the card over `unified_chat_tool_card` (ACL-scoped by chat/project).
- The web inserts Q&A cards inline by `textOffset` (`splitByAskCards`); other tool cards stay after the body.
- `outputText` keeps the full streamed reply, with `\n\n` emitted between assistant messages so live deltas and stored text stay aligned.
- The executor result adds `summaryText` (last non-empty assistant segment, falling back to the full text). `settleTaskRunWithEvent` accepts `summaryText` and uses it for `task.settled.summary`. Only the delegated-subagent settle passes it.
- Unchanged: the interrupted-run resume briefing (tail of `outputText`, where full text is better) and `unified_chat_settled.finalReply` (not read by the web).

## Acceptance

- Answered questions and the user's answers appear inline in the transcript, live and after reload.
- Text Main wrote before asking remains after the run completes.
- A delegated subagent that writes several segments hands Main only its final segment as the summary.
- Runs that finished before this fix are not backfilled.
