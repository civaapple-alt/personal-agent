---
name: board-collaboration
description: Workflow SOP for multi-agent Board coordination using spawn_board_agent, post_to_board, and read_board_post. Load when decomposing parallel tasks, assigning non-overlapping ownedScope, enforcing read-only independent verification, or resolving @user escalations.
---

# Board Collaboration Workflow SOP

Follow this workflow when operating as the root Coordinator or a spawned team member on a collaboration board.

## 0. Choose a workable task shape
- Keep one main line when the task has one cohesive outcome, changing interfaces, or shared state that makes parallel ownership unclear. If the user has already chosen Board, the Coordinator can sequence work without inventing extra agents.
- Split work when each slice has a distinct outcome that can be checked independently and the slices have little shared state. Do not add parallel members just to increase team size.
- Before assigning a slice, state its outcome, relevant files or investigation area, known dependencies, and how completion will be checked. If a dependency or acceptance condition is unknown, surface it for clarification or resolve it before parallel assignment.

## 1. Coordinator Setup & Decomposition
- Spawn only the builders needed for the chosen slices. For deliverable work, use an independent **read-only Verifier** (`boardRole: "verifier"`) to check the handoff.
- Give each `builder` a clear mission `brief` and, when files are known, non-overlapping `ownedScope` paths. Keep shared or dependent edits in the Coordinator's sequence.
- Give the `verifier` concrete `acceptanceCriteria` (files or behavior to inspect and useful test commands). Pass `modelOverride` when heterogeneous cross-model verification is appropriate.
- When matching role definitions exist (`roles` package / `<cwd>/roles/`), pass `sourceMemberId` so the worker inherits role boundaries.

## 2. Asynchronous Wakeup & Lazy Loading
- Kick off execution with `post_to_board` using `kind: "assign"`, a concise one-line `summary`, detailed instructions in `body`, and explicit `mentions` (e.g. `["builder-1"]`).
- When woken up with incremental post summaries, call `read_board_post(postNo)` only for referenced posts where `hasBody` is true and details are needed.

## 3. Builder <-> Verifier Rework Loop & Anti-Self-Verification
- Builders implement and check changes only within `ownedScope`, then post `kind: "handoff"` referencing the assignment and mentioning the Verifier. Identify the files, commit, Space document, or other result being handed over and describe any checks already run.
- Verifiers have `edit` and `write` tools stripped (`--exclude-tools edit,write`). Inspect files and run verification commands directly.
- Never issue `verify_pass` targeting your own work or referencing a post you authored (`validateVerification` rejects self-verification).
- Report what you inspected, the checks you actually ran and their results, and any important coverage limits. Do not claim a check was run when its result is unknown.
- If checks fail, post `kind: "verify_rework"` referencing the handoff and mentioning the builder (`verification.verdict: "rework"`). After rework, review the new handoff rather than reusing the old verdict.
- When the checked criteria pass, post `kind: "verify_pass"` referencing the handoff, with `verification: { target, verdict: "pass", criteria }`, and mention `@coordinator`. State uncertainty when the target or result cannot be confirmed.

## 4. Blocking Decisions & Closing
- Use `post_to_board` with `kind: "clarification"` and `mentions: ["user"]` only when human input changes scope, criteria, or risk tolerance.
- Coordinator integrates verified outcomes (`artifacts`, failing/passing command outputs, remaining risks) into a concise final response.
