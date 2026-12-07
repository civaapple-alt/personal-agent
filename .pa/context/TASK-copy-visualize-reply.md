---
id: task-copy-visualize-reply
type: task-spec
status: done
title: "Copy visualize diagrams and comparisons with the reply"
parent: module-web
tags: [web, transcript, ui]
---

## Bug

Observed: the reply copy control writes only `outputText`. A visualize flowchart and a comparison card live in tool-card args, so the clipboard misses the figure and the option list. The control also sat between the prose and those cards.

Expected: copying a finished reply includes the Mermaid source and the comparison (title, description, pros, cons), and the control sits after that content.

## Classification

`wrong` — `module-web` said the clipboard was `outputText` and excluded tool cards. Diagrams and comparisons are the reply the user is reading.

## Acceptance

- A finished reply's copy payload is the prose, then each visualize diagram as a Mermaid fence and each comparison as markdown.
- Suggestions, web-search links, and ask records stay out of the payload.
- The control is after the visualize cards.
- An open run still has no control.

## Verification

- `test/unified-task-run-card.test.ts` covers the Mermaid fence, comparison markdown, and the exclusion of suggestion cards.
- On the visualize chat, copying the flowchart reply writes the prose plus the `graph TB` source; copying the comparison reply writes the three options and stops before the suggestion chip.
