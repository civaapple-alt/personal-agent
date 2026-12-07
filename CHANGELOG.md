# Changelog

All notable changes to Personal Agent are documented in this file.

## [Unreleased]

## [0.10.8] - 2026-12-08

See the [0.10.8 release guide](docs/releases/v0.10.8.md) for executable invariant gates, the `check:agent-text` anti-bloat gate, dead-code removal, and minimal living documentation.

- `package:release` runs `npm run check` on the archived snapshot before building, so a format or type error fails the local package gate.
- Add executable invariant tests in `test/unified/agent-invariants.test.ts` enforcing active Main turn `409` rejection (no Main steering), subagent isolation from `workflow`/`ask_user_question`/write `spec_*` tools, and rejection of wildcard/delegation tools in workspace `.agent.md` files.
- Add `npm run check:agent-text` (`scripts/check-agent-text-budget.mjs`) to `npm run check`, enforcing byte/line budgets on `AGENTS.md` (`<= 1500B`), `architecture.md` (`<= 120L`), `pi-compatibility.md` (`<= 80L`), `docs/reference/ui-design-system.md` (`<= 80L`), and `docs/reference/database-schema.md` (`<= 80L`), and blocking tracked dev-only prose creep (`.pa/context/*.md`, `**/SPEC.md`, `.agents/skills/**/*.md`/symlinks, and retired `docs/{proposed,validation,history,concepts}/`).
- Prune unreferenced dev-facing prose, historical archives, stub subdirectory READMEs, and the unused `packages/server/src/extensions/workbench-help/catalog.ts` + `docs/reference/workbench-quick-reference*.md`; retain all shipped runtime assets (`pa-extensions/`, `pi-extensions/`, `.pa/agents/`) and executable scripts (`inspect-chat.mjs`).

## [0.10.7] - 2026-12-07

See the [0.10.7 release guide](docs/releases/v0.10.7.md) for the local market, per-call plugin roles, workspace and shipped profiles, English profile text, subagent tab assignment, and artifact chips.

- Builtin profiles `scout`, `planner`, `worker`, and `reviewer`, and the shipped profiles `flash-worker`, `test-writer`, `doc-writer`, and `security-auditor`, use English descriptions and system prompts. Reopening the database refreshes the builtin description and system prompt, and leaves tools, organization model overrides, and custom profiles unchanged.

- Loading a workspace reads `*.agent.md` profiles from `.pi/agents` and `.pa/agents`. The running Personal Agent repository ships `flash-worker`, `test-writer`, `doc-writer`, and `security-auditor`, available in every chat. `security-auditor` reports traced vulnerabilities and has no edit or write tool. Files from another workspace are available only in chats bound to that workspace. A stored profile with the same name wins and is not overwritten.

- Self-reported deliverables show a Space document as its owning agent and document title, with the update time. The model's "Space copy" wording is not shown. Workspace files are listed separately by filename.

- Main and subagent tabs show a pulsing dot while that agent is queued or running. A subagent tab shows the one-line role description and the full assigned task above the reply, each collapsed to three lines until expanded. New dispatches store both. Older dispatches recover the task from the Pi session's first user message.

- Selecting a skill with `/skill:<name>` lists the names and one-line descriptions of the subagents in that added plugin for the current Main turn. The role text stays on disk until dispatch. A saved profile with the same name is marked as already taken. Ordinary messages do not include the list.

- An added market plugin's `agents/*.md` can be dispatched by name with `invoke_subagent`. The call supplies that run's Pi tools and task text. The role is not saved as an AgentProfile. A saved profile with the same name wins. When two added plugins share a name, the earlier copy is used and the later plugin's detail marks the name as taken. Cancelling the plugin removes the role. Packages registered with `pi install` are not dispatched this way.

- A local plugin or skill directory can be installed for the whole workbench. Pi packages go through `pi install` and keep their original path. Skill folders and Claude plugin commands or agents are copied into the Pi user skill directory, so later edits to the source directory do not change the installed skills.
- Adding a market item whose directory is itself a skill copies that directory. A root `SKILL.md` is the skill, so Add no longer reports that the plugin has nothing to enable.
- A plugin detail page names the market it belongs to above the plugin title. A package opened from the personal list is labeled 个人.
- An added market plugin can be cancelled. Cancel deletes that plugin's copy and leaves the source directory in place. Packages registered with `pi install` stay labeled 已添加.
- Customizations opens a market browser instead of the skill file browser. A local directory is registered as a market, and each plugin stays off until it is added. Opening a plugin shows its skills, subagents, MCP, rules, and commands. Market, management, and plugin detail pages are hash URLs, so the browser back button returns to the previous page. There is no remote marketplace.

- Customizations is a categorized installed list (plugins, skills, subagents, slash commands) grouped by source. Plugins are every `pi list` User package, so git packages such as `pstack` show up next to `pi-web-access`. Collaborators still do not see the operator's other install paths.

- The Repositories header `+` opens the existing workspace registration dialog. Each workspace row still has its own New Chat `+`.

- Repo chat rows keep their height when the archive action appears: the button overlays the activity age instead of expanding the row.

- Finished agent replies in chat can be copied: a control at the end of the reply writes the markdown to the clipboard and briefly shows「已复制」. The payload includes the prose plus any visualize diagram (Mermaid source) and comparison card from that turn. The control appears once the run has ended.

- Document that a running Main turn cannot be steered. Steering stays on a Project subagent's own tab. Sending on Main while that turn is active returns 409; abort stops the whole turn, including running subagents.

## [0.10.6] - 2026-12-07

See the [0.10.6 release guide](docs/releases/v0.10.6.md) for repo-chat subagent hand-back, full prompt and reply retention, a quieter transcript and sidebar, the wakeup-suppression fix, and the retrospective and workflow skill updates.

- `inspect-chat.mjs` marks host-woken「汇总子代理结果」Main rounds as `user_main (aggregation wake-up)` (`aggregationWake` in `--json`), so retrospectives no longer read them as user messages.

- Repository proposals are layered as the durable in-repo planner above task-specs: `pa-brainstorming` (shipped) plans staged multi-module initiatives in the workspace's own planning convention and builds slices of an approved plan without re-asking its settled decisions; in this repository, `AGENTS.md` sends proposal work to the repo-local `proposal-design` / `proposal-scoped-execution`, which now open a linked task-spec per code slice, amend `SPEC.md`, and keep only stage status and evidence in the proposal.

- Host restart (and project-wide Stop suppression) now marks only unconsumed project events as `wakeup_suppressed`; previously every event, including ones Main had already consumed, was flagged on each restart, so the flag could not show whether a settlement woke Main. Events flagged by earlier restarts are left unchanged.

- Rewrite the `pa-matter-retrospective` Skill for the single-track model: the matter-era `inspect-matter.mjs` / `board-evidence.mjs` (broken since 0.10.1, `no such table: matters`) are replaced by a read-only `inspect-chat.mjs` that reports a repo chat or Project (chats, board members, run timeline with trigger source, duration, model, tools and artifacts, project events, pending dialogs, evidence gaps) over HTTP or SQLite, with `--sessions`, `--insights` and `--recent`; SKILL.md now uses Main / subagent / TaskRun concepts, and the Account page token hint points to the new script.

- Less clutter above the composer: the collapsed Agents strip is a left-aligned「Agents N」pill, a collapsed question card shrinks to a left「问题」pill (heading in the tooltip), and question cards now float above the Agents strip instead of covering it.

- Quieter sidebar with time hints: row actions (`+`, edit, archive) appear only on hover or focus (always shown on touch), repo chat rows end with a compact age of their latest activity (`ChatDto.lastActivityAt`, newest TaskRun time, new `task_runs(chat_id, created_at)` index); user bubbles reveal their send time on hover and finished runs show their duration (`用时 1h 2m 3s`).

- Specs pane shows a real hierarchy tree: one-line rows with chevrons, per-type icons and truncated titles (status only when not active, path/tags in the tooltip); goal and architecture expanded by default with modules collapsed, task-specs folded into a collapsed「任务 N」group under their parent, search keeps matching nodes plus their ancestors, and expansion is kept when returning from a spec detail.

- User bubbles show the full prompt: TaskRuns store `promptText` (new `task_runs.prompt_text` column, also sent on `unified_chat_started`) instead of relying on the 80-char title, and the composer's Space reference block renders as clickable doc chips. Repo chats no longer wipe the Space doc index on reload, so artifact and reference chips resolve reliably.

- Refocus the right-pane Spaces list: this chat's outputs pinned on top, the rest grouped by owner (collapsible, newest first), one-line rows with relative time, a search box + 全部/文档/成果 switch instead of owner pills, and「加入对话」as a hover `+`.

- Subagent tabs open on demand in both Project and repo chats: historical subagents stay closed, newly started ones open automatically, tabs can be closed (×), and the Agents strip above the composer (now also in repo chats) opens any subagent's tab; it shows compact chips (name + status dot, running first, capped at ~2 rows) with a running count.

- Repo-chat subagent tabs no longer show prompts sent on Main (pending bubbles are scoped to the sending tab), and lightweight specialists are no longer equipped with `suggest_next_steps`.

- Split the five production files at 800+ lines by responsibility with no behavior change, moving code out in whole blocks: `UnifiedProjectView.tsx` 994 → 696 (header/agent tabs, transcript, Agents strip, invite and live-sync hooks, workspace helpers), `unified-runtime.ts` 970 → 569 (`runtime-broadcast.ts`, `personal-chat-turns.ts`), `unified-runner.ts` 926 → 600 (`unified-pi-config.ts`, `unified-turn-types.ts`, re-exported), `run-state.ts` 924 → 743 (`run-state-rows.ts`), and `session-insights.ts` 814 → 440 (`session-insights-parser.ts`).

- Keep answered `ask_user_question` rounds in the transcript: the server records a compact Q&A card (questions, option labels, the user's answers) the moment the tool finishes and pushes it over the new `unified_chat_tool_card` SSE event; the web inserts it inline where the question was asked, showing each question with the user's answer.

- Simplify the ask_user_question card to options + an inline「其他」input + per-question「跳过此题」(Discuss / Chat / whole-batch 取消 hidden); the extension gains a reserved `Skip` choice.
- Add「加入对话」on Spaces list rows: the doc becomes a removable composer chip and is sent as a `read_space` pointer (pageId + path), not inlined content.
- Fix Space artifact chips doing nothing in repo chats: load the workspace Space index and open the right pane for personal chats.
- Fix lightweight subagents in repo/personal chats never reporting back: Main said it would wait for the result, but the specialist ran fire-and-forget and the turn ended. The chat turn now stays active until that round's specialists settle, then wakes a「汇总子代理结果」Main round with the same Space-first handoff prompt as Project mode (Stop / failure skip it).
- Fix the user's prompt bubble only appearing after the turn finished: the web shows the sent prompt immediately and hands the bubble over to the run card once it arrives (`unified_chat_started` now carries the run `title` / `triggerSource`); prompts steered into a running subagent show as「已投递纠偏」for the session.
- Fix TaskRun reply text being cut down to the last assistant message on settle, which dropped everything Main wrote before a tool call (e.g. the findings shown before a clarification). `outputText` now keeps the full streamed reply with blank lines between assistant messages, while a delegated subagent's `task.settled` summary for Main still uses its concluding segment.

- Dock pending DialogBroker cards (e.g. `ask_user_question`) on top of the composer at composer width, floating over the transcript without reflowing it (max ~45vh, internal scroll), with a per-card collapse/expand toggle to peek at the reply underneath; keep the transcript pinned to the latest turn on open and while at the bottom; render dialog previews as Markdown and wrap long select options inside the card.

## [0.10.5] - 2026-12-03

See the [0.10.5 release guide](docs/releases/v0.10.5.md) for workbench polish, scratch New Chat, Customizations/slash UX, and workflow pacing updates.

- Capture human–agent pace matching in `pa-asking-clarifications` (signal → ask/execute density) and soften `proposal-scoped-execution` so full-stage grind yields to low-bandwidth cues or a narrower reviewable slice.

- Document a Light polish scale-down in `pa-brainstorming` / `pa-choosing-a-workflow` (short task-spec, skip interview when acceptance is already clear) and record the Settings-vs-Customizations/Composer “one deep surface” ownership rule in web Spec and goals.

- Tighten the left sidebar: Title Case section labels, icon-only Create/Archive/Settings actions, denser spacing, and less bilingual chrome (aligned with compact IDE nav patterns).

- Restore a boot-registered scratch workspace「临时问答」(`PA_DEFAULT_WORKSPACE_DIR` or `~/.pa/workspaces/default`) and let landing New Chat pick the workspace in Composer (defaulting to scratch); sent personal chats and Project chats keep a read-only anchor; sidebar Repositories reloads when the active chat changes, pins scratch first, and no longer truncates to six workspaces.

- Simplify Customizations to Agent Profiles, `pi install` packages (`sourceKind=pi_package`), and Composer `/` commands sectioned by `skill` / `extension` / `prompt` (full `get_commands`, including `/skill:…`, with per-row copy and Settings-aligned origin badges such as `Pi 包 · pstack`); Composer `/` autocomplete uses the same origin labels when `filePath` is present, lists the full command set on bare `/` (no 12-item truncation), and scrolls the keyboard-highlighted option into view; keep「技能浏览」jump and drop the in-page Skills list, MCP block, and PA host-extension dump.

- Allow non-Project repo chats to dispatch lightweight AgentProfile specialists (view-only tabs, no follow-up); workspace Space `agents/<instance>/` handoff; read-only Specs via `GET /api/workspaces/:id/specs`.

- Restore Settings → 运行洞察 scanning of real Pi `.jsonl` sessions from unified `task_runs.pi_session_file` (with project ACL), instead of always returning an empty stub report;「打开」uses Project id or repo-chat id (not chat-as-project).

- Fix Insights「打开事项」navigating with a chat id as `projectId` (403 无权访问该 Project).

- Regroup Settings → Skills by origin (platform `.data/skills`, per-repo workspace skills, PA bundled `--skill`, `pi list` packages with short/full ids, host-user `~/.agents` / `~/.pi/agent/skills`); drop per-section「全部」aggregate nav rows.

- Fix web-search credential lookup: host `defaultCwd` no longer falls back to `team-workspaces`, so Settings「测试搜索」reads `DEEPSEEK_API_KEY` / peers from the repo-root `.env` again.

- Collapse the settings-shell icon rail to a single「设置」control (plus return / optional admin) instead of one icon per settings submenu.

- Show immediate hover labels on the collapsed sidebar icon rail (e.g.「新建对话」) instead of relying only on the delayed native `title` tooltip.

- Fix Spaces「新建资料」crashing when unified bootstrap omits `matters` (`bootstrap?.matters?.length` in the editor form).

- Render TaskRun assistant replies with `MarkdownView` (headings, lists, bold, code) instead of raw `<pre>` text in the middle chat stream.

- Restore Project header expand/collapse for the right pane (drop the Spaces label), make `+` open a blank starter tab with in-pane shortcuts, and restyle the middle TaskRun stream as left/right chat messages.

- Polish sidebar chrome: English “Spaces” label, full “Personal Agent” brand without truncation, and SVG expand/collapse icons with clearer header layout.

- Prefer Space handoff for substantive subagent deliverables: wakeup prompts lead with `space_doc` pointers, Main short-adopts or rewrites under `main/`, and aggregation cards surface clickable Space chips (adopt copies batch docs; rewrite keeps only Main’s).

- Rewrite Agent 底座「运行边界」as a plain personal vs team comparison (current edition highlighted), without single-track / CLI-flag jargon.

- Cull Settings → Runtime config to everyday-useful keys (port/host, DB, Pi resource policy, auth, session dir, plus any overrides); drop RPC/path/orchestrator dump and section filters.

- Simplify Settings → Extensions into a compact expandable list: one status badge per row, tools always visible, paths/scope behind expand, and filter-tab counts only.

- Make Repositories workspace `+` open a draft New Chat bound to that workspace (create on first send), and autofocus the composer so empty sidebar rows are no longer created eagerly.

- Restore a session-level Main model picker on the unified composer: persist `ChatDto.modelSelection` on Main chats, feed it into Main `TaskRun.requestedModel`, and hide the control on subagent tabs.

- Ensure `.data/team-workspaces` exists on host boot so Admin model pickers can load the Pi catalog (`GET /api/models` no longer fails with a misleading spawn ENOENT when the default workspaces root is missing).

- Replace the sidebar settings popup with a settings shell: clicking 设置 swaps the left rail for persistent nav (Spaces, Workspaces, Organizations, split runtime sections, Admin), drops Settings page Tabs /「全部」, and returns to the workbench via「返回工作台」.

- Restore logical archive/restore for Projects and personal Repositories chats: sidebar lists only open items, row actions archive with confirm, and Settings → 已归档 restores them via `PATCH` status updates.

- Simplify the sidebar Customizations label, open Create/Edit Project in a modal with rename and existing-workspace binding, strengthen Repositories nesting, and wire `project_workspaces` through contracts and project APIs (Main chat follows the first bound workspace).

- Track `.pa/context/` task-specs in this repository; `prepare-context` / `spec_create` enter tracking mode when those paths are already indexed and no longer re-append `/context/` to `.pa/.gitignore`.

## [0.10.4] - 2026-12-03

See the [0.10.4 release guide](docs/releases/v0.10.4.md) for cross-agent Spec workflows, Pi resource scope, reviewer reporting, and workbench changes.

- Prepare task-spec exclusion in workspace-local `.pa/.gitignore`, preserving existing rules and avoiding writes to Git metadata.

- Adapt workflow Skills for Codex and native Pi, including project discovery links, Spec tool fallbacks and task-spec Git exclusion preparation (P-1013 S2).

- Add an agent-neutral Spec navigation entry and a read-only CLI backed by the existing spec-graph core (P-1013 S1).

- Keep Main and subagent composer drafts separate when switching tabs, including suggested next steps.

- Restore configured web search and enable optional diagrams, comparisons, and draft-only next-step suggestions in Main and subagent run records.

- Apply Pi user-resource policy to unified execution and native discovery, while preserving explicitly mounted Skills and trusted project context; scope command discovery and execution to authorized workspaces.

- Align runtime and workbench capability descriptions with actual extension loading and background-command concurrency; document legacy Space upgrade, backups, and the verified Pi resource-isolation gap.

- Refine reviewer responsibilities and reports; use English built-in Agent prompts and refresh existing built-in profiles. Retire unreliable automatic review labels while preserving historical metadata and reports.

- Retire per-Skill script trust controls and the unused `propose_skill` extension. Browse Skills through `/api/skills`; use the `pa-capturing-skills` workflow to propose evidence-backed creation or updates. Preserve the legacy policy table without using it.
- Complete P-1012 S1 question-tool migration: use ThinkRail's portable `ask_user_question` in Main Pi sessions, retire the old `human-question` extension, and retain historical `request_clarification` display compatibility.
- Allow users to cancel pending Pi dialogs in the workbench (P-1012 S1, partial).
- Move `grill-me` into an independently discoverable portable Skill directory, separate from the question extension (P-1012 S1, partial).

## [0.10.3] - 2026-12-02

See the [0.10.3 release guide](docs/releases/v0.10.3.md) for P-1010 three-pane workbench, SQLite pub-sub delegation, gitless Spaces, `background_command`, and `grill-me` portable skill highlights.

- Add portable `grill-me` interview skill to `pi-extensions/human-question/skills/grill-me/SKILL.md`.
- Fix `appendTaskRunArtifacts` in `packages/server/src/orchestrator/unified/run-state.ts` to deduplicate repeated `space_doc` artifacts in place by `docId` (preventing duplicate chips when both `save_space_page` auto-linking and explicit `report_artifacts` fire), and record real-LLM verification evidence for P-1010 (`kimi-coding/kimi-for-coding`) in [docs/validation/p-1010-live-verification.md](docs/validation/p-1010-live-verification.md).
- Complete [P-1010](docs/proposed/p-1010.md) Slice S4: add session-scoped `BackgroundCommandService` (`start` / `list` / `output` / `stop`, bounded in-memory tail buffer, process-group `dispose` on stop and server shutdown, `command.settled` event publication to `project_events`, explicitly outside `workspace-write-queue`), expose `background_command` in `pi-extensions/unified-board` strictly when `bash` is in the agent's `--tools` allowlist, add `/api/projects/:id/background-commands*` routes and right-pane collapsible background commands panel, add explicit interrupted `TaskRun` resume with briefing (`POST /api/projects/:id/runs/:runId/resume` + UI action with `viewer` ACL gating), and sync all living reference docs (`space-model.md`, `domain-model.md`, `runtime-collaboration.md`, `workbench-quick-reference.md`) and module specs.
- Complete [P-1010](docs/proposed/p-1010.md) Slice S3: retire the right-pane Board arrow post feed (`公告板动态`) and replace it with `UnifiedTaskActivityPane` grouping `TaskRun` records by status (`进行中` / `排队中` / `已完成` / `异常 / 中断`) with `@instanceName` jump links and clickable Space artifact chips; align the middle pane via `UnifiedTaskRunCard` and `UnifiedComposerDock` (Agent Tab read-only/writable tool boundary summary, composer bottom `WorkspaceFolder`/branch/multi-repo anchor, inline `@agent` & Space document live links, self-reported artifact summary card, and `ReviewEvidence` bar); add expandable subagent lists under sidebar Projects (`SidebarContainersSection`); and verify end-to-end with Playwright E2E coverage.
- Complete [P-1010](docs/proposed/p-1010.md) Slice S2 & Spec Sync: add SQLite pub-sub event bus (`project_events` & `project_event_offsets`, 27 tables total) with strict star routing (`subagent -> main`), idempotent consumer cursors, batched `main` wakeup, Stop suppression, and restart non-auto-wakeup; replace `board_add`/`board_post` with `define_subagent`, pure-async `invoke_subagent` (immediate `taskRunId` return + FIFO `SubagentScheduler`), and `report_artifacts` (`task_runs.title`/`trigger_source`/`artifacts_json`); enable zero-mode-switch subagent tab direct messaging via Pi RPC `steer` with race-safe `user_direct_subagent` fallback; update workflow & collaboration skills and top-down durable repository specs (`goal-and-requirements.md`, `architecture.md`, and affected `SPEC.md` files).
- Complete [P-1010](docs/proposed/p-1010.md) Slice S1: enforce strict project `viewer` read-only gating across HTTP routes and `UnifiedProjectView` (`myRole` / `canExecute`), add `Project.groupName` with `PATCH /api/projects/:id`, replace Git-backed Spaces with gitless directory-isolated `SpaceFileStore` (`spaces/<projectId>/<owner>/{docs,artifacts}/` ownership boundaries, symlink escape rejection, per-owner serial write queue), and deliver the three-pane workbench shell (collapsible `232px` left sidebar with project groups, draggable-width multi-tab right review pane).

## [0.10.2] - 2026-12-02

See the [0.10.2 release guide](docs/releases/v0.10.2.md) for P-1008 Specs-as-First-Class highlights and zero-migration `0.10.1` compatibility notes.

- Calibrate PA's own 17-node Spec graph per `pa-writing-specs`: sync `goal-and-requirements.md` and `architecture.md` with P-1008 capabilities and `board_add`/`board_post`, remove roadmap phrasing from Non-goals, deduplicate sibling dependency edges from `packages/server/src/{orchestrator,server}/SPEC.md` into parent `packages/server/SPEC.md`, and add concise decision/trade-off rationale across core module specs.
- Complete [P-1008](docs/proposed/p-1008.md) Slice S3: add read-only Spec Graph wire contracts (`SpecGraphNodeDto`, `SpecGraphResponseDto`, `SpecDocumentDto`) in `@pa/contracts`, add read-only `GET /api/projects/:id/specs` and `GET /api/projects/:id/specs/:specId` routes (backed by `pi-extensions/spec-graph/core` with strict project + workspace ACL enforcement and zero disk write routes), add the pure read-only right-pane `Specs` tab (`UnifiedSpecsPane`) alongside Board and Spaces with hierarchical tree rendering, keyword search, Markdown preview, `specRefreshToken` + manual refresh, unbound-workspace empty state, and one-click `/skill:pa-setting-up-a-project` cold-start trigger, plus offline API integration tests and Playwright browser E2E coverage.
- Complete [P-1008](docs/proposed/p-1008.md) Slice S2: upgrade `pa-extensions/workflow/pi/index.ts` to a 3-line byte-stable `pa-workflow` named section via in-place `event.systemPromptOptions.sections` mutation (strictly mounted for `role === "main"` only, never for `subagent`, with post-compaction `SKILL.md` re-read fallback), establish the 11-skill + 2-sibling-doc three-role workflow family (`pa-choosing-a-workflow`, `pa-setting-up-a-project`, `pa-starting-a-new-project`, `pa-importing-a-codebase`, `pa-brainstorming` with `fixing-a-bug.md` & `amending-specs.md`, refactored `pa-team-collaboration` / `pa-space-deliverables` / `pa-trust-capture`, and concept skills `pa-writing-specs` / `pa-asking-clarifications` / `pa-external-repo-evidence`), add `test/workflow-extension.test.ts`, and verify 3 real `pi 1.7.0` routing smoke scenarios (plain QA bypass, behavior-change route into brainstorming + `spec_create`, and subagent isolation).
- Complete [P-1008](docs/proposed/p-1008.md) Slice S1: add portable zero-host-dependency `pi-extensions/spec-graph` (`core/` revalidate-on-read `SpecIndex` with NFC total order, external AI dir ignores, `.pa/context/` auto `.git/info/exclude`, lossless frontmatter updates, BM25F/RRF `searchSpecs`, `grepSpecs`, `sliceGraph`, `validateSpecs`, `projectHasSpecs`; 8 `spec_*` tools; read/write-adaptive `pi-spec-graph` named `systemPromptOptions.sections` hook; and `skills/spec-graph/SKILL.md`), wire layered `main` (8 tools) / read-only & `subagent` (5 read-only tools) / unbound-workspace (0 tools) assembly into `orchestrator/unified/`, add `npm run check:pi-packages` verifying purity and vanilla `pi` RPC loadability across all 5 portable `pi-extensions/*`, and reuse `spec-graph/core` inside `scripts/check-docs.mjs`.
- Complete [P-1007](docs/proposed/archived/p-1007.md) Slice S1: establish Spec-first living documentation with `pi-spec-graph`-compatible root specs (`goal-and-requirements.md`, `architecture.md`, `pi-compatibility.md`) and 14 fractal module `SPEC.md` files, add `docs/reference/domain-model.md`, rewrite all living reference/onboarding/ops guides for `0.10.x` unified runtime while archiving obsolete `0.9.x` concept docs to `docs/history/`, and add Spec graph integrity + living-doc anti-drift gates to `scripts/check-docs.mjs`.

## [0.10.1] - 2026-12-02

See the [0.10.1 release guide](docs/releases/v0.10.1.md) for single-track teardown highlights and fail-closed `user_version = 1001` database notes.

- Complete [P-1005](docs/proposed/p-1005.md) Stage S4: physically remove all `0.9.x` legacy runtime (`TeamOrchestrator`, `orchestrator/{architect,execution,rsi}`, `packages/server/src/roles/`, `matters` / `team` / `role-design` routes & repos), drop 10 legacy SQLite tables (`matters`, `matter_messages`, `matter_execution_leases`, `matter_events`, `matter_board_*`, `team_members`, `organization_ai_roles`, `removed_role_templates`, `worker_sessions`) with fail-closed `DATABASE_USER_VERSION = 1001`, remove legacy extensions (`pa-extensions/{board,delegation,worker-runtime}`, `pi-extensions/{board,delegation,roles,role-skills}`, root `roles/`), remove frontend `ChatStage` / `matterRuntimeStore` / 60+ legacy components & hooks, slim `package.json` (version `0.10.1`, remove `@typesafe-ai/sdk` and obsolete `demo:*`, add `demo:unified`), and preserve 100% of `users`/`organizations`/`org_*` RBAC, `workspace_links`/`workspace_folders`, Git `spaces`/`space_documents`, `skill_trust_*`, `platform_settings` (`boardModelPool`), and 0-exemption `check:pi-contract`.

- Advance [P-1005](docs/proposed/p-1005.md) Stage S3: switch default home (`#/` / `#/chats`) and Sidebar `+ New Chat` to `UnifiedProjectView` (`/api/projects` + `/api/chats` quick-start composer), rename `MaterialsView.tsx` to `WorkspacesView.tsx` (`#/workspaces`) and strip all legacy `matters` references from `WorkspacesView` and `WorkspaceDetailPanel`, migrate `scripts/start-team-sandbox.mjs` and `e2e/team-sandbox-rbac.spec.ts` to seed and verify multi-org `projects`/`chats`/`spaces` RBAC (`org_owner`/`org_admin`/`org_member`/`org_viewer`/`super_admin`), call `recoverInterruptedRunsOnRestart()` on `UnifiedChatRuntime` boot, and add browser E2E coverage for SSE reconnect, forced-kill `TaskRun` recovery, and `actualModel` display.

- Advance [P-1005](docs/proposed/p-1005.md) Stage S2: bring 4 production-parity capabilities to `UnifiedChatRuntime` + `UnifiedProjectView`: (1) real-time SSE streaming (`unified_chat_started`/`delta`/`board_updated`/`settled` with `projectId`/`chatId` ACL in `sse.ts` and `subscribeUnifiedSseEvents`, removing 1.2s polling); (2) Git Spaces bridge (`orchestrator/unified/space-tools.ts` for `read_space`/`save_space_page`, auto-provisioned Project `sharedSpaceId`, and right-pane `UnifiedProjectRightPane` + `UnifiedSpacesPane` reusing `MatterDocSidePane`); (3) `DialogBroker` approval/clarification wiring (`onDialog`, unified dialog ACL on `POST /api/dialogs/:id/respond`, `pendingDialogs` hydration, and `DialogApprovalCard` in `UnifiedProjectView`); and (4) image/file/folded-paste attachment uploads in `POST /api/chats/:chatId/messages` (`ImageContent` pass-through to `PiRpcWorker`) and `UnifiedProjectView`.

- Advance [P-1005](docs/proposed/p-1005.md) Stage S1: delete orphaned frontend team components (`apps/web/src/components/team/*`) and `apps/web/src/hooks/useMatterInitiationState.ts`, strip unused initiation callbacks and dead frontend API/helper exports (`architectApi.ts`, `api/{team,matters,board,organizations}.ts`), and remove unreachable internal barrel files and zero-external-reference exports from `packages/server/src/index.ts`.

## [0.10.0] - 2026-12-02

See the [0.10.0 release guide](docs/releases/v0.10.0.md) for downloads, breaking upgrade instructions (`PA10` fail-closed database opening), and verification scope.

- Advance [P-1004-F](docs/proposed/p-1004-f.md) slice F3: remove `pa-extensions/workflow` forced `PA_WORKFLOW_ROUTING_RULE` / `before_agent_start` systemPrompt injection (workflow Skills remain discovered via Pi native `--skill`), delete deprecated frontend components (`TeamView.tsx`, `DeliverablesView.tsx`, `RoleProposalCard.tsx`, `MatterInitiationPanel.tsx`, `BoardMembersTab.tsx`, `BoardParticipantsTab.tsx`), redirect `#/team` to `#/customizations`, inline Git Spaces directly in `AppStageRouter.tsx`, and consolidate `MatterBoardPane.tsx` into pure-observation `BoardActivityTab.tsx` without manual pause / model-swap / retire controls.

- Complete [P-1004-F](docs/proposed/p-1004-f.md) slice F2: wire real `PiRpcWorker` + loopback `unified-board` HTTP bridge (`createPiRpcUnifiedExecutor` and `UnifiedChatRuntime`) into live unified HTTP routes (`POST /api/chats/:chatId/messages`, `POST /api/chats/:chatId/abort`, `GET /api/chats/:chatId/runs`, `GET /api/projects/:id/board`, `GET /api/projects/:id/runs`, `GET /api/pi/commands` via Pi native `get_commands`), add `Projects` (`+ Create Project`) & `Repositories` sidebar containers, `UnifiedProjectView` (`Main` + named subagent multi-Tab observation, `+ Invite` collaborator modal, collapsible `Agents` strip, pure-observation right activity pane), and `/` Pi native command autocomplete in both `ComposerDock` and `UnifiedProjectView`.

- Complete [P-1004-F](docs/proposed/p-1004-f.md) slice F1: remove leftover `list_available_skills` / `load_available_skill` from `worker-runner.ts` `requiredTools` and pass Pi additive `--tools +grep,+find,+ls` (restoring all real Pi RPC browser E2E tests), keep `ChatBoardStrip` pure-observation bar accessible without Lead/Board mode switching, add `e2e/customizations.spec.ts` covering `CustomizationsView` 4 collapsible groups, search, custom `AgentProfile` create/delete, and builtin name-hijacking rejection, and verify the full no-agent browser E2E suite.

- Implement [P-1004](docs/proposed/p-1004.md) Stage 5.3 ([P-1004-E](docs/proposed/p-1004-e.md)): remove `pi-extensions/skill-catalog` and `pa-extensions/skill-catalog`, remove legacy `escapeWebAccessSlashCommand`, `--tools *`, and `worker-runtime` `setActiveTools(getAllTools())` / dynamic `Active tools:` patches, and clear `LEGACY_PI_CONTRACT_ALLOWLIST` in `scripts/check-pi-contract.mjs` to enforce 0 exemptions across the entire repository.

- Implement [P-1004](docs/proposed/p-1004.md) Stage 5.2 ([P-1004-E](docs/proposed/p-1004-e.md)): add `apps/web/src/api/unified.ts` and unified `CustomizationsView` (`#/customizations`, global search + 4 collapsible counted groups for Custom Agents, Skills & Rules, Pi Extensions / Plugins, and MCP Servers), converge `Sidebar.tsx` by replacing the fixed-role avatar grid with `+ New Chat`, `自定义（Customizations）`, and `资料空间（Spaces）`, and simplify `ChatBoardStrip.tsx` into a pure observation bar without Lead/Board mode switching.

- Implement [P-1004](docs/proposed/p-1004.md) Stage 5.1 ([P-1004-E](docs/proposed/p-1004-e.md)): switch `openPersonalAgentDatabase` to `0.10.0` `PRAGMA application_id = 0x50413130` (`PA10`) with zero-write fail-closed rejection of `0.9.x` (`PA70`) databases, initialize `0.10.0` tables (`projects`, `project_workspaces`, `project_members`, `chats`, `agent_profiles`, `org_agent_profile_overrides`, `unified_board_*`, `task_runs`, `review_evidence`) with seeded builtin profiles, and add `UnifiedRepo` + HTTP routes (`/api/agent-profiles`, `/api/customizations`, `/api/projects`, `/api/chats`).

- Implement [P-1004](docs/proposed/p-1004.md) Stage 4 ([P-1004-D](docs/proposed/p-1004-d.md)) in `packages/server/src/orchestrator/unified/` and `pi-extensions/unified-board/skills/`: add `WorkspaceWriteQueue` (in-process `realpath`-canonicalized per-workspace serial write queue for instances with `edit`/`write`/`bash`, single-turn Main lock release before subagent drain to prevent deadlock, `AbortSignal` queue cancellation, unblocked pure read-only parallelism), byte-stable Profile and model-pool summary disclosure, builtin `disable-model-invocation: true` collaboration Skills (`team-queue`, `independent-review`), and zero-cost real `pi --mode rpc` `get_commands` discovery verification for builtin, custom, and inherited `~/.pi` Skills.

- Implement [P-1004](docs/proposed/p-1004.md) Stage 3 ([P-1004-C](docs/proposed/p-1004-c.md)) in `packages/server/src/orchestrator/unified/`: add host-recorded independent review evidence (`review-evidence.ts` and isolated `review_evidence` table tracking target drift `fresh`/`stale`, independence `confirmed`/`unconfirmed`, and non-sandbox notice without adding a dedicated review tool), integrate empty-pool Main fallback / strict non-empty whitelist / `org_lock` conflict / no-silent-switch rewake guards and `runtime_ready` actual model recording, and verify `reviewer` final active tools (`read,grep,find,ls,bash,board_post`, no `edit`/`write`) over real zero-cost `pi --mode rpc`.

- Implement [P-1004](docs/proposed/p-1004.md) Stage 2 ([P-1004-B](docs/proposed/p-1004-b.md)) isolated minimal vertical loop in `packages/server/src/orchestrator/unified/` and `pi-extensions/unified-board/`: Main Agent direct execution, minimal 2-tool surface (`board_add` / `board_post`), single-concurrency coalesced `@mention` scheduler with parallel read-only subagents and circuit breakers, cancellation preserving partial text, restart recovery to `interrupted` preserving `piSessionFile`, loopback bridge ACL with mid-run revocation, Pi lightweight context/env budgets, and zero-cost real `pi --mode rpc` protocol verification (confirming `get_commands` manual skill discovery and exact `scout` final active tools without `edit`/`write`/`bash`).

- Implement [P-1004](docs/proposed/p-1004.md) Stage 1 ([P-1004-A](docs/proposed/p-1004-a.md)): freeze `@pa/contracts` DTOs, Valibot schemas and pure functions for `projects`/`chats`, `AgentProfile` (with 4 model-agnostic builtin presets, name-hijacking guards and Pi native `--tools` concurrency classification), the `TaskRun` state machine and restart recovery, and empty-pool Main-fallback / strict-whitelist model pool resolution; add `scripts/check-pi-contract.mjs` to `npm run check` with 0 exemptions for `unified/`, without altering existing `0.9.x` runtime or database paths.

- Refine [P-1004](docs/proposed/p-1004.md) after architecture review and feasibility grilling: retain unified Board `@mention` collaboration (including member-to-member `@mention` and document-backed handoffs) without mode switching or read-only primary-agent restrictions, define Pi `--tools` concurrency tiers (`read_only` / `verify_exec` / single-writer `write_exec`), require `submit_verdict` for independent verification, enforce a non-empty model pool for spawning, specify fail-closed `0.10.0` database opening with no legacy migration, and reorder implementation into vertical slices.

## [0.9.3] - 2026-12-01

See the [0.9.3 release guide](docs/releases/v0.9.3.md) for downloads and upgrade instructions.

- Accept [P-1004](docs/proposed/p-1004.md) as the `0.10.0` architecture upgrade proposal (unified primary agent, Agent Profile, synchronous/parallel sub-task dispatch, and Skill-driven multi-model collaboration); archive completed [P-0913](docs/proposed/archived/p-0913.md), terminate and archive superseded [P-0910](docs/proposed/archived/p-0910.md), [P-0911](docs/proposed/archived/p-0911.md) and [P-0918](docs/proposed/archived/p-0918.md), and defer [P-0920](docs/proposed/p-0920.md) pending the `0.10.0` simplification.

- Complete P-0921 with a measured comparison of verification coverage, test organization and the limited reductions achieved.

- Complete non-live browser verification recommendations and clarify CI, release and model-cost guidance.

- Remove the ignored E2E path from Biome commands and document the existing E2E typecheck and browser-test boundaries.

- Remove the duplicate `demo:trust` command; use `npm(0.9.x) run demo:rsi` for the same Four-Step Trust scenario and arguments.

- Merge a duplicate Board-mode browser check into the existing Board UI flow while retaining its wording and graph assertions.

- Split Board browser tests into interaction, failure, SSE and recovery scenarios while preserving isolated real-Pi and local fake-model coverage.

- Recommend affected test groups for module-specific fixtures and verify nested test discovery, moves, deletions and isolated runner cleanup.

- Organize multi-tenant security and Board storage tests by behavior while preserving migration, permission and transaction coverage.

- Split session and collaboration tests by behavior under the runtime test directory while preserving their existing coverage and isolated worker fixture.

- Organize Board orchestration tests under their module directory and make verification catalog coverage checks discover nested tests.

- Split the Board orchestration tests by collaboration, interruption, delivery and recovery, preserving their assertions and updating verification recommendations.

- Record P-0921's verification inventory, measured baseline and evidence-based candidates before reducing or splitting tests and checks.

- Propose P-0921 to audit and reduce redundant tests and checks, split oversized verification files, and preserve evidence for each change.

- Link blocked Board members to human clarification posts only through saved decision metadata, and show an unlinked wait state when the association is missing or ambiguous.

- Define P-0920's stage 2 stop point and design-freeze gate for coupled lifecycle, RPC settlement, transaction and permission seams; defer further line-count work until those ownership and failure contracts are answered.

- Extract P-0920 stage 2 TeamOrchestrator next-model owner projection into `orchestrator-model-owners.ts`, preserving member/Board order, template fallbacks and matter/Board overrides while keeping model resolution and orchestrator lifecycle in `team-orchestrator.ts`.

- Extract P-0920 stage 2 matter-dispatch pure attachment/input preparation and fallback-title logic into `matter-dispatch-input.ts`, preserving filtering, RPC image projection, metadata refs, file summaries and Chinese title fallbacks while keeping dispatch lifecycle and routing in `matter-dispatch.ts`.

- Extract P-0920 stage 2 pure Pi RPC worker types and helpers into `pi-rpc-worker-contracts.ts`, preserving compatibility re-exports while keeping process, dialog, pending-request and prompt settlement runtime logic in `pi-rpc-worker.ts`.

- Extract the P-0920 stage 2 `dismiss-ai` matter-message route into a standalone registrar module while preserving its authorization, pending transition, SSE broadcast and response behavior.

- Record P-0920 stage 2/Q1 seam assessments for matter dispatch, the orchestrator facade, Pi RPC worker and matter message routes, including safe first slices and protected lifecycle boundaries.

- Finish P-0920 stage 1 by closing out `useMatterBoard` as a lifecycle-only Hook and making SSE snapshot updates ref-synchronous so newly discovered Board members always trigger refresh.

- Extract P-0920 stage 1/Q3 pure Board mention-graph types and layout/edge aggregation into `board-mention-graph.ts`, preserving compatibility exports from `useMatterBoard.ts` and keeping the Hook lifecycle unchanged.

- Reorganize P-0920 documentation around stage-scoped Q items, and extract Board SSE snapshot reducers and event-payload formatters into `board-event-projection.ts` with compatibility exports.

- Freeze P-0920 SSE projection and mention-graph module contracts after extracting Board pure view-model helpers into `apps/web/src/hooks/board-view-model.ts`.

- Advance P-0920 with a model-routed execution queue and the completed `useMatterBoard` seam assessment, while keeping implementation gated by per-slice validation.

- Complete the P-0913 stage 4 Board runner split: consolidate state and extract setup, prompt utilities, the Board tool gateway, monitor, event routing and outcome persistence, reducing `board-runner.ts` to about 444 lines without changing execution behavior.

- Continue P-0913 stage 3 by extracting the ChatStage prop surface, Board/Lead status strip, archived/next-step footer and overlay state machine without runtime behavior changes.

- Continue P-0913 stage 2 by extracting attachment rendering, dialog approval cards, message classification view-models, copy feedback and Space-save state from `MessageFeed.tsx` without behavior changes.

- Fix Solo roles such as `pi-default` being rejected in organizations with an explicitly configured business-role roster.

- Add a collaboration overview and compact member details for Lead and Board, using observed tasks and pending decisions without inventing progress (P-0918 B).

- Save completed visible text segments from Lead delegated members and show them on demand in participant cards, with attribution and explicit truncation (P-0918 B).

- Make Lead and Board member cards easier to scan by folding model configuration and limiting long recent activity previews (P-0918 B).

- Limit Board round selectors to turns with attributed collaboration posts while retaining pending jumps and unconfirmed history.

- Simplify Board post previews by opening the full body directly and hiding duplicate Lead delegation summaries when expanded.

- Refresh Lead delegation records during a running turn and group the current-round board and graph shortcuts in the live collaboration card.

- Document scoped Git commit subjects and informative commit bodies in the contribution guide.

- Distinguish Lead participant recent activity from active work, and describe turn-monitor silence as missing activity rather than confirmed lack of progress (P-0918 B/C).

- Move completed and rejected proposals into `docs/proposed/archived/`, keeping all proposal states in the main index.

## [0.9.2] - 2026-11-30

See the [0.9.2 release guide](docs/releases/v0.9.2.md) for downloads and upgrade instructions.

- Update the personal workbench browser regression to verify the current Lead participant view and the empty Board view after switching modes; retry transient errors when removing the model-pool test directory and exclude generated Playwright reports from documentation checks.

- Allow an authorized Lead delegate to request independent verification from another member and return nested review outcomes to the lead (P-0918 F).

- Guide Lead delegation and independent review choices by task risk, user requirements and project gates instead of automatically assigning every suitable task to a specialist (P-0918 F).

- Distinguish inconclusive and mixed outcomes on collaboration graph edges, with per-kind counts in the edge tooltip (P-0918 E).

- Identify current Lead participants in the collaboration graph without labelling them as historical Board members (P-0918 E).

- Enforce the Pi `edit` / `write` tool boundary for Lead and Board verifiers and Board coordinators during startup, capability handshake and tool calls (P-0918-D).

- Keep the collaboration graph in the selected board conversation round, with a shared round selector and an explicit mention-count explanation (P-0918 E).

- Accept a single complete final JSON code block after a Lead verification report while retaining inconclusive outcomes for ambiguous, incomplete or unsupported evidence (P-0918-D).

- Record a P-0918 Lead collaboration efficiency retrospective and a risk-based verification candidate, coordinated with the independent verification audit.

- Explore direct member collaboration with lead visibility in P-0918, recording current delegation constraints and open scheduling and verification decisions.

- Record a P-0918 follow-up candidate for relationship graph round scope, participant identity and edge meaning after P-0917.

- Reassess P-0918 after P-0917: update the Lead and Board baseline, separate roster identity, stall handling and verification audits, and keep later slices pending independent decisions.

- Update the PA matter retrospective skill and inspector for mixed Lead/Board histories: collect paginated Board and model evidence, preserve unattributed records, and require explicit local database access.

- Generalize the model pool into an optional global filter for global, organisation, matter and Board model choices, with full-catalog fallback when empty, add-only admin editing, and legacy out-of-pool configurations preserved (P-0919 S3R).

- Add next-execution model/source labels and resolved default inheritance to participant cards, while ensuring only the current matter lead uses the matter model override (P-0919 S2).

- Add a superadmin Board model pool with exact Builder/Verifier defaults and host-enforced spawn assignment, preserving existing agents and failing unavailable models without fallback (P-0919 S3).

- Show actual provider, model and thinking level per execution turn on Lead participant and Board member cards, backed by bounded runtime-ready evidence with live SSE refresh and board-agent-specific attribution (P-0919 S1).

- Accept P-0919 with fixed Builder/Verifier defaults plus in-pool Coordinator overrides, no out-of-pool exemption, explicit failure on unavailable models, and no mandatory cross-provider verification in the first stage.

- Propose P-0919 for per-turn actual model visibility and a superadmin-managed Board model pool with host-enforced Builder/Verifier assignment, explicitly distinguishing Pi's available catalog from provider subscription or quota evidence.

- Improve Lead mention-graph readability: place the real matter lead at the top, arrange other participants in balanced rows of up to four, and preserve the Board coordinator layout without reintroducing a virtual Lead coordinator.

- Complete P-0917 (P-0918 slice A): remove the duplicate 委托 pane tab, move conversation-round filtering into the board tab, keep board post `#N` as the single record identity with 本轮第 N 次委托 as a secondary label, and make 查看交接 preserve the whole round while highlighting its target post.

- Accept the P-0918 slice structure and draft slices B (roster unification), C (Lead stall escalation) and D (Lead verification constraint assessment) as pending documents to be scoped after slice A (P-0917) starts.

- Add P-0918 as the parent proposal for Lead/Board scheduling convergence, split into independently acceptable slices (A = P-0917 view and numbering dedup, B roster unification, C Lead stall escalation, D Lead verification constraint assessment) with explicit non-goals and blocking questions.

- Document Lead and Board as two scheduling policies over one collaboration substrate in the architecture concept, refine P-0917 accordingly, and record two follow-up candidates (Lead stall escalation, roster and wording unification) in the board roadmap.

- Propose P-0917 to delete the duplicate 委托 pane tab, move its conversation-round filter into the board tab, and unify collaboration numbering on board post numbers instead of two independent counters.

- Consolidate collaboration content into the right-hand pane (P-0916 S2–S3): the top bar keeps only the side-pane toggle and the roster trigger, the 「···」 menu and `MatterCollabDrawer` are gone, delegations gain their own pane tab with the caller's scope preserved from chat cards, the event trace keeps its key-event toggle, and the Space tab shows revision, commit, linked path, updater and time per document.

- Show Lead collaboration records on their own terms in the right-hand pane: the first page lists active participants with their latest activity instead of the Board roster empty state, mirrored Lead delegation posts carry 委托/回传/核查 wording plus a source marker, filter chips follow the labels the cards actually show, and the mention graph no longer draws a placeholder Coordinator node in Lead mode (P-0916 S1).

- Accept P-0916 direction A1 + B1: adapt the board pane to Lead collaboration records (participants with per-member activity instead of the Board roster empty state) and collapse the duplicated top-right entries into one side-pane path.

- Propose P-0916 for adapting the board pane to Lead collaboration records and collapsing the duplicated top-right entries (side pane toggle, more menu, board strip) into one panel-driven path.

- Keep the assistant text produced before a manual stop: an interrupted turn now persists the completed stage replies and the partial reply instead of discarding them, waiting for Pi's native abort flush within a bounded window (P-0915).

- Add a resizable right-hand workspace for Board, Space and document tabs, with a searchable new-tab page and preserved document edits while switching tabs.

- Keep the board entry available in Lead mode after refresh, so users can reopen collaboration history without switching modes; label historical board status as a Lead record.

- Make Board relationship nodes keyboard and pointer accessible, include participants found only in historical posts, and clarify history filtering. Keep long graph labels bounded, surface active assignments and recent activity on member cards, and allow long post summaries to expand.

- Add change-based verification recommendations and isolated test-file selection; document development, CI, release and targeted verification tiers.

- Isolate inherited `PA_*` runtime variables from offline test processes and make the Board timeout test advance its deadline only after its builder starts, preventing load-dependent indefinite waits (P-0914).

- Complete P-0913 stage 1: split SkillsTrustPanel (950 → 354 lines) into skillsTrustUtils, SkillPreviewDialog, SkillsTrustNav, and ManagedSkillCard with no behavior change; trust-level updates stay synced between list and preview via props callbacks.

- Propose P-0914 to fix test infrastructure reliability: intermittent full-suite hang in board-orchestration-m2 under parallel runs and PA_* environment variable leakage causing false failures in team-tool-bridge tests, with interim timeout-wrapped verification guidance for Board builders.

- Propose P-0913 to split gate-hugging hotspot files by responsibility (26 source files over 700 lines inventoried; four near-1000 files get staged split plans into the 600–700 line range, the 800–949 tier gets pre-change seam assessments, and a recurring size audit is proposed).

- Keep Solo matters on the direct Pi track by hiding Lead/Board controls, rejecting Board transitions through the API, and preventing invalid Board metadata from entering Board orchestration.
- Keep composer organization and workspace selectors on one left-aligned desktop row, with the new-matter action on the right and natural wrapping on narrow screens.
- Record P-0912 rejecting coordinated hot reload for PA self-development, retaining explicit builds and restarts rather than adding frontend/backend watcher and restart orchestration.
- Preserve distinct assistant messages as numbered stage replies during streaming and after settlement, including active-run refresh and atomic Board Coordinator finalization.
- Show when a Board verification post lacks a structured record, including after live updates, without treating absent data as proof that checks were not run.
- Show declared verification targets and criteria, flag conflicting verdicts, and let users follow Board post references and Space document artifacts.
- Preserve Lead mirrored verification posts when rendering Board evidence: format object-shaped targets and recognize existing Lead verdicts without false conflict warnings.
- Guide Board Coordinators to choose workable slices and retain a single sequence when shared interfaces or dependencies are unsettled.
- Begin P-0911 with a source-backed routing and task-slicing baseline and four public synthetic scenarios for later validation.
- Begin P-0910 with a source-backed audit of delivery records, verifier independence, and missing evidence presentation.
- Complete P-0909 under a recoverable-workflow scope: reuse Pi sessions and preserve interrupted work, while documenting unverified recovery scenarios and the absence of an exactly-once delivery guarantee.
- Mark cancelled Board runs as interrupted in the final reply; shutdown interruptions ask users to inspect pending posts and external effects before deciding whether to continue.
- On host startup, atomically mark Board members left `working` without a live matter lease as `stopped` and append a recovery alert for explicit user review.
- Persist the Board startup recovery notice in the main conversation in the same transaction as member and event recovery.
- Render the Board host-recovery alert as a user-facing explanation in the Events tab instead of exposing its internal reason code.
- Persist Board cancellation and unhandled-failure markers in reply metadata so later explicit continuation can build the interruption brief.
- Add a Board Coordinator resume brief with the latest cancellation, host-restart, or failure context and instructions to verify pending posts and side effects before continuing.
- Persist Board terminal alerts, matter status/summary, and the final conversation reply in one SQLite transaction, rolling them back together on write failure.
- Persist an Agent's Board clarification post, blocked member, waiting matter, and human decision request in one SQLite transaction.
- Return the final Board cancellation state even when the Coordinator completed before other workers stopped.
- Mark Board turn deadlines as failed interruptions with the timeout reason instead of allowing the normal completion fallback.
- Append and display Board user-cancel, host-shutdown, and timeout events in the event timeline.
- Report Board step-limit exhaustion as an incomplete run when queued or unresolved work remains.
- Preserve a Board member's unread post cursor when its worker is cancelled or times out, so explicit continuation can inspect the interrupted work.
- Route user Board posts into an active Board run's wake queue; repeated clarification answers remain visible as separate posts while coalescing into one pending worker wake.
- If cancellation starts before a clarification answer arrives, wait for the interrupted run to settle, then resume from the persisted answer post.
- If a clarification answer reaches an active Board run before cancellation, preserve its unread cursor and post so the next explicit run can read it.
- If a clarification answer is already in flight when host shutdown begins, persist it without starting a new run or recording shutdown as a failed dispatch.
- Persist concurrent Board clarification answers accepted during shutdown draining, keeping both unread without triggering an automatic resume.
- Verify explicit Board Coordinator recovery after SIGKILL of the PA host during a real Pi RPC request; restart reuses the same Pi session against a local fake model endpoint.
- Verify persisted Board cancellation, host-shutdown, and timeout alerts remain readable after initial page load and refresh.
- Verify Board interruption alerts reach the event list after the browser's shared EventSource reconnects, using an isolated controlled SSE stream.
- Verify the browser's native EventSource reconnects to the real isolated PA server after shutdown and restart on the same port, then receives a Board post broadcast over production HTTP/SSE.
- Render Coordinator worker-failure and retry alerts with their error details instead of exposing internal event reason codes; verify persisted failed replies and progress snapshots survive browser refresh.
- Exercise Coordinator retry exhaustion through real Pi RPC against a local failing model endpoint, then verify the persisted failure reply, progress snapshot, retry events, stopped member, and refreshed Board UI.
- Record an OS process start token with each new matter lease and compare it alongside the PID during stale-lease checks; migrate PA70 databases idempotently to schema version 901 and preserve tokenless legacy leases conservatively.
- Verify Host shutdown's listener-close order with an active Board run: reject new HTTP connections, discard an accepted but incomplete clarification request, and persist the run's shutdown interruption without advancing its unread cursor.
- Verify a pending Board clarification remains visible and answerable after a forced host restart, preserving `waiting_user`, `blocked_human`, the unread cursor, and the clarification post without creating a false interruption alert.
- Verify the browser reconnects after an isolated reverse proxy drops an established SSE stream, then receives a Board event from the production PA service.
- Persist a user's Board post, clear `waiting_user`, and restore mentioned `blocked_human` members in one SQLite transaction, so a failed state update cannot leave a saved answer with stale wait state.
- Verify lease checks keep a stored lease active when the current process start token cannot be read, preventing an unsafe takeover.
- Suppress automatic Coordinator retry after any tool activity has started; an isolated real Pi RPC browser test writes a temporary file and posts to a local HTTP receiver before a model error, then verifies each side effect occurs once and the user sees a warning before manual continuation.
- Mark Coordinator tool activity before storing its `tool_start` event, so an event write failure cannot re-enable automatic retry after a side effect has begun.
- Add an isolated Pi RPC session recovery smoke that kills and reopens the same session against a local fake model endpoint without external requests.
- Continue P-0909 Board lifecycle verification; isolated tests cover both cancellation and answer orderings, concurrent answers during shutdown draining, Host listener-close request handling, normal shutdown, startup recovery, pending human decisions after restart, real Coordinator retry exhaustion and persisted failure/interruption display after refresh, controlled, production-server and proxy-disconnect SSE reconnection, stale-lease PID identity comparison including same-PID token collisions, saved worker-session reuse across orchestrator reconstruction, and Board Coordinator continuation after PA host SIGKILL with a real Pi process. The full offline suite passed serially, and all 14 no-agent browser E2E tests passed. Pi recovery and failure E2E use local fake model endpoints. Unreadable process identities and external-system side-effect review remain open.

- Extract the proposed Board lifecycle and explicit recovery work into [P-0909](docs/proposed/archived/p-0909.md), with baseline investigation, failure scenarios, and acceptance criteria.
- Extract proposed Board delivery verification and task slicing work into [P-0910](docs/proposed/archived/p-0910.md) and [P-0911](docs/proposed/archived/p-0911.md).

## [0.9.1] - 2026-11-29

See the [0.9.1 release guide](docs/releases/v0.9.1.md) for downloads and upgrade instructions.

- Close the main P-0906 Lead storage paths: new `notice` and `internal_collab` records now write directly to `matter_events` and `matter_board_posts`; runtime capability readers use events, and decision transitions use structured status/revision columns rather than JSON predicates.
- Preserve Lead delegation identity on mirrored `matter_board_posts` rows with `source_message_id` and lazily returned `source_metadata_json`, adding idempotent columns to existing PA70 databases so delegation readers can migrate without loading message history in the matter-detail response.
- Move independent verification's completed-assignment lookup from `internal_collab` messages to Board post records, using the preserved source metadata and author identity while keeping reply bodies out of summary reads.
- Add an ACL-protected Board post lookup by mirrored source message ID so remaining Lead readers can resolve a legacy message reference to its lazily loaded post.
- Remove full `internal_collab` history from matter-detail responses; the collaboration drawer now resolves mirrored Board summaries and loads their full posts only after the user opens the delegation view.
- Keep delegation views lightweight by returning only whitelisted source metadata in Board summaries and fetching an individual mirrored post body only when its entry is expanded.
- Remove the full `notice` event history from matter-detail responses; progress snapshots and the collaboration event drawer now fetch event pages from `matter_events` only when expanded or opened.
- Add a `runId` filter to the paged matter-events API so expanded progress snapshots load only events for their source turn; the event drawer reads an initial page and fetches older pages on demand.
- Move interruption briefs and human-decision handoff text to Board post reads, removing two more server consumers of the legacy `internal_collab` message channel.
- Add `decision_revision` migration/backfill for historical human decisions and use `kind` + `decision_status` + revision as the atomic transition predicate; retain JSON metadata as the compatibility/display payload.
- Migrate team, observer, verifier, capability, and publication demos to read `matter_events` / `matter_board_posts` directly; mark the legacy `listMessages` non-user channel projection deprecated for historical compatibility tests only.
- Backfill source scope metadata into previously mirrored notice events so runtime readers retain workspace/turn scoping after upgrading, while the events API strips that internal metadata from responses.

- Migrate the backend HTTP layer onto **Hono** and **Valibot** (`@pa/contracts/schemas`) under **P-0908 Stage B** ([evolution plan](docs/proposed/p-0908/stage-b-http-contracts.md)):
  - Add runtime-neutral Valibot schemas in [@pa/contracts/schemas](packages/contracts/src/schemas/index.ts) (`common`, `board`, `matter`, `space`, `organization`, `admin`, `skill-trust`) while keeping zero host/Node/React dependencies.
  - Introduce [router.ts](packages/server/src/server/router.ts) (`createApiRouter`, `dispatchHonoRequest`, `requireAuthMiddleware`, `requireSuperAdminMiddleware`, `parseJsonBody`) and `HttpRequestError` + `WeakMap`-memoized `readRawBody` in [http.ts](packages/server/src/server/http.ts), mounting all 15 migrated `register*Routes` modules on `publicApiRouter` and `apiRouter` in [app.ts](packages/server/src/server/app.ts) and removing the legacy `handlers` dispatch loop, covered by [server-router-schemas.test.ts](test/server-router-schemas.test.ts).
- Adopt **TanStack Query** (`@tanstack/react-query`) under **P-0908 Stage A-2** and formalize `apps/web`'s **3 + 1 state layering** ([evolution plan](docs/proposed/p-0908/stage-a-frontend.md)):
  - Add [queries/index.ts](apps/web/src/queries/index.ts) (`createWorkbenchQueryClient`, `workbenchQueryClient`, hierarchical `queryKeys`) wired through `QueryClientProvider` in [main.tsx](apps/web/src/main.tsx), unidirectional `queries/` module-boundary checks in [check-module-boundaries.mjs](scripts/check-module-boundaries.mjs), and unit coverage in [web-queries.test.ts](test/web-queries.test.ts).
  - Migrate request-response queries across [useWorkbenchPanels.ts](apps/web/src/hooks/useWorkbenchPanels.ts) (`admin` / `settings`), [SpacePages.tsx](apps/web/src/views/SpacePages.tsx), [WorkspaceDetailPanel.tsx](apps/web/src/components/WorkspaceDetailPanel.tsx), `MemberInspectorModal.tsx`, and [OrganizationDetailPanel.tsx](apps/web/src/components/OrganizationDetailPanel.tsx), remove the duplicate `EventSource` in `SpacePages`, and drive domain `invalidateQueries` from the single SSE stream in [useMatterEventSync.ts](apps/web/src/hooks/useMatterEventSync.ts).
- Decouple `apps/web` workbench state into three domain-scoped **Zustand** stores ([stores/index.ts](apps/web/src/stores/index.ts): `useWorkbenchStore`, `useSessionStore`, `useMatterRuntimeStore`) under **P-0908 Stage A** ([evolution plan](docs/proposed/p-0908/stage-a-frontend.md)):
  - Dispatch SSE events ([useMatterEventSync.ts](apps/web/src/hooks/useMatterEventSync.ts)), navigation, and matter actions directly into stores and subscribe via fine-grained selectors in [WorkbenchBanners.tsx](apps/web/src/components/WorkbenchBanners.tsx) (now zero props), [Sidebar.tsx](apps/web/src/components/Sidebar.tsx), and [AppStageRouter.tsx](apps/web/src/views/AppStageRouter.tsx), keeping per-token `streamingDelta` updates isolated from `App.tsx` and `Sidebar.tsx`.
  - Reduce [App.tsx](apps/web/src/App.tsx) from `821` lines (`26` `useState`, `95` JSX prop bindings) to `698` lines (`0` `useState`, `51` JSX prop bindings), extract safe shared persistence helpers into [utils/storage.ts](apps/web/src/utils/storage.ts), enforce unidirectional `apps/web/src/stores/` boundaries in [check-module-boundaries.mjs](scripts/check-module-boundaries.mjs), and cover store state transitions in [web-stores.test.ts](test/web-stores.test.ts).
- Migrate `apps/web` from 22 hand-written global stylesheets (11,185 lines) to **Tailwind v4 + pure-React Primitives** (`830` total CSS lines across [app.css](apps/web/src/styles/app.css), [tokens.css](apps/web/src/styles/tokens.css), [markdown.css](apps/web/src/styles/markdown.css), [extensions.css](apps/web/src/styles/extensions.css), [bot-avatar.css](apps/web/src/styles/bot-avatar.css), and [view-transitions.css](apps/web/src/styles/view-transitions.css)):
  - Converge visual design on a **Vercel Geist + Linear** compact workbench direction: light default monochrome neutral surfaces (`--bg-canvas: #fafafa`, `--bg-stage: #ffffff`, `--dark-pill: #171717` high-contrast primary CTA) with restrained PA deep emerald (`#0f6b60`) reserved for focus rings, active indicators, and inline links, plus pre-defined `[data-theme="dark"]` variables mapped into Tailwind v4 `@theme inline`.
  - Build zero-dependency pure-React UI primitives in [apps/web/src/primitives/](apps/web/src/primitives/index.ts) (`Button`, `IconButton`, `Badge`, `Card*`, `Tabs`, `PageShell`, `PaneHeader`, `SplitPane`, `FieldGroup`, `Input`, `Select`, `Textarea`, `EmptyState`, `Banner`, `Drawer`, `Popover`, updated `ModalDialog`, `SettingsKit`, `ErrorBoundary`) and [cn.ts](apps/web/src/utils/cn.ts).
  - Compile CSS via `@tailwindcss/cli` in [build-web.mjs](scripts/build-web.mjs) and upgrade [check-css-classes.mjs](scripts/check-css-classes.mjs) with `@tailwindcss/node` validation plus raw-hex utility prohibition.

- Complete `0.9.x` Stage 2 hotspot decoupling (`P-0902`) and enforce zero-exemption `<1000`-line `npm run check:sizes` inside `npm run check` ([check-file-sizes.mjs](scripts/check-file-sizes.mjs)):
  - Split `worker-runner.ts` along lifecycle phases into `worker-setup.ts`, `worker-tool-handler.ts`, and `worker-telemetry.ts`.
  - Split [space-repo.ts](packages/server/src/storage/repos/space-repo.ts) into [space-types.ts](packages/server/src/storage/repos/space-types.ts) and `board-repo.ts` into `board-types.ts` (re-exported cleanly).
  - Split [App.tsx](apps/web/src/App.tsx) into [AppStageRouter.tsx](apps/web/src/views/AppStageRouter.tsx), [SpacePages.tsx](apps/web/src/views/SpacePages.tsx) into [SpaceDocumentEditorForm.tsx](apps/web/src/components/spaces/SpaceDocumentEditorForm.tsx) / [SpaceDocumentDetailPane.tsx](apps/web/src/components/spaces/SpaceDocumentDetailPane.tsx), and `MatterBoardPane.tsx` into `BoardMembersTab.tsx` / `BoardPostsTab.tsx`.
  - Split oversized stylesheets in [main.tsx](apps/web/src/main.tsx): `deliverables.css` → `spaces.css` + `workspaces.css`, `board.css` → `board-feed.css`, `chat-cards.css` → `chat-docks.css`, and `shell.css` → `shell-nav.css`.

- Harden `0.9.1` Board governance and add complex multi-slice real-Pi live verification ([P-0906 Board design](docs/proposed/archived/p-0906/README.md), [board-complex-verification.md](docs/validation/board-complex-verification.md)):
  - Hard-block unrestricted `@all` mentions consistently across PA `board-runner.ts`, HTTP `POST /api/matters/:id/board/posts` (`400`), and portable `pi-extensions/board` (`LocalBoardStore.createPost` + tool schema description).
  - Enforce `ownedScope` write boundaries at runtime via Pi `tool_call` hook (`pi-extensions/board/scope-guard.ts`) for both PA Bridge and standalone `builder` workers (`PA_BOARD_OWNED_SCOPE`), blocking out-of-scope `write`/`edit` and path traversal while allowing reads and non-path command hints; serialize same-repo `builder` turns in `board-runner.ts` (`activeBuilderRepoPaths`) without blocking read-only `verifier` checks.
  - Add `verify_rework` circuit breaker (`boardMaxReworkRounds` / `PA_BOARD_MAX_REWORK_ROUNDS`, default `3` in `board-runner.ts`; `maxReworkRounds` in `LocalBoardEngine`) emitting `monitor_alert` (`rework_limit_exceeded`) and escalating to `@coordinator` instead of looping indefinitely.
  - Add Coordinator & Worker fault governance in `board-runner.ts`: catch worker exceptions, mark crashed non-coordinator members `stopped` + emit `monitor_alert` + `@monitor` `escalate @coordinator`, auto-retry Coordinator once (`coordinator_retry`), and persist explicit `outcome: "failed"` error replies on persistent failure instead of falling back to `"已完成本轮看板协同。"`.
  - Add comprehensive offline unit tests (`test/board-governance-hardening.test.ts`) and opt-in complex 2-slice + heterogeneous Verifier live verification `npm(0.9.x) run demo:board:complex` / `e2e:live --scenario board-complex` (`board-complex-smoke.ts`, verified in Run `008` with `maxConcurrentBuilders=1` and `3/3` independent host tests passing).

## [0.9.0] - 2026-11-27

See the [0.9.0 release guide](docs/releases/v0.9.0.md) for downloads and upgrade instructions.

- Extract both `pa-extensions/board` and `pa-extensions/delegation` plus the 4 default business role definitions into cleanly separated portable Pi packages ([P-0907](docs/proposed/archived/p-0907.md)), and standardize dependency & PA/Pi Console usage guides across all 8 [pi-extensions/*](pi-extensions/README.md) READMEs:
  - **`pi-extensions/board`** (`pa-board`): strictly Board-focused dual-backend extension (`spawn_board_agent`, `post_to_board`, `read_board_post`, standalone `/board <goal>` via `sendUserMessage` + `/board [status|posts|new]`, `promptGuidelines` auto-triggering, and bundled `board-collaboration` workflow Skill declared via `pi.skills`) routing cleanly between PA Host Bridge (`pa-extensions/board/server/index.ts` with `kind: "builtin-pi"`) and standalone local `.pi/boards/<id>/` persistence + async `@mention` Pi RPC wakeup loops (`local-store.ts`, `local-engine.ts`); verified end-to-end against real `pi` CLI (`kimi-coding/kimi-for-coding` + heterogeneous `opencode-go/deepseek-v4.1-flash` Verifier in run `005`, plus `/board <goal>` slash-command flow in run `007`).
  - **`pi-extensions/delegation`** (`pa-delegation`): dedicated dual-backend `delegate_to_member` extension converged with `pa-extensions/delegation/server/index.ts` (`kind: "builtin-pi"`) and [build-support.ts](packages/server/src/build-support.ts), also bundling `lead-delegation` workflow Skill via `pi.skills` (auto-discovered when loading the package directory via `pi -e ./pi-extensions/delegation` or `pi install`); in standalone Pi it spawns isolated `--session` workers via [shared/local-rpc-worker.ts](pi-extensions/shared/local-rpc-worker.ts), feeds `formatCompactRolesIndex` into `promptGuidelines` and natural-language `/delegate <request>` (`sendUserMessage`) so the model semantically selects role(s) and read-only `verification` (`--exclude-tools edit,write`) without rigid flags, and supports `modelOverride`; verified end-to-end against real `pi` CLI in run `006` (model autonomously read `lead-delegation/SKILL.md`, routed implementation to `engineering-manager` and read-only verification to `qa-manager`).
  - **`pi-extensions/roles`** (`pa-roles`): serves as the single source of truth for the 4 default business role definitions (`product-manager`, `engineering-manager`, `qa-manager`, `marketing-lead`), removing the duplicate copies from root `roles/` (which retains PA-only `pi-default.md` & `role-architect.md`) and merging seamlessly in `template-loader.ts`, [boot.ts](packages/server/src/server/boot.ts) & [build-support.ts](packages/server/src/build-support.ts); exposes standalone `list_roles` / `/roles`, resolution priority (`PA_ROLES_DIR` → `<cwd>/roles` → `~/.pi/roles` → bundled `roles/`), and automatic no-op under PA Host Bridge; PA `solo` mode remains tool-clean by default (`pi-extension-board.test.ts`, `pi-extension-delegation-and-roles.test.ts`).

- Implement `0.9.0` M5 unified `Lead ↔ Board` business flow, single-matter mode handoff, and architecture alignment ([architecture.md](docs/concepts/architecture.md)): add bounded bidirectional `Lead ↔ Board` context handoff (`mode-handoff.ts`, injecting prior Lead messages/Space anchors into Coordinator's initial Board turn and injecting Board roster/key posts/Space docs back into subsequent Lead turns after switching back), propagate Coordinator `spaceDocuments` and `skillProposals` to the final `user` message in `board-runner.ts`, add optional `modelOverride` to `spawn_board_agent` across `pi-extensions/board`, `team-tool-bridge.ts`, and `board-runner.ts` for heterogeneous Verifiers, cleanly separate `Lead`-only controls (AI formation advisor & static delegate toggles) from `Board` mode in `MatterInitiationPanel.tsx`, clarify single-matter upgrade labels in `ChatStage.tsx`, and cover all paths in `board-mode-handoff-m5.test.ts` & `workbench-personal.spec.ts`.

- Add two-tier `e2e/` verification framework inspired by ThinkRail (`e2e/README.md`, `@playwright/test`): add isolated no-agent browser E2E runner (`npm run e2e`, `e2e/playwright.config.ts`, `e2e/fixtures/browser.ts` auto-detecting Chrome/Chromium, `e2e/fixtures/server.ts` booting ephemeral isolated hosts without touching `.data/`), real-browser specs (`e2e/workbench-personal.spec.ts`, `e2e/board-ui.spec.ts` covering `0.9.0` M1–M4 Board pane controls & live SSE push, `e2e/team-sandbox-rbac.spec.ts` covering Team Edition RBAC), opt-in full-stack real-Pi browser E2E (`npm run e2e:browser:live`, `e2e/board.live.spec.ts`) + numbered `.data-e2e/runs/<NNN>-.../` artifact & log ledger (`e2e/fixtures/run-dir.ts`, `.data-e2e/runs.jsonl`), and opt-in `npm run e2e:live` (`e2e/run-live.ts`, `e2e/live/catalog.ts`, `e2e/live/config.ts`, `e2e/live.config.example.json`) unifying all 16 real-Pi demo workflows with cost-controlled provider allowlists (`PA_E2E_ALLOWED_PROVIDERS`), named model profiles (`--profile`, `--provider`, `--model`, `--thinking`, `--verifier-*`, `--show-models`), and deterministic verdicts logged to `e2e/.live-runs.jsonl`.

- Implement `0.9.0` M4 Board multi-round lifecycle governance, view de-noising, `@mention` graph, and shared SSE consolidation: consolidate Board SSE listeners into [useMatterEventSync.ts](apps/web/src/hooks/useMatterEventSync.ts) (`subscribeBoardSseEvents`) so `useMatterBoard.ts` reuses the main `/api/events` stream cleanly; enrich `board_post_created` SSE payloads with exact `authorType` and `hasBody`; reject retiring the persistent `coordinator` (`400`) on `PATCH /api/matters/:id/board/members/:agentId`; add `隐藏非活跃` toggle, default-collapsed `已退场` group, one-click non-coordinator `退场` control, active-only `@mention` composer chips, and interactive SVG `关系图` tab (`BoardMentionGraph.tsx`) that omits silent `@monitor` noise while highlighting rework/pass/escalation edges.
- Implement `0.9.0` M3 3-layer Board UI, HITL controls, and CoE RSI closure (`docs/proposed/archived/p-0906/README.md`): add L1 collaboration mode selector (`lead` vs `board`) and live header status strip (`MatterInitiationPanel`, `ChatStage`, `useMatterInitiationState`, `useMatterActions`), build L2/L3 split-pane `MatterBoardPane` (`apps/web/src/components/chat/MatterBoardPane.tsx`, `useMatterBoard.ts`, `apps/web/src/api/board.ts`, `styles/board.css`) with coordinator-pinned status-grouped Members (`BotFaceIcon`, `ownedScope` chips, pause/resume, `waiting`-only `modelOverride` hot-swap), filterable Board feed with lazy Markdown body loading and direct `@mention` composer, cursor-paginated Events viewer highlighting `monitor_alert`, and SSE incremental sync (`board_post_created`, `board_member_updated`, `matter_event_appended`); ingest ACL-filtered `verify_rework`, `escalate`, and `monitor_alert` signals into `team-health.ts` and `session-insights.ts` (`boardSignals`) across the 4 CoE asset categories, add `npm(0.9.x) run demo:board` (`packages/server/src/demo/board-smoke.ts`), and verify with `test/board-ui-utils.test.ts` + `test/board-coe-rsi-m3.test.ts` (`259/259` tests, `demo:board --dry-run` PASS).
- Implement `0.9.0` M2 Board dynamic team spawning & asynchronous `@mention` orchestration loop (`docs/proposed/archived/p-0906/README.md`): add `pa-extensions/board` (`spawn_board_agent` for Coordinator only, `post_to_board`, `read_board_post`), extend `team-tool-bridge.ts` and `worker-runner.ts` (`BoardWorkerContext`, `agentId`-scoped `contextKey` preserving `worker_sessions.member_id` FK, read/test-only Verifier & Coordinator toolsets without `write`/`edit`, `modelOverride` injection, and `matter_events` telemetry), implement `board-runner.ts` (`runBoardCollaborationTurn` with incremental `last_read_post_no` cursor wakeups, summary-only injection, observe-by-default Coordinator filtering, anti-self-verification, HITL `clarification @user` pause, and `@monitor` silence watchdog with nudges + `escalate @coordinator`), add ACL-enforced `POST /api/matters/:id/board/posts`, `PATCH /api/matters/:id/board/members/:agentId` (`waiting`-only `modelOverride` hot-swap / `409` on `working`), and `collaborationMode`/`coordinatorMemberId` support on matter creation & `PATCH /api/matters/:id`, wire `board_post_created` / `board_member_updated` / `matter_event_appended` SSE events in `dispatch-runner.ts`, and cover all 5 M2 scenarios in `test/board-orchestration-m2.test.ts`.
- Complete `0.9.0` Stage 1 foundation (`P-0901` + `P-0906` M1): consolidate remaining domain DTOs (`organization`, `workspace`, `team`, `space`, `runtime`, `board`) and `0.9.0` matter/SSE wire contracts into `@pa/contracts` (`packages/contracts/src/`), re-export them from `packages/server/src/storage/types.ts` and `apps/web/src/api/*`; split SQLite `matter_messages` with new `matter_events`, `matter_board_posts`, and `matter_board_members` tables (`user_version = 900`, lossless/idempotent `0x50413730` backfill migration), add `BoardRepo` (`packages/server/src/storage/repos/board-repo.ts`) with monotonic `post_no`, body lazy-loading, and keyset event pagination, expose ACL-enforced `GET /api/matters/:id/{board,board/posts/:postNo,events}` endpoints (`packages/server/src/server/routes/matter-board.ts`), add `test/storage-board-m1.test.ts`, and update `docs/reference/database-schema.md`.
- Draft the `0.9.0` storage split & shared-board asynchronous collaboration design (`docs/proposed/archived/p-0906/README.md`, linked from `P-0906` in `docs/proposed/README.md`), covering `matter_events` / `matter_board_posts` / `matter_board_members` tables, the User—Coordinator—CoE topology with dynamic task-scoped agent spawning (`spawn_board_agent`), CoE × Four-Step Trust × RSI capture across Skills, Role–Skill bindings, Coordinator orchestration, and Verifier checks, `@mention` cursor wakeup, `@monitor` stall detection, and 3-tier Human-in-the-Loop observability.
- Add `P-0906` (`matter_messages` table split & hot/cold separation) and define the 4-stage `0.9.0` execution roadmap in `docs/proposed/README.md`; upgrade the Section 4 collaboration sequence diagram in `docs/concepts/architecture.md` to illustrate the full end-to-end data flow (`@AI成员` lead orchestration, `matter_execution_leases`, `matter_messages` 3-channel persistence, `verification` review, `save_space_page`, and observer filtering) and link it from `docs/reference/runtime-collaboration.md`.
- Clean up stale legacy SQLite memory references (`member_memories`, `role_general`/`company_private`/`project_private`, `propose_experience`, `distillExperiences`, `memory_applications`, `supersedesMemoryId`) across active reference, concept, guide, validation, and extension docs (`docs/concepts/architecture.md`, `docs/reference/configuration.md`, `docs/reference/runtime-collaboration.md`, `docs/guides/development.md`, `docs/validation/runtime-checks.md`, `packages/server/src/extensions/team-extension/README.md`) to align with disk-persisted Skills (`propose_skill`), `skill_trust_policies`, and `space_document_feedback`.
- Document the complete SQLite database schema (`docs/reference/database-schema.md`, covering all 23 tables, ER diagram, 16 schema indexes plus `database.ts` backfill indexes, transaction/concurrency invariants, and schema maintenance workflow/changelog) and link it from `docs/README.md` and `packages/server/src/storage/README.md`.

## [0.8.3] - 2026-11-26

See the [0.8.3 release guide](docs/releases/v0.8.3.md) for downloads and upgrade instructions.

- Keep tool/progress rows compact at 1 line by default and expand up to 4 lines on hover (`apps/web/src/styles/chat-stream.css`), and sync the top provider dropdown and search box when selecting a model in `ModelCatalogChoices` (`apps/web/src/components/ModelCatalogChoices.tsx`).
- Route inline `@AI成员` mentions in conversation mode through the existing matter lead (`matter-dispatch.ts`, `worker-runner.ts`, `delegation-runner.ts`) so the lead keeps full context, can orchestrate single or multiple `@`-mentioned teammates (e.g. `@Engineering Manager` task + `@QA Manager` verification in one message) via `delegate_to_member` with concrete briefs, and automatically authorizes explicitly `@`-mentioned teammates for delegation on that turn; add real-Pi verification demo `npm(0.9.x) run demo:mention-verify` (`packages/server/src/demo/mention-verify-smoke.ts`, supporting `--verifier-provider`/`--verifier-model` cross-model verification); rename legacy `wechat-*` CSS classes to `roster-*`.
- Persist selected lead role in the new-matter hash URL (`#/chats/new/<memberId>` in `hashRouter.ts`, `useHashRouteNav.ts`, `App.tsx`) so refreshing the browser on a new-matter screen preserves the chosen role instead of resetting to `"auto"`.
- Simplify new-matter `MatterInitiationPanel` to focus on choosing the lead role and delegable members (`允许委托`), removing redundant `一人处理 / 团队协作`, `AI 旁听`, and per-member `回复后检查` controls from matter initiation, and hiding multi-user `事项范围` / `人类成员` rows when there are no other human members in the organization (observers remain configurable anytime inside an active matter via the header `协作成员` popover).
- Reuse `@pa/contracts/human-decision`'s `Clarification` (`{ question, options?, context? }`) in Role Architect's `followUpQuestions` (`meta-architect.ts`, `matter-dispatch.ts`) so discrete clarification choices render as clickable numbered options in `FloatingClarificationDock` instead of plain text inputs (fully backward compatible with string items).
- Store PA-managed `workspace`-scoped `propose_skill` outputs centrally under `.data/skills/workspaces/<workspaceId>/<name>/` (mirroring `.data/spaces/workspaces/<workspaceId>/` so multi-folder workspaces with primary + attached directories share workspace Skills without dirtying business Git working trees), mount `.data/skills/workspaces/<workspaceId>` via Pi `--skill` and `PA_MANAGED_SKILL_ROOTS`, list both PA-managed workspace Skills and repo-native `.agents/skills`/`.pi/skills` in `SkillsTrustPanel`, and default explicitly approved `propose_skill` proposals to `autonomous` trust on apply (while unreviewed disk Skills remain `confirm`).
- Upgrade `SkillProposalCard` (`apps/web/src/components/chat/SkillProposalCard.tsx`) from inline `<details>` (which caused horizontal page overflow on wide Markdown tables/scripts) to a read-only `ModalDialog` split-pane file-tree + Markdown rendered/raw preview matching `SkillsTrustPanel` (showing complete YAML frontmatter `---\nname:\ndescription:\n---` in both raw and rendered views across `SkillProposalCard` and `SkillsTrustPanel`), document the 500-char `description` limit (`maxLength: 500`) in `propose_skill` (`pa-extensions/skill-capture/pi/index.ts`), and add scope-first clarification & abstraction guidance to `skill-design` and `pa-trust-capture` Skills.
- Unify core `Matter` / `MatterMessage` DTOs (`@pa/contracts/matter`) and SSE `/api/events` event/payload contracts (`@pa/contracts/sse-events`) across server and web, replacing untyped `broadcast(string, unknown)` with `SseBroadcastFn`; update `docs/concepts/architecture.md` to separate the historical line-count snapshot from current 0.8.x ≥1,000-line files and align `extension-sdk` wording with current declarative manifest capabilities.
- Polish chat execution and message UX: raise `bash` command summary truncation in `summarizeToolArgs` from 52 to 320 chars and clamp `.exploring-label`, `.exploring-feed-text`, and `.exploring-tool-detail` to 4 lines (`chat-stream.css`) so long shell commands remain readable without overflowing; add inline `复制` on user messages and `复制 Markdown` on AI replies in `MessageFeed.tsx` backed by `writeTextToClipboard` (`clipboard.ts`) with HTTP LAN fallback.
- Isolate unbound matters into a dedicated default workspace (`~/.pa/workspaces/default`, configurable via `PA_DEFAULT_WORKSPACE_DIR`, seeded with a minimal `AGENTS.md` in `boot.ts` / `execution-context.ts`) so non-workspace matters no longer fall back to the `personal-agent` repo root or inherit its ancestor `AGENTS.md`; integrate Pi's native `~/.pi/agent/trust.json` (`readPiProjectTrustState`, `writePiProjectTrustDecision`, `resolveLocalWorkspacePiArgs`) so explicitly selected local workspaces in personal mode pass `--offline --approve` unless explicitly denied (`false`), and add a `Pi 信任` toggle in `WorkspaceDetailPanel` backed by `PATCH /api/workspaces/:id/pi-trust` (owner / `super_admin` only; cloned repos stay isolated).
- Document Pi CLI flags actually passed by PA (`--mode rpc`, `--offline`, `--approve`/`--no-approve`, `--no-extensions`, `--extension`, `--skill`, `--no-skills`, `--no-mcp`, `--no-context-files`, `--tools`, `--session`, etc.) and clarify additive vs exclusive semantics in `docs/reference/configuration.md`, `docs/tutorials/getting-started.md`, `docs/README.md`, and `packages/pi-rpc/README.md`.
- Fix LTS QA walkthrough regressions: gate `fetchOrgInvites` behind `canManageOrg` in `OrganizationDetailPanel` (eliminating `403 Forbidden` noise for `org_viewer`), align avatar color indices between `Sidebar` and `TeamView`, add `#/spaces` hash-route alias in `hashRouter.ts`, truncate `.header-humans-btn` to prevent 1072px header pill overlap, fix comma-splitting in `roles/pi-default.md` `antiJobs`, and separate `pi-default` from `business roles` count in `formatStartupBanner`.
- Establish `0.8.x` as the **LTS candidate baseline** (`docs/releases/v0.8-lts-baseline.md`, `README.md`, `docs/README.md`, `docs/concepts/architecture.md`), freezing three-ring boundaries, role/extension/storage contracts, and patch-only maintenance policy; remove remaining legacy `read_pa_help` ghost references (`pa-self-inspection/SKILL.md`, dead `WORKBENCH_HELP_PROMPT` in `workbench-help/catalog.ts`, and local READMEs).

## [0.8.2] - 2026-11-25

See the [0.8.2 release guide](docs/releases/v0.8.2.md) for downloads and upgrade instructions.

- Add `offset`/`hasMore`/`nextOffset` pagination to `list_available_skills` and explicit `hasMore=true` truncation hints to `pi-extensions/skill-catalog`, raise the compact single-line index cap to `6,500` chars (fitting full `pstack` packs without truncation), accept direct `read` of sibling `SKILL.md` files in `pstack-evidence.ts`, and capture the real-Pi runtime auditing & tuning playbook in `.agents/skills/pa-pi-runtime-tuning/SKILL.md`.
- Slim and optimize `pi-extensions/skill-catalog` for PA Web (RPC without TUI): remove TUI-oriented `list_pi_commands` and `request_pi_command` tools across runtime, registries, and docs (`worker-runner.ts`, `prompts.ts`, `types.ts`, `runtime-info.ts`, `workbench-context.ts`, `pa-extensions/skill-catalog`), switch `before_agent_start` to a compact single-line index capped at `3,600` chars with zero injection when no extra skills exist, and add `query`/`source`/`limit` filtering (omitting verbose `path` unless duplicate names exist) to `list_available_skills`.
- Decouple runtime matter-lead / internal / observer coordination from built-in business role definitions (`roles/{product-manager,engineering-manager,qa-manager,marketing-lead}.md`): keep role Markdown focused purely on domain responsibilities, methods, anti-jobs, and quality standards, and dynamically inject `## Matter lead coordination` in `prompts.ts` whenever any business role serves as the active matter lead.
- Strengthen multi-role collaboration discipline inspired by `pi-subagents`: add evidence-based filtering (`Filter findings by evidence, not by severity`, `P0/P1/P2`, explicit `BLOCK`/`OK`/`OK with notes` verdicts, `No issues found.`) to `roles/qa-manager.md` and `verifier`/`observer` prompts (`prompts.ts`), support optional per-role default `thinking` frontmatter in `RoleTemplate` (`types.ts`, `template-loader.ts`, `worker-runner.ts`), add fail-closed Space document handoff preflight (`handoffDocumentIds`) to `delegate_to_member` (`pa-extensions/delegation`, `team-tool-bridge.ts`, `delegation-runner.ts`), and ship portable `team-review-loop` workflow Skill (`pi-extensions/role-skills/skills/team-review-loop/SKILL.md`).
- Adopt lazy team capability disclosure for prompt-cache stability (`team-capabilities.ts`, `worker-runner.ts`, `team-tool-bridge.ts`, `pa-extensions/worker-runtime`): replace the ~5.5k-char full `Team capability cards` dump in `PA_TURN_CONTEXT` with a compact, cache-stable `buildCompactTeamCapabilities` colleague index (omitting volatile timestamps/turn IDs so `<pa_runtime_context>` is not re-injected on follow-up turns), and upgrade `read_team_roles` with optional `includeCapabilities: true` so leads load full scoped capability cards and past internal startup tool snapshots on demand.
- Add built-in solo Pi role `pi-default` (`roles/pi-default.md`, `roleKind: "solo"`) embodying "solo first, specialize later": disables `delegate_to_member` and multi-role team prompt/review boilerplate while preserving native Pi terminal behavior plus PA extensions (`read_space`/`save_space_page`, `propose_skill`, `visualize`, `request_clarification`, `suggest_next_steps`, `read_team_roles`/`propose_role`); isolate `solo` roles from automatic business keyword routing, default matter observers/consult rosters, initiation team panels, and RSI/Role Architect team healthchecks (`matter-repo.ts`, `team-orchestrator.ts`, `matter-initiation.ts`, `meta-architect.ts`, `team-health.ts`, `architectApi.ts`, `App.tsx`, `MatterInitiationPanel.tsx`); document solo-first adoption in `docs/guides/user-guide.md` and `docs/reference/role-design.md`; and add real-Pi side-by-side context verification `npm(0.9.x) run demo:solo` (`packages/server/src/demo/solo-vs-business-smoke.ts`).
- Upgrade **AI 团队** (`TeamView.tsx` + `MemberInspectorModal.tsx` + `team.css`) to a left-nav + right-detail split-pane layout preserving colored `BotFaceIcon` avatars and expressions, include `Role Architect` (`roles/role-architect.md`) directly in the team roster, and upgrade member skill preview popups to the split-pane file viewer with Markdown rendered/raw toggle.
- Expand Skill preview in **Settings → 技能与信任** (`GET /api/skills/trust/detail`, new `GET /api/skills/trust/native-detail`, and `SkillsTrustPanel.tsx`) to scan all safe UTF-8 files under a Skill directory (`SKILL.md`, `scripts/*`, `references/*`, `assets/*`, etc., skipping binaries/dotfiles/escaping symlinks), support read-only preview for Pi built-in and natively discovered Skills, and upgrade the preview modal to a left file-tree navigation + right content split layout with Markdown rendered/raw toggle.
- Add portable `skill-design` Skill (`pi-extensions/role-skills/skills/skill-design/SKILL.md`) distilling single-source-of-truth, trigger-first `description`, progressive disclosure, no-bandaid, and verification principles for authoring Skills; attach it to `roles/role-architect.md` and cross-reference it from `role-design`, `pa-trust-capture`, `propose_skill`, and `propose_role` (`promptGuidelines`).
- Extract `role-architect` into `roles/role-architect.md` alongside the other built-in roles, deduplicate template loading in `boot.ts` / `role-design-runner.ts`, and remove the dedicated Sidebar architect banner, TeamView「对话规划角色」button, and special-case architect composer/header badges so role design runs as a standard matter while keeping default + user-configurable role scope selection on `RoleProposalCard`.
- Add zero-dependency CSS class gate (`scripts/check-css-classes.mjs` / `npm run check:css`, wired into `npm run check`) to catch undefined JSX `className` tokens across `apps/web/src` and `pa-extensions/*/web`, and define all previously missing utility/component CSS classes (`btn-pill-primary`, `btn-pill-ghost`, `btn-danger-inline`, `skill-proposal-card`, `settings-card-*`, `md-olist`, `space-nav-*`, etc.).

## [0.8.1] - 2026-11-25

See the [0.8.1 release guide](docs/releases/v0.8.1.md) for downloads and upgrade instructions.

- Polish `SessionInsightsPanel` (`#/settings/insights`) typography and layout in `apps/web/src/styles/settings.css` to align with `SettingsView` (`ui-section` header, 4-column KPI grid, 3-column truncated recent sessions list, and inline confirmation with scan duration readout on rescan).
- Persist manual "保存文字到资料空间" links onto message `metadata.spaceDocuments` via optional `sourceMessageId` on `POST /api/spaces/:spaceId/documents` (preventing duplicate saves after reload), display target space names on `SpaceDocumentCard`, add an inline target space picker + Markdown-stripped title input in `MessageFeed`, show bundled `newSkills` summaries in `RoleCapabilityDetails`, and stop appending repo-code anti-jobs to `no_repo_docs` roles.
- Simplify role creation and team healthcheck UX and expose Pi-native role management tools (`read_team_roles` and `propose_role` in `pa-extensions/worker-runtime` + `team-tool-bridge.ts` + `worker-runner.ts` + `matter-dispatch.ts`): remove obsolete manual role-creation form (`RoleArchitectModal.tsx`) and standalone `TeamHealthcheckPanel.tsx` modal, route TeamView's「团队协作体检」into a scoped persistent `role-architect` matter, and allow any lead role (built-in `role-architect` or user-imported domain role designers) to read visible team roles/health evidence and stage role creation/adjustment proposals onto the shared `RoleProposalCard` confirmation flow.
- Add read-only `GET /api/members/:id/skills/detail` (`routes/team.ts`) with ACL checks and non-owner path redaction, make role skill chips clickable in `MemberInspectorModal` to preview `SKILL.md` and `scripts/*` in a floating `ModalDialog`, deduplicate `Anti-Jobs` from the responsibilities summary in `MemberInspectorModal`, and remove leftover workspace tool checkboxes from `RoleProposalCard`.
- Refine Role Architect two-stage rhythm and chat UX: instruct `ARCHITECT_SYSTEM_INSTRUCTIONS` (`meta-architect.ts`) to separate clarification turns from full proposal turns and avoid asking users to micromanage `read`/`write`/`bash` permissions (since roles share Pi's default runtime tools), hide duplicate inline `HumanDecisionCard` answer inputs when `FloatingClarificationDock` is active for that message, collapse premature `RoleProposalCard` drafts during pending clarification, and replace no-op `X → X` tool pills with clean responsibility badges.
- Adopt Pi-native deliverable patterns inspired by ThinkRail's `outputs` (`present_files`): add pointer-based `sourceDir` folder import (`readWorkspaceFolder` with workspace containment, noise/secret exclusion, and all-or-nothing batch refusal reporting) plus tool-bound `promptSnippet`/`promptGuidelines` to `pa-extensions/space/pi` (`save_space_page`).
- Surface Pi natively discovered Skills alongside PA-managed Skills in **Settings → 技能与信任**: add `PiNativeSkillDto`, `PiRpcWorker.getCommands()`, and `readPiDiscoveredSkills()` in `@pa/pi-rpc` (querying Pi RPC `get_commands` directly with zero host FS scanning and 30s TTL caching), return `piNativeSkills` from `GET /api/skills/trust` with non-owner path redaction, and render a read-only filterable "Pi 原生发现技能" section in `SkillsTrustPanel.tsx`.
- Upgrade `PA_LOCAL_PI_RESOURCES` to a tri-state policy (`auto` | `1`/`always` | `0`/`off`) across `boot.ts`, `app.ts`, `dispatch-runner.ts`, `worker-runner.ts`, and `runtime-info.ts` so team/authenticated/LAN hosts can explicitly inherit curated host `~/.pi` extensions and packages (`--offline`) while keeping managed cloned workspaces isolated (`--no-extensions --no-approve`).
- Align Pi invocation isolation policies with actual Pi-native runtime behavior: remove obsolete `distill` and redundant `architect-matter` entries from `RuntimeIsolationMode` (`runtime-info.ts` / `apps/web/src/api/runtime.ts`), surface Pi CLI flag boundaries (`--offline` local inheritance vs `--no-extensions` + tenant `--skill`) and Four-Step Trust `tool_call` gates on `worker`, and tighten standalone `meta-architect.ts` (`architect-aux`) tool access from `--tools *` to read-only `--tools read,grep,find,ls`.
- Polish Web UX for `propose_skill`, Four-Step Trust, and Session Insights: add ACL-enforced `GET /api/skills/trust/detail` (`ManagedSkillDetailDto`) and inline `SKILL.md` / `scripts/*` preview in `SkillsTrustPanel`, add command previews and visual button hierarchy to Step 3 `DialogBroker` script approval cards in `MessageFeed`, link applied `SkillProposalCard` items directly to `#/settings/skills` with immediate refresh, add one-click "去沉淀为 Skill / 发起排查" and "打开事项" actions to `SessionInsightsPanel`, and expose `技能与信任` / `运行洞察` shortcuts in the Sidebar footer menu.
- Connect deterministic Pi `session-insights` findings (`kind: "insight"`) and Four-Step Trust skill telemetry (`kind: "skill_trust"`) into `collectTeamHealthEvidence` (`packages/server/src/orchestrator/rsi/team-health.ts`) with strict org/personal/workspace isolation, update built-in roles (`engineering-manager.md`, `product-manager.md`) to reference `propose_skill` + scoped Skills, and document the Pi-native Roles + RSI closed loop in `docs/reference/role-design.md`.
- Upgrade real-LLM verification demos under `packages/server/src/demo/`: expand `rsi-smoke.ts` (`demo:rsi` / `demo:trust`) to verify the full 3-turn Four-Step Trust loop (`propose_skill` + `scripts/*` → disk save → Step 3 `tool_call` confirm & promote → Step 4 autonomous run + `session-insights`), add `pi-native-smoke.ts` (`demo:pi-native`) verifying `<pa_docs>` native `read`, `visualize`, `suggest_next_steps`, and real-session `session-insights`, fix `orchestrator.shutdown()` teardown in `team-smoke.ts` / `team-capabilities-smoke.ts`, and canonicalize symlinked roots (`realpathSync`) in `pa-extensions/skill-capture/pi/skill-trust-gate.ts`.
- Add Pi-native post-compaction continuity (`pa-extensions/worker-runtime/pi/compaction-carryover.ts` wired to `session_compact`, adapted in spirit from ThinkRail's `skillCarryover.ts` under Apache-2.0) to restore adopted `SKILL.md` bodies within a bounded budget and preserve Space document & delegation anchors across long persistent role sessions.
- Add portable `pi-extensions/next-steps` and dual-half `pa-extensions/next-steps` (`@pa/contracts/next-steps`, adapted in spirit from `@thinkrail/pi-next-steps` under Apache-2.0) registering `suggest_next_steps` on lead workers and rendering one-click next-step chips above `ComposerDock` (Click to send, Shift+Click to edit).
- Complete Steps 3 & 4 of the Four-Step Trust progression: add `skill_trust_policies` SQLite table (`@pa/contracts/skill-trust`, `SkillTrustRepo`), Pi-native `tool_call` script execution gate in `pa-extensions/skill-capture/pi/` (`confirm` via native `ctx.ui.select` / `DialogBroker` with one-click promotion to `autonomous`, `disabled` blocking, and run telemetry), ACL-enforced `GET/PATCH /api/skills/trust`, and Web **Settings → 技能与信任** (`SkillsTrustPanel.tsx`).
- Enhance `pa-extensions/delegation/web` and `pa-extensions/space/web` tool summaries to clearly display `[独立验收]`, target colleagues, and Space document types/titles in execution records.

## [0.8.0] - 2026-11-24

See the [0.8.0 release guide](docs/releases/v0.8.0.md) for downloads and upgrade instructions.

- Replace legacy `Personal Agent V4 workbench listening` startup line with a Pi-style startup banner (`formatStartupBanner` in `packages/server/src/server/boot.ts`) showing version, personal/team mode, Pi CLI & Node version, local Pi resource inheritance, docs/examples/DB/session paths, registered workspaces, roles, and loaded extensions, while filtering out proxy TUN (`198.18.0.0/15`) and APIPA (`169.254.0.0/16`) addresses from LAN URLs.
- Remove legacy SQLite `member_memories` / `memory_applications` / `space_document_memory_*` tables, `memory-repo.ts` / `turn-outcome-repo.ts` / `space-feedback-votes.ts`, `rsi/distiller.ts`, `/api/memories` & `/api/rsi/distill` routes, prompt memory injection, and Web `ExperienceReviewPanel` / `useRsiDistill` / `memoriesByMember` UI plumbing after unifying reusable capture onto `propose_skill` (`space_document_feedback` and `team-health.ts` remain intact).
- Add Pi-style `<pa_docs>` dual documentation pointer in `pa-extensions/worker-runtime/pi/index.ts` (mirroring Pi's `<docs>` section, always enabled with `PA_DEPLOYMENT_MODE` for both local and multi-tenant workers) alongside runnable `examples/` (`hello-card` dual-half external extension, `repo-preflight` Skill + script, `security-reviewer.md` role template) shipped identically in both `git clone` checkouts and extracted `prebuilt.tar.gz` archives and verified by `scripts/check-server-startup.mjs`.
- Retire redundant `read_pa_help` tool and `pa-extensions/workbench-help` extension in favor of `<pa_docs>` native `read`, `pa-self-inspection`, `read_space`, and feeding pending human decisions directly into `turnContext`.
- Add deterministic local-only Pi Session Insights engine (`@pa/contracts/session-insights`, `packages/server/src/orchestrator/runtime/session-insights.ts`, adapted in spirit from JetBrains ThinkRail's `@thinkrail/pi-session-insights` under Apache-2.0) with privacy redaction, ACL-scoped `GET /api/runtime/insights`, Web **Settings → 运行洞察** panel (`SessionInsightsPanel.tsx`), and `--insights` support in `.agents/skills/pa-matter-retrospective/scripts/inspect-matter.mjs`.
- Add host self-inspection Skill suite `pa-extensions/self-inspect` (`pa-self-inspection` SKILL.md, progressive `reference/architecture-map.md` & `reference/runtime-troubleshooting.md`, and standalone read-only `scripts/session-insights.mjs` CLI) mounted on all workers to progressively inspect PA itself.
- Close the native Pi Skill discovery loop: `worker-runner.ts` now mounts existing scoped Skill roots (`.data/skills/global`, `orgs/<orgId>`, `users/<userId>`) via `--skill` with strict tenant isolation so Skills approved via `propose_skill` are immediately discovered on subsequent turns.
- Upgrade `pa-extensions/workflow` with a Pi-native `before_agent_start` routing hook (`pa-extensions/workflow/pi/index.ts`) and add the `pa-trust-capture` workflow Skill for Step 2 of the Four-Step Trust progression (`propose_skill` + `scripts/*`).
- Unify model-facing reusable capture onto disk-persisted `propose_skill` (`SKILL.md` + optional executable `scripts/*` under `.data/skills/` or `<workspace>/.agents/skills/`, retiring the overlapping `propose_experience` tool without migrating historical `member_memories` rows) and stage `propose_skill` proposals abort-safely until clean turn completion.
- Relocate PA host-bridge Pi entries out of portable `pi-extensions/` and split monolithic `team-extension` into 5 focused, on-demand `pa-extensions/*` packages (`worker-runtime`, `workbench-help`, `space`, `delegation`, `skill-capture`), each with isolated `pi/`, `server/`, and `web/` halves enforced by `check:boundaries`.
- Add `toolRenderers` extension seam to `@pa/extension-api/web`, `@pa/extension-sdk/web`, `apps/web/src/extensions/registry.ts`, and `ExploringStatus.tsx`.
- Port and adapt `@thinkrail/pi-visualize` (Apache-2.0) into zero-dependency portable `pi-extensions/visualize` and dual-half `pa-extensions/visualize` (`VisualizationCard` for Mermaid diagrams, side-by-side option comparisons, and file previews).
- Implement `propose_skill` end-to-end (shared `@pa/contracts/skill-proposal`, Pi team tool, bridge validation, scoped atomic `SKILL.md` + `scripts/*` disk writer, `POST /api/matters/:matterId/messages/:messageId/skill-proposals`, web `toolRenderers` preview, and interactive `SkillProposalCard` confirmation UI).
- Parameterize `apps/web` HTTP/SSE host endpoint resolution (`getApiBaseUrl`, `setApiBaseUrl`, `resolveApiUrl` in `apps/web/src/api/client.ts`), add root and per-view `ErrorBoundary` isolation, extract business-agnostic UI primitives (`apps/web/src/primitives/`, including lightweight `SettingsKit`), organize top-level route pages into `apps/web/src/views/`, and enforce `apps/web` internal unidirectional boundaries in `check:boundaries`.
- Enforce unidirectional internal module boundaries inside `packages/server/src` (`roles`/`storage`/`rpc`/`orchestrator`/`extensions` → `server/` composition root; leaf `subprocess/` & `log/`; isolated `demo/`), and add `@pa/server/build-support` as the single runtime asset manifest.
- Add bounded child-process runner (`packages/server/src/subprocess/index.ts`) with timeout/AbortSignal process-group cleanup and lightweight rotating structured JSONL logger (`packages/server/src/log/index.ts`), wired into `git-clone.ts` and `boot.ts`.
- Unify `packages/server/src/pa-extensions/` into `packages/server/src/extensions/` with a single barrel, and organize `packages/server/src/orchestrator/` into cohesive domain subdomains (`execution/`, `architect/`, `rsi/`, `runtime/`).
- Extract pure Pi RPC subprocess session primitives into `@pa/pi-rpc` (`packages/pi-rpc`), cleanly separating session lifecycle primitives from PA business orchestration and team tools.
- Introduce curated external extension SDK `@pa/extension-sdk` (`packages/extension-sdk`, API `1.0`) alongside internal `@pa/extension-api`, explicitly isolating host-internal fields (`builtinPiEntry`, `workflowRule`, `supersedesPackages`).
- Add PA-specific host workflow package `pa-extensions/workflow` (`pa-team-collaboration`, `pa-space-deliverables`, `pa-external-repo-evidence` on-demand Skills + thin 3-line routing rule) and slim `packages/server/src/orchestrator/prompts.ts` following "Influence by feeding, never by assembling".
- Refactor repository into a Three-Ring multi-package npm workspace layout (`packages/contracts`, `packages/extension-api`, `packages/server`, `apps/web`, thin launcher `apps/cli`) while preserving Pi RPC subprocess execution, "Influence by feeding, never by assembling", and native Pi package reuse.
- Extract dual-half PA host extensions under `pa-extensions/*` (`human-question`, `web-access`, `team-extension`, `skill-catalog`), each split into strictly isolated `./server` and `./web` entrypoints composed via static registries (`packages/server/src/extensions/registry.ts` and `apps/web/src/extensions/registry.ts`).
- Add automated module boundary gate (`scripts/check-module-boundaries.mjs` / `npm run check:boundaries`, included in `npm run check`) and unit tests enforcing Three-Ring, dual-half extension, and portable `pi-extensions/*` isolation.
- Bundle `apps/cli/src/main.ts` into self-contained `apps/cli/dist/main.js` via `npm run build:cli` so prebuilt release archives run without `node_modules`.

## [0.7.1] - 2026-11-24

See the [0.7.1 release guide](docs/releases/v0.7.1.md) for downloads and upgrade instructions.

- Normalize `/skill:` prefixes in `load_available_skill`, expose clean skill `name` entries without terminal slash instructions in `skill-catalog`, and compact per-turn execution records in `ExploringStatus` to single-line rows.

- Package built-in role methodology Skills as a standard Pi Package under `pi-extensions/role-skills` (`pa-role-skills`), mount it natively on Pi workers, and include `source` metadata in `skill-catalog` command and resource listings.

- Add a dedicated Account page (`#/account`, opened from the bottom-left sidebar user button) with personal Access Token management supporting `read`/`full` scopes, optional organization and workspace scope restrictions (defaulting to the user's own access scope), and one-click revocation.

- Add a read-only retrospective inspection script for `pa-matter-retrospective` supporting local loopback HTTP, authenticated email/password or Bearer token login, and automatic local SQLite read-only fallback.

- Present Pi Skill and extension command descriptions to AI roles and allow commands to be submitted with explicit unconfirmed outcome.

- Show per-turn tool calls and actual Skill reads, including completion status, in execution progress.

- Remove the pstack-specific runtime, settings and loader; use Pi-managed Skills and the shared skill catalog.

- Let AI roles discover and choose Pi-installed Skills, including manual-only Skills, without forcing a pstack mode.

- Add a reusable project skill for reviewing matter evidence, runtime capabilities, and architectural improvements.

- Share configured runtime tools and plugins across AI role execution modes; retain matter roster and collaboration ownership rules, and remove per-role web access controls.

- Report GitHub fetch evidence and temporary clone lifetime, and guide resumed sessions when a prior clone path no longer exists.

- Provide scoped team capability cards to leads, distinguish historical startup manifests from observed tool calls, and correct workspace and isolation guidance.

- Add a server directory browser for workspace registration and attached folders, with organization permissions and local path policy checks.

## [0.7.0] - 2026-11-23

- Make the new-matter AI formation recommendation visible before typing and consistently offer optional repository reading.

- Identify team collaboration health checks under the independent Role Architect isolation policy.

- Show workbench and administrator action notifications as a floating overlay without shifting page content.

- Fix organization creation and editing form fields wrapping into each other.

- Restrict observer and independent verification workers to configured read tools, excluding shell, MCP and operator extensions; clarify runtime isolation and role architect modes in Settings.

- Update review scenarios to read and revise the seeded Space document by ID and revision.

- Make the real-model review turn timeout configurable and record it in the comparison evidence.

- Add an isolated real-model Space workflow covering account access, document history, feedback, conflicts and private preview; retain Space repositories inside demo evidence directories.

- Remove the built-in feedback-box demo, its dedicated endpoint, workspace setup, guide and smoke command.

- Remove obsolete per-member model metadata; active model selection remains scoped to matter, organization role, and platform settings.

- Remove obsolete execution-confirmation compatibility; human decisions use planning and role clarification.

- Remove the historical delivered matter status; documents and their feedback live in Spaces.

- Remove the legacy collaborators table and derive matter participants from account and organization membership.

- Remove legacy collaborator-token authentication and management endpoints; account sessions and organization membership govern collaboration.

- Remove collaborator-token login from the account login endpoint; registered accounts use email and password.

- Remove legacy LAN-token sign-in and collaborator invitation controls from the workbench; organization invitations use registered accounts.

- Use explicit turn references for delegation boards and remove obsolete role-heading and starter-task compatibility paths.

- Drop the legacy deliverables table and repository; team health and review demos now use Git-backed Space documents and feedback.

- Remove the legacy deliverables listing API and seed the isolated team sandbox with versioned Space documents.

- Remove legacy deliverables from matter and bootstrap responses and render only saved Space documents in the workbench.

- Remove the legacy deliverable reference from memory records and experience review; memories link to their source matter.

- Scope preview services to matters instead of legacy deliverable IDs, including list, stop and event permissions.

- Remove the legacy deliverable feedback endpoint; Space document feedback records ratings against Git commits.

- Reflect on the current matter and accessible Space documents instead of selecting a legacy deliverable version.

- Start the 0.7.0 fresh-data baseline: initialize a complete schema without historical migrations, reject existing databases without modifying them, and remove DB-backed Space pages and flat Space/upload storage fallback.
- Enforce matter visibility when listing or accessing linked Space documents and when AI roles use Space tools.
- Add per-commit Space feedback, with reviewer-specific ratings linked to the memories applied for that document version.
- Run the offline suite with a temporary Pi configuration directory so installed local extensions do not affect fixtures.
- Isolate Space static previews with a browser CSP sandbox, and validate every folder batch path before writing any file. Correct Space schema and Web Access setup documentation.
- Switch `pi-web-access` role permissions to default-allow for all business AI roles (including newly created roles) via `webAccessDeniedRoles` opt-out denylist, while gracefully skipping web access when `pi-web-access` is not installed.
- Co-locate `.env` credentials and live connectivity testing inside each corresponding extension card in Settings (`pi-web-access` embeds `EXA_API_KEY`/`DEEPSEEK_API_KEY`/`MOONSHOT_API_KEY` + `POST /api/admin/runtime/web-access/test` live search test; `SystemOneSettings` embeds `TYPESAFE_API_KEY` + enable/disable switch + `POST /api/admin/runtime/system-one/test` connectivity check), keeping "运行配置" strictly read-only.
- Support DeepSeek Search (`DEEPSEEK_API_KEY`) in `.env` credentials management and `pi-web-access`, add a root `.env.example` template for users and developers, add a configurable `webSearchProvider` setting (`auto` / `deepseek` / `exa` / `kimi`, defaulting to `auto` with priority `EXA_API_KEY → DEEPSEEK_API_KEY → MOONSHOT_API_KEY`) injected via `PA_WEB_SEARCH_PROVIDER` into `web_search` calls, and unify extension action buttons (`PstackSettings` and `WebAccessSettings`) onto dedicated left-aligned action rows with clear "保存配置" + unsaved-changes hints.
- Add super-admin `systemOneEnabled` policy switch (default `false` / disabled) in `PlatformSettings`, `PATCH /api/admin/settings`, and `AdminView` with live hot-reload on `orchestrator.setClassifier(...)` (and respecting the switch on server startup and `.env` key updates); when disabled, conversation intent routing and matter initiation cleanly fall back to isolated Pi decisions and local rules so all business workflows continue unaffected.
- Make matter archiving strictly lossless and read-only: require secondary confirmation (`ModalDialog`) for both archiving and restoring matters (from Sidebar or ChatStage), replace the active composer on archived matters with a read-only archived status bar (with "恢复事项" and "+ 新建事项"), and reject new messages to archived matters with HTTP `409` on the server.
- Polish `SpacePages` navigation & reading ergonomics: default `#/deliverables` to the cross-space "最近修改" view when documents exist, add a `收起导航目录` / `展开导航目录` toggle to hide the outer two navigation columns for full-width reading and file-tree browsing, and keep the empty-space fold count stable when selecting an empty space.
- Support folder-kind Space entries (`entry_kind: 'file' | 'folder'`) under each semantic `docType` directory (`<typeDir>/<docId>/` with `README.md` and native entry-level `.gitignore`): add single & batch sub-file CRUD (`GET/PUT/DELETE /api/spaces/documents/:docId/files`), `extraFiles` multi-file creation, single-file-to-folder promotion (`POST /api/spaces/documents/:docId/promote`), ACL-guarded static site preview (`GET /api/spaces/documents/:docId/preview/*`), multi-file & nested-directory `files` / `subPath` / `entryKind` parameters on Pi `save_space_page` and `read_space`, and a recursive collapsible left-right directory tree with explicit `+ 新建子目录` + batch multi-file add (`SpaceFolderFilesPanel`) in `SpacePages` and `MatterDocSidePane`.
- Add semantic `docType` classification (`plan`, `spec`, `decision`, `rule`, `note`) to Space documents with automatic Git subdirectory storage (`plans/`, `specs/`, `decisions/`, `rules/`, `notes/`): add `docType` support to `save_space_page` / `read_space` tools and `/api/spaces/*`, add cross-space `GET /api/spaces/recent` + "最近修改" view and horizontal type-filter pills in `SpacePages`, show type badges in `MatterDocSidePane` / `SpaceDocumentCard`, and gate "确认并推进" strictly to latest-turn `plan` documents.
- Split organization & human membership management out of "我的团队" into a dedicated two-column **组织** top-level menu (`#/organizations`, `OrganizationsView` + `OrganizationDetailPanel`) with inline sub-tabs for members/invites, per-org AI role activation & default primary contact, and linked workspaces; slim down `#/team` into **AI 团队** focused on AI roles, experience curation, and healthcheck, and move card experience badges into the bottom metadata row so long role names no longer truncate.
- Unify the "项目仓库与资料" view into a clean two-column **工作区** (`MaterialsView` + `WorkspaceDetailPanel`) modeled after Spaces: simplify sidebar navigation to "工作区", group workspaces by organization on the left with active matter counts, refine 4px spacing, aligned folder Rules/Skills toggle columns, and Markdown-stripped rule previews, and show inline multi-folder configuration, Rules/Skills token budget breakdowns, and live workspace activity (active matters + workspace space documents) on the right.
- Support multi-folder workspaces (`workspace_folders`) with cross-folder Rules (`AGENTS.md`/`CLAUDE.md`) and Skills (`.agents/skills`/`.pi/skills`) discovery, token budget governance (20,000-token default with automatic path-pointer demotion for oversized attached rules), and native Pi `--skill` + `before_agent_start` `contextFiles` injection.
- Organize `.data/` storage by scope and lifecycle: store Pi sessions in native `--<encoded-cwd>--/` subdirectories matching `~/.pi/agent/sessions/`, scope `.data/spaces/` into `orgs/`, `workspaces/`, `users/`, `members/`, and `custom/`, bucket new uploads under `.data/uploads/YYYY-MM/`, and clearly distinguish core assets vs. rebuildable runtime state in docs.
- Persist completed-turn `progressSnapshot` (`outcome: "completed"`) on AI replies as a default-collapsed "执行过程" bar, raise per-turn `recentLogs` retention from 6 to 60 entries, and make the `.exploring-feed` activity list scrollable within its compact height during and after execution.
- Add a right-hand split Space Document Pane (`MatterDocSidePane`) inside matter chats with multi-tab switching, live SSE refresh, vertical inline Git editing (`.space-editor-form`), and a top-level `正文` / `变更对比` mode switch (with side-doc, clarification, and card logic modularized into `useMatterSideDocs`, `useActiveClarification`, and `SpaceDocumentCard`); upgrade chat space document pills into focused cards ("查看全文" opens the content view, "查看变更" jumps straight to the Diff view, without an unconditional "确认并推进" button on ordinary documents); and dock pending human clarifications above the composer (`FloatingClarificationDock`) with `1/N` multi-question pagination, numbered options, custom input, and skip/submit.
- Replace DB-only space pages and the redundant "成果与版本" dual tab with Git-backed Spaces (`<dataDir>/spaces/<spaceId>/`): automatically provision default Git repositories for organizations, workspaces, human users (isolating private matters), and AI roles, plus user-created custom spaces with Git commit history, unified diff viewing, and optional document links to `(org, workspace, relativePath/URL)`; keep business repo `write`/`edit` changes inside the business repo without duplicating them into spaces; and feed space documents directly into matter RSI distillation.
- Apply model and thinking-level choices immediately when composing a new matter, so the selected model appears in the composer and is included when the matter is created.
- Enable `fetch_content` alongside `web_search` and `get_search_content` for roles granted `pi-web-access`, while stripping per-call `proxy` overrides on both `web_search` and `fetch_content`.
- Inject whitelisted `.env` search credentials (`EXA_API_KEY`, `MOONSHOT_API_KEY`) only into Pi workers granted `pi-web-access`, and add an admin-only `.env 密钥配置` section in Settings (`PATCH /api/admin/runtime/env`) to save/clear `TYPESAFE_API_KEY`, `EXA_API_KEY`, and `MOONSHOT_API_KEY` with hot-reload and no plaintext readback.
- Clear inherited `PI_OFFLINE`, increase install output buffer, and surface the underlying `pi install` error summary when installing `pi-web-access` or `pstack` from workbench settings.

## [0.6.4] - 2026-11-22

See the [0.6.4 release guide](docs/releases/v0.6.4.md) for downloads and upgrade instructions.

- Default new matters from `+` to the current organization's primary contact, carry over the active matter's team configuration (organization, repository, lead, model override, delegation/observer roster, visibility, and human collaborators) when clicking `+ 新事项` inside a matter, keep all business roles visible when auto-matching the lead, and display the fallback default model in the model picker when auto-matching.
- Omit the idle `open` status line from sidebar matter tooltips (showing status only when running, waiting for confirmation, delivered, or archived) and collapse the sidebar role grid to 2 rows with an expandable `+N` tile when there are more than 8 business roles.
- Compact sidebar matter rows into a single line with status indicator, title, and hover tooltip for organization, repository, and status.
- Redesign the left sidebar: support toggling matters between reverse-chronological order and organization/repository grouping, add logical matter archiving/restoring (`PATCH /api/matters/:id` with `status: "archived" | "open"`) plus an Archived tab, and compact the footer to a single status/user/Settings bar that expands the workbench navigation menu in a popover.
- Preserve text contrast when hovering over a selected human-decision option chip.
- Remove the discussion-vs-execution split in unified matter conversations: run each AI role directly with its configured tools, skills, and `request_clarification` in a single persistent lead Pi session, let the role decide whether to answer, act, or ask for human clarification, and limit pre-routing to roster lookups, workbench help context, and initial role matching.
- Streamline execution confirmation and human-decision cards: hide redundant placeholder text bubbles, include a preview of the triggering message on execution confirmations, distinguish confirmation cards from AI clarification cards, and replace radio lists with clickable option chips plus inline reply input.
- Have the matter lead answer workbench questions using the conversation and the relevant PA reference.
- Keep the selected AI roster when creating a matter. Include the creator automatically and show them as the initiator.
- Make the matter lead the default responder in the shared composer. Address people and AI members explicitly with `@`.
- Limit the AI observer switch to proactive contributions. Preserve the observer list and the lead's delegation settings when toggling it.

- Answer questions about AI tools with the role's observed runtime tools and clarify when Human Question is available.
- Let users try the decision-card form from workbench help without creating a live decision.
- Answer workbench questions from the installed guide and current matter records. Give AI roles read-only access to the same guide, pending decisions, published deliverables, and visible participation data.
- Include the decision SDK and its license in the prebuilt package so it starts without npm dependencies.

- Answer informational questions about confirmation flows directly and omit the discussion badge on execution confirmation cards.

- Use System One for conversation intent, live roster questions, and automatic role routing when `TYPESAFE_API_KEY` is configured. Fall back to isolated Pi decisions and then to local rules.
- Analyze new-matter participation on request. Generate role drafts with Pi and fall back to local drafts when the model is unavailable.

- Install pi-web-access through Pi and let administrators enable web search for selected AI roles. Use the search provider independently of the role's chat model.
- Group the host-side web search integration under `src/pa-extensions/web-access/`.
- Move the host-side pstack and team extension setup into `src/pa-extensions/`.
- Extract clarification into a standalone Pi question extension and keep durable decisions and delegation handoffs in PA.
- Document the host-side extension entry points, runtime conditions, and verification commands.

- Keep the Pi-side team and pstack extensions together under `pi-extensions/`. Document how PA loads them and how extensions can depend on each other.

- Use Pi to install and update pstack. Enable an existing methods package in workbench settings and expose the read-only adapter as a standalone Pi extension.

- Detect the service account’s globally installed pstack. Install it through Pi from workbench settings if needed, then enable it for PA.

- Check Pi CLI availability and version at workbench startup.

## [0.6.3] - 2026-11-21

See the [0.6.3 release guide](docs/releases/v0.6.3.md) for downloads and upgrade instructions.

- Document how to reference another repository and how Pi project trust affects resource loading in RPC mode.

- Restore unsent text and attachments when switching between matters in the workbench.

- Show the organization and repository in each recent matter. Open the current matter’s deliverables and version history from the chat header.

- Use one composer to discuss and assign work. Mention an AI role to direct the current message, let AI respond or execute based on the request, and ask for a decision when authorization is unclear. Move delegation and after-reply checks into member settings.

- Document when AI leads, consulted members, and observers start or resume their Pi sessions.

- Preserve the model request prefix when matter membership, relevant experience, or repository listings change. Append updated context to the existing Pi session and report cached input for the first request with usage and for the worker turn.

- Answer explicit current-members questions in team discussion from the live matter roster. Give the current roster precedence over older plans in agent prompts.

- Label the new-matter model picker as an action and explain which role settings apply when the lead is matched automatically.

- Show the role that was running when a team discussion failed in its progress snapshot.

- Keep the team discussion draft free of stray `@` when toggling the role picker. Close the picker when clicking outside.

- Show pending human decisions in the matter, with an assigned responder, answer history, and continuation. Route AI colleagues’ questions through their delegator and record who approved each role proposal.

- Route explicit requests to create AI roles to Role Architect in the current matter. Show clarifications as text with an explicit reply, simplify proposal review, and make confirmed consulting roles immediately available in the matter.

- Record independent verification for exact commits, workspace text files, and staged document drafts. Keep reviewed drafts tied to the verified content, show stalled work during execution, and filter the delegation board by branch, member, or review.

- Give each conversation turn a delegation board with numbered assignments and replies. Show live caller-to-member paths, including nested handoffs, and link the graph back to the original assignment.

- Show model settings in anchored popovers and let Role Architect conversations select their own model.

- Filter all model pickers by provider and search by model name or ID. Place the matter model control next to the send button.

- Move provider, model, and thinking settings out of role packages. Configure defaults for the workbench or for each organization role, and override the lead model from the matter composer. Use the service account’s Pi default when no override is set.

- Document prebuilt installation, authenticated team deployment, and contributor setup with the sample-data workbench.

- Organize the [documentation](docs/README.md) around reader tasks. Give first-time users, workbench members, team administrators, and contributors separate entry points.

## [0.6.2] - 2026-11-20

See the [0.6.2 release guide](docs/releases/v0.6.2.md) for downloads and upgrade instructions.

- Reuse Pi’s enabled user resources and trusted repository settings for business turns started by the local owner on a loopback-only personal workbench. Keep inherited-resource sessions separate from explicitly configured sessions.
- Fade between workbench pages, deliverable details and collaboration panels. Keep navigation immediate when reduced motion is requested or the browser lacks View Transitions.
- Group the composer draft and new-matter controls in `ChatStage`. Simplify setup and team instructions while retaining the existing guide links.
- Keep timer ticks inside `ElapsedTimer`. Keep the memoized sidebar independent of streamed text deltas, and skip layout for off-screen matter rows while preserving their focus rings.
- Apply web interface audit fixes: honor `prefers-reduced-motion` for run, step and matter pulse animations, replace `transition: all` with explicit properties, contain scroll chaining in modals, drawers, roster and mention menus, restore a visible focus ring on the roster search, add `name`/`autoComplete`/`spellCheck` to sign-in, registration, invite and pstack URL inputs, set thumbnail dimensions, and use `…` in loading text and placeholders.
- Tighten responsibility boundaries across `ChatStage`, `web/src/utils`, and `PiRpcWorker`: extract per-matter bounded scroll state (`useChatScroll.ts`), participant/roster projection (`useChatStageParticipants.ts`), and abortable attachment preview modals ([AttachmentPreviewModals.tsx](apps/web/src/components/chat/AttachmentPreviewModals.tsx)) out of `ChatStage.tsx`; split [utils.ts](apps/web/src/utils.ts) into domain modules under `web/src/utils/`; and guard [PiRpcWorker](packages/server/src/rpc/pi-rpc-worker.ts) against overlapping `runPromptAndWait` calls while preserving dynamic `setDialogHandler` updates.
- Commit workspace configuration and restricted access grants together. Reject organization changes for workspaces with matters, experience, execution history, or existing grants. Suppress workspace-private experience when legacy records show conflicting organization ownership.
- Run versioned SQLite migrations in a transaction. Restore legacy workspace and experience foreign keys, preserve saved Git author names, and remove deleted roles from matter rosters.
- Allow one accepted replacement per experience. Keep competing candidates out of execution context until an applicable replacement is verified.
- Split HTTP routes, turn dispatch, web API clients, workbench state and styles into modules by responsibility. See the current [architecture overview](docs/concepts/architecture.md).
- Switch an organization's primary AI contact without resaving its roster. Preserve existing provider, model, thinking and Git overrides, and save roster and Git policy changes in one transaction.
- Keep delivered matters and saved replies intact if a discussion reply fails. Attribute the failure to the message that started that discussion.
- Append role instructions through Pi's structured prompt options so workspace filtering and later extension contributions are both retained.

## [0.6.1] - 2026-11-19

See the [0.6.1 release guide](docs/releases/v0.6.1.md) for downloads, upgrade instructions, and validation.

- Separate on-demand consultation from observer review. Both can be assigned to the same role, and switching collaboration scope preserves the observer selection.
- Add opt-in AI participation in team discussions with role mentions and separate Pi sessions. Discussion keeps the role's configured tools for checking facts and leaves formal publication and experience proposals to dispatch turns.
- Default AI Git commits to the repository directory's own `git config` identity instead of injecting per-role `GIT_AUTHOR_*`/`GIT_COMMITTER_*`, and add organization-level opt-in `useRoleGitIdentity` toggle (`organizations.use_role_git_identity`, default `false`) plus per-org enabled AI role `gitNameOverride` / `gitEmailOverride` configuration (`organization_ai_roles.{git_name_override,git_email_override}`) across [database.ts](packages/server/src/storage/database.ts), [organization-repo.ts](packages/server/src/storage/repos/organization-repo.ts), [org-rbac-repo.ts](packages/server/src/storage/repos/org-rbac-repo.ts), `worker-runner.ts`, `prompts.ts`, `team-orchestrator.ts`, [deliverables-orgs.ts](packages/server/src/server/routes/deliverables-orgs.ts), [auth-collaborators.ts](packages/server/src/server/routes/auth-collaborators.ts), `OrganizationsSection.tsx`, `TeamView.tsx`, `MemberInspectorModal.tsx`, [utils.ts](apps/web/src/utils.ts), and `account-admin.css`, verified by `phase2-orchestrator.test.ts`, `server-collaboration.test.ts`, and [web-utils.test.ts](test/web-utils.test.ts).
- Add a visible organization-aware Primary Contact switcher directly in the `AI 业务团队成员` header bar and card menu in `TeamView.tsx`, `MemberCard.tsx`, `MemberInspectorModal.tsx`, [App.tsx](apps/web/src/App.tsx), [utils.ts](apps/web/src/utils.ts), and `team.css` (`resolveEffectivePrimaryContactId` & `applyPrimaryContactToMembers`), empowering `org_owner`, `org_admin`, and `super_admin` to switch per-org (`PUT /api/organizations/:id/ai-roles`) or global (`POST /api/members/:id/primary`) primary AI contacts and projecting the active organization's primary contact across team badges, chat header, and new-matter defaults, covered by [web-utils.test.ts](test/web-utils.test.ts).
- Document `npm run start:team:sandbox` preset accounts, CLI flags, seeded deliverable scenarios, and `.data/` vs sandbox verification rules in [AGENTS.md](AGENTS.md), [development.md](docs/guides/development.md), [web/README.md](apps/web/README.md), and [scripts/README.md](scripts/README.md); add `canManage` read-only gating inside `apps/web/src/components/ExperienceReviewPanel.tsx` (passed from `DeliverableCard.tsx`) so non-managers and `org_viewer` do not see verify/evaluate/edit/reject buttons; add `Cache-Control: no-store` for unhashed built web assets in [http.ts](packages/server/src/server/http.ts); and use valid `"efficiency"` memory category in [start-team-sandbox.mjs](scripts/start-team-sandbox.mjs).
- Add isolated Team Edition sandbox launcher `npm run start:team:sandbox` ([start-team-sandbox.mjs](scripts/start-team-sandbox.mjs)) and `PA_SESSION_DIR` isolation in [main.ts](apps/cli/src/main.ts): seeds a disposable multi-org workbench (`PA_REQUIRE_AUTH=1`) with super admin, pending applicant, `org_owner`/`org_admin`/`org_member`/`org_viewer` accounts, open/restricted repos, `org` & `private` matters, `V1 → V2` multi-version deliverables, feedback ratings, candidate/verified memories, and an org invite link without modifying the standard login UI or `.data/`, covered by [multi-tenant-access.test.ts](test/security/multi-tenant-access.test.ts).
- Add Deliverables Library (`#/deliverables`) organization filtering (`orgFilter` with cascading project filter and visibility scope filter), inline visibility scope switching (`org` / `private` for creators, `org_owner`, `org_admin`, and `super_admin`), org-filtered preview controls, and end-to-end ACL enforcement across `GET /api/deliverables{,/:id}`, feedback/preview stop, memory curation, and RSI distillation (`org_owner`/`org_admin` management, `org_viewer` read-only UI/API gating, `legacy_token` private-matter isolation) in [acl.ts](packages/server/src/server/acl.ts), [deliverables-orgs.ts](packages/server/src/server/routes/deliverables-orgs.ts), `packages/server/src/server/routes/memories.ts`, [App.tsx](apps/web/src/App.tsx), `DeliverablesView.tsx`, `DeliverableCard.tsx`, and `deliverables.css`, covered by [multi-tenant-access.test.ts](test/security/multi-tenant-access.test.ts).
- Trigger [CI workflow](.github/workflows/ci.yml) only on `pull_request`, `v*` version tags, and manual `workflow_dispatch` instead of running on every push to `main`.
- Isolate Pi worker workspace context from parent host repositories (filtering `before_agent_start` `contextFiles` via `PA_TARGET_WORKSPACE_ROOT` in `team-extension`, passing `--no-context-files` to isolated JSON/reflection workers in `packages/server/src/orchestrator/rsi/distiller.ts`, `meta-architect.ts`, and `pi-decision.ts`, and adding explicit target workspace scope instructions + top-level entry listings via `execution-context.ts` and `prompts.ts`) so cloned team repositories inside `.data/team-workspaces/` no longer inherit Personal Agent's own root `AGENTS.md`.
- Keep LF line endings in Windows Git checkouts so Biome and the cross-platform checks use the same source files.

## [0.6.0] - 2026-11-18

First public MIT release. See the [0.6.0 release guide](docs/releases/v0.6.0.md) for the feature summary, downloads, and validation scope.

### Team scope, Skill creation, and pstack update reliability

- Apply memory and matter access rules to SSE, memory provenance, and experience review workers. Revalidate account sessions on active streams and close the signed-out session immediately. Legacy uploads now inherit access from the message that references them.
- Keep existing-matter messages on the selected workspace and validate explicitly requested AI roles and observers against the matter's organization.
- Reject duplicate new Skill destinations before creating roles. Preserve existing Skill files and clean up new files if a role package write fails.
- Update the active managed pstack checkout after validating the fetched revision in a temporary checkout. Preserve startup control through `PA_PSTACK_DIR`.

### Team accounts, Super Admin console (#/admin), org RBAC & scoped workspace/matter security

- Fix false `"请先创建或加入一个组织后再创建事项"` error for signed-in non-super-admin users who belong to an organization when starting a `Role Architect` chat or submitting an empty/null org selection (`useMatterActions.ts`, [App.tsx](apps/web/src/App.tsx), `ChatStage.tsx`, `ComposerDock.tsx`, and `matter-messages.ts`), resolving to the actor's selected or default organization automatically while hiding the `"不归属组织"` option when unauthorized.
- Add multi-tenant AI Role & Skill scoping (`roleScope`: `"global" | "org" | "personal"`) across `.data/roles/` (root `*.md` and `global/` as `global`, `orgs/<orgId>/` as `org`, `users/<userId>/` as `personal`) and `.data/skills/{global,orgs/<orgId>,users/<userId>}/`, supporting optional role-bundle directories (`<scopeDir>/<roleId>/<roleId>.md` + `<roleDir>/skills/<skillName>/SKILL.md`) via `role-package-store.ts`, `template-loader.ts`, and `capabilities.ts`.
- Add confirmation-before-write `newSkills` draft proposals across `role-architect.ts`, `role-design-decision.ts`, `meta-architect.ts`, `NewSkillsDraftSection.tsx`, `RoleArchitectModal.tsx`, `MemberPackageForms.tsx`, and `RoleProposalCard.tsx` so proposed `SKILL.md` files are previewed/edited as toggleable cards and written to disk only after explicit user confirmation.
- Allow active non-viewer `org_member` users to create `personal` roles and Skills within per-user `maxPersonalRoles` quotas (`users.max_personal_roles`, `platform_settings.default_max_personal_roles`, managed in [AdminView.tsx](apps/web/src/views/AdminView.tsx)) while enforcing strict creator-only isolation across bootstrap, `/api/runtime` MCP declarations, Skill `realpath` containment (`execution-context.ts`), worker delegation, `POST /api/memories`, and SSE broadcasts (`team-memories.ts`, `deliverables-orgs.ts`, `acl.ts`), covered by `test/scoped-roles-and-skills.test.ts` and isolated browser E2E checks.
- Add super-admin one-click UI enablement for `pstack` under `#/settings/extensions` ([SettingsView.tsx](apps/web/src/views/SettingsView.tsx), `POST /api/admin/runtime/pstack/{enable,disable}` in [admin-auth.ts](packages/server/src/server/routes/admin-auth.ts), `installOrEnablePstackRepo` in [git-clone.ts](packages/server/src/server/git-clone.ts)): safely clones `https://github.com/backnotprop/pstack.git` (or validates an existing complete pack) into `<dataDir>/extensions/repo/<repoName>` (default `pstack`), validates `plugin.json` and `skills/poteto-mode/SKILL.md`, persists `platform_settings.pstackDir`, and dynamically applies `orchestrator.setPstackDir` without requiring `PA_PSTACK_DIR` on restart.
- Distinguish personal vs. team edition titles (`Personal Agent · 个人版` vs. `Personal Agent · 团队版`, removing `V4` from `<title>`) and display the matching `.edition-badge` (`个人版` / `团队版`) in [Sidebar.tsx](apps/web/src/components/Sidebar.tsx) based on `PA_REQUIRE_AUTH` across [http.ts](packages/server/src/server/http.ts), [app.ts](packages/server/src/server/app.ts), [auth-collaborators.ts](packages/server/src/server/routes/auth-collaborators.ts), [index.html](apps/web/index.html), and [App.tsx](apps/web/src/App.tsx).
- Add multi-user team authentication (`PA_REQUIRE_AUTH`, `PA_WORKSPACES_ROOT`, `PA_ADMIN_EMAIL`/`PA_ADMIN_PASSWORD`) with salted `scryptSync` password hashing, SHA-256 opaque session tokens, `Origin`/`Host` CSRF validation, sliding-window login/register rate limiting, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and audit logging in [user-auth-repo.ts](packages/server/src/storage/repos/user-auth-repo.ts), [auth.ts](packages/server/src/server/auth.ts), and [admin-auth.ts](packages/server/src/server/routes/admin-auth.ts).
- Add the Super Admin console (`#/admin` via [AdminView.tsx](apps/web/src/views/AdminView.tsx)) and multi-mode auth gate ([AuthGateView.tsx](apps/web/src/views/AuthGateView.tsx), [App.tsx](apps/web/src/App.tsx)) supporting first-run super-admin bootstrap (including seamless in-place `usr_local_owner` upgrade when transitioning from local loopback trial to `PA_REQUIRE_AUTH=1`), open email+password registration defaulting to `open_review` (`open_review` / `open_auto` / `invite_only`), `GET /api/auth/invite-preview` & interactive invite switch/register modal when opening `?invite=orginv_...` in an already-authenticated browser (plus idempotent non-decrementing `consumeOrgInviteByToken` for existing members), explicit `loopback` vs `session` vs `legacy_token` switcher UX in [Sidebar.tsx](apps/web/src/components/Sidebar.tsx), user approval/disable & quota controls (`maxOrgs`, `maxActiveDispatches`, `canDispatchAi`), active matter force-abort, security audit log viewer, and platform security boundaries.
- Add self-serve organization creation and per-org RBAC (`organization_members`, hashed `organization_invites`, `organization_ai_roles`) in [org-rbac-repo.ts](packages/server/src/storage/repos/org-rbac-repo.ts), `OrganizationsSection.tsx`, and `team-orchestrator.ts`, allowing any active user within quota to create organizations, configure human members/invites, select which AI roles & primary contact are enabled per org, and allow `org_member` users with `canDispatchAi` to trigger AI directly inside authorized scope.
- Add scoped multi-team Git repository cloning (`<workspacesRoot>/<orgSlug>/`, blocking `file:` / `ext::` / flag injection in [git-clone.ts](packages/server/src/server/git-clone.ts)) alongside admin-controlled local path allowlists (`allowLocalWorkspacePath`, `localWorkspaceAllowlist`), workspace visibility (`org` / `restricted` via `workspace_members`), matter visibility (`org` / `private`), upload file ACLs (`uploads_index`), and recipient-scoped SSE filtering ([acl.ts](packages/server/src/server/acl.ts), [sse.ts](packages/server/src/server/sse.ts)), verified by [test/multi-tenant-auth-admin.test.ts](test/security/multi-tenant-auth-admin.test.ts).

### Unified composer window, file/image uploads & large-paste folding

- Unify `ComposerDock`, `ChatStage`, and `chat-composer.css` into one consistent `.composer-card` container across new matter, existing matter idle, Role Architect, and running states (showing an integrated `.composer-run-banner` with live elapsed time, quick switch-to-discussion action, and abort control while running; removing the old `+` starter-prompt popover and merging files + images onto the single `+` button).
- Add UTF-8 text/code file uploads and automatic folding for large pasted text (`>= 600` chars or `>= 10` lines) via [imageAttachments.ts](apps/web/src/imageAttachments.ts), [App.tsx](apps/web/src/App.tsx), `MessageFeed.tsx`, and [ModalDialog](apps/web/src/primitives/ModalDialog.tsx) (supporting click-to-preview, copy, and restoring folded paste drafts back into the textarea).
- Persist text/pasted-text `files` alongside `images` across [uploads.ts](packages/server/src/server/uploads.ts) (serving `.txt` uploads with `text/plain; charset=utf-8` and `X-Content-Type-Options: nosniff`), `matter-messages.ts` (including `approve-ai` attachment reload & `hasFiles` assessment support), `dispatch-runner.ts`, `team-orchestrator.ts`, and `prompts.ts`, with tests in `test/server-rsi-and-uploads.test.ts` and [test/web-utils.test.ts](test/web-utils.test.ts).
- Prevent `.stage-header` left organization/workspace pills from truncating prematurely on desktop viewports by letting `.stage-center-pill` flex-shrink first in `ChatStageHeader.tsx` / `shell.css`, align `.header-more-btn` and `.header-humans-btn` to a consistent `30px` height, and auto-dismiss `.notice-card` banners after 4.5 seconds (pausing while hovered or focused) in [App.tsx](apps/web/src/App.tsx).

### Settings subpage (Agent base, extensions & live configuration)

- Add `resolveBuiltinExtensionPath`, `probePiCli`, and `buildRuntimeOverview` in [src/orchestrator/runtime-info.ts](packages/server/src/orchestrator/runtime/runtime-info.ts), expose `TeamOrchestrator.getRuntimeConfig()` and server `runtimeMeta`, and serve `GET /api/runtime` (with injectable `probePiCli`, sectioned live configuration mirroring `docs/configuration.md`, and host path redaction for non-owner collaborators).
- Add the categorized `#/settings` subpage (`#/settings`, `#/settings/base`, `#/settings/extensions`, `#/settings/config` across [SettingsView.tsx](apps/web/src/views/SettingsView.tsx), [Sidebar.tsx](apps/web/src/components/Sidebar.tsx), [hashRouter.ts](apps/web/src/hashRouter.ts), [useHashRouteNav.ts](apps/web/src/hooks/useHashRouteNav.ts), and [App.tsx](apps/web/src/App.tsx)) with concise cards for Pi CLI base status, mounted Pi Extensions (`team-extension`, `pstack-extension`, `builtin:mcp`, and `PA_PI_EXTENSIONS`), collapsible isolation policies, and sectioned configuration items (`环境变量与服务`, `目录与存储位置`, `Pi RPC 与桥接参数`, `编排、旁听与工作台边界`).
- Add offline tests in [test/runtime-settings.test.ts](test/runtime-settings.test.ts), extend `#/settings/*` route coverage in `test/phase3-server.test.ts`, and link live configuration inspection in [docs/configuration.md](docs/reference/configuration.md).

### Built-in role and Skill instruction language

- Write the 15 built-in Skills and their task triggers in English. Bump the four business templates and the Role Architect to 1.1.1 with English display names, headings, instructions, and boundaries. Continue reading legacy Chinese section headings.
- Assemble worker prompts in English and ask for replies and deliverables in the user's language. Preserve Chinese role aliases and responsibility signals in routing and local initiation scoring. Skills are discoverable by name and description.
- Hide redundant `roleTitle` subtitles on `MemberCard` when identical to `displayName`, allow two-line wrapping on sidebar `.roster-name` tiles for multi-word English role names, align `test/rsi-lifecycle.test.ts` with English memory status prompt labels, and refresh `docs/assets/workbench-home.png` and `docs/assets/workbench-team.png`.

### Post-a1706c5 reliability follow-up

- Preserve the local `.notes` archive decision and the lighter team/new-matter layouts. Add keyboard focus, arrow/Home/End navigation, Escape return and Tab dismissal to member menus; show role details first when no experience exists. Hide organization mutations from collaborators to match existing server authorization.
- Move operation notices from the chat-only feed to the shared app layout, and catch primary-contact/export failures so management errors are visible on the page where they occur.
- Force isolated startup checks to bind loopback regardless of inherited `PA_HOST`. Exercise IPC shutdown on Unix memory cases as well as SIGTERM on file cases; Windows keeps IPC shutdown. Invoke npm via its Node CLI during packaging to avoid executing `npm.cmd` directly on Windows.
- Add Node 22.19/26 Unix CI coverage, least-privilege workflow permissions, job timeouts and Windows preview packaging. Local macOS tests cover Node 22.19.0/26.10.0 and Chrome owner/collaborator interactions; Linux/Windows runner results are not claimed.

### UI cognitive load reduction

- Simplify `MemberCard` on `#/team` by removing nested Git/memory count boxes and multi-row tag walls in favor of role identity, primary duty summary, a single-line tool/boundary/model caption, `向 TA 派活`, `详情与经验`, and a `···` action menu (putting full responsibilities, Skills, Anti-Jobs, Git Author identity, and memories inside `MemberInspectorModal`).
- Reorder `#/team` (`TeamView`) so `AI 业务团队成员` sits at the top of the page while `CollaboratorsSection` and `OrganizationsSection` sit below as collapsible summary strips.
- Remove duplicate header org/workspace pills on new-matter creation (`ChatStageHeader`), merge the new-matter mode switch and borderless org/workspace selects into one top bar inside `ComposerDock`, center `.stage-center-pill` symmetrically, unify `Sidebar` footer badges (`我的团队` numeric count and solid border on the `角色架构师` entry), and refresh `docs/assets/workbench-home.png` and `docs/assets/workbench-team.png`.

### CI, cross-platform & UI polish

- Add `.github/workflows/ci.yml` (`ubuntu-latest` and `macos-latest` full offline gates plus `package:release -- --preview` dry runs; `windows-latest` check, build, startup smoke, docs, and opensource audit) and GitHub Bug/Feature/PR templates (`.github/ISSUE_TEMPLATE/`, `.github/pull_request_template.md`).
- Add Windows directory `"junction"` symlink handling in `scripts/check-server-startup.mjs` and `scripts/package-release.mjs`, plus IPC `"shutdown"` handling in `src/server/main.ts` alongside POSIX `SIGINT`/`SIGTERM`.
- Fix `:disabled` button contrast in `web/src/styles/primitives.css`, allow multiline and new-matter `.pill-composer` textareas in `web/src/styles/chat-composer.css` to span full inner width above the action bar, and tune `.team-grid` in `web/src/styles/team.css` to render 3 columns at `1280px` desktop width.
- Verify the isolated sandbox workbench in Chromium across desktop (`1280x840`) and mobile (`420x840`) viewports with 0 console/HTTP errors, and add sanitized screenshots (`docs/assets/workbench-home.png`, `docs/assets/workbench-team.png`) to `README.md`.

### Local notes isolation

- Keep early V1–V4 prototypes and research notes in the ignored `.notes/` directory. Preserve the local commit history and omit these materials from the public history.

### Open-source documentation

- Make local Pi CLI an explicit required AI runtime dependency, point users to pi.dev for product information and platform-specific installers, and place Pi setup before workbench startup. Keep the tested Pi version separate from installation requirements and from Personal Agent platform validation.
- Reorganize the project README around the product, a concrete collaboration example, current capabilities and limits, and reader-specific entry points. Add installation, everyday use, design rationale, development, contribution and security guides.
- Document Pi/model setup, actual participation modes, version feedback, partial data-path overrides, local execution privileges and network exposure. Clarify early product questions against current implementation; retain historical prototypes and evaluation failures.
- Document the public repository and the private GitHub security reporting channel.
- Extend the read-only documentation check to all repository Markdown, including usage and contribution guides, role methods and historical references, with local-link, anchor, command and root-navigation checks.

### MIT release

- Release 0.6.0 under MIT and retain npm `private: true`. Include the project license, pstack adaptation attribution, and bundled React runtime notices in the release.
- Use official reference links and exclude three third-party reference images from the public history and downloads.
- Add a read-only current/history audit with redacted finite credential checks and a stricter public-scope option. Share private-path guards with the packager, require legal notices in archives, and copy notices into web output. Generalize developer-specific paths and prior business-project names in current documentation.
- Add `package:release -- --preview` for commit-scoped source/prebuilt previews, isolated builds and extracted startup checks without occupying the final version directory, changing tags or publishing externally.
### Natural pstack method selection

- Add isolated `demo:pstack:selection` with five natural requests that never name the expected methods. Keep the current runtime guidance unchanged; report actual method reads, read-only integrity and independently reviewed answers separately. Include genuine session continuity and conflicting old proposals for the context-recovery case.
- Preserve raw turns and hash-bound review templates, support model-free summarization and single-case runs, and restrict demo reads to its own temporary project/sessions and approved methods. Offline regressions cover prompt leakage, read boundaries, full-source evidence, binary hashes and pending/invalid reviews. Missing target selection is reported without calling the answer semantically wrong.
- Run all five natural cases with unchanged production guidance: the mode is read in four target turns, none of the five named target Skills is observed, and three other principles are selected. Runtime integrity and session continuity pass; separate host-side, unblinded review passes four answers and fails the technical design for conflicting expiry and permanent uniqueness rules. Retain the failed baseline and fix the demo guard's missing-file feedback separately, without claiming a routing or quality improvement.
### pstack in the Pi inner loop

- Add optional `PA_PSTACK_DIR` / `pstackDir` integration with a complete external pstack pack, reusing the cross-harness mirror's actual mode, playbooks and principles. Register a bounded Markdown method reader in Pi, expose source hashes and require the method tool in the runtime capability handshake. General business tools and team permissions stay scoped to the existing role and matter.
- Add isolated `demo:pstack` with a no-filesystem product discussion and a real deterministic countdown defect, fixed tests, source preservation and actual method-read checks. Retain the first failure: the code was repaired, but named principles had not been read. Improve resource navigation and per-worker read state, then rerun the same tasks; method reads alone are not quality evidence.
- Retain the second failed run after navigation-only changes. Resolve the root-cause and verification leaf methods as real resources when loading the bug-fix playbook; the third same-task run passes. Re-evaluate all three with full source text plus hashes: the first two still fail. All three repaired the defect, so this establishes method delivery rather than improved repair quality or stable autonomous method selection.

### Bot and plugin research

- Compare local pstack 0.15.42 and Cole Skills 1.10.1 with their public manifests and Grok Bot/plugin pages. Document reusable methods, platform dependencies, project-specific verification templates, and the distinction between persistent members and packaged subagent definitions. Record proposed adoption steps without installing packages or claiming runtime or quality improvements.

### Decision contracts and evidence follow-up

- Follow `5001069..fca5970` without replacing the completed initiation UI. Preserve explicit role IDs, verification plans, constraints, Anti-Jobs and Skill dependencies in model-generated designs; missing explicit Skills remain visible in capability reports. Model-suggested Skills are still limited to the installed catalog. Constraints now coexist with verification plans in both design modes.
- Separate read permission (`repoReadEnabled`) from completed workspace reads (`usedRepoRead`, `repoReadPaths`). Ignore failed, unfinished and out-of-workspace reads, including symlink escapes. The UI shows actual read paths or the lack of successful evidence; `demo:decision` now requires successful reads of both sample entry files.
- Wrap throwing schema validators in `PiDecisionError` with `validation_error`, preserving the cause and raw output after worker cleanup. Add regressions for these three failure cases and HTTP preservation of explicit design requirements; no additional user approval step is introduced.

### Typed Pi LLM Decision Model for Initiation Assessment (`typesafe-ai` style)

- Add a reusable typed structured decision runner over Pi RPC (`src/orchestrator/pi-decision.ts`: `runTypedPiDecision`, `extractJsonObject`, `PiDecisionError`), executing isolated stateless turns (`noSession: true`, `thinkingLevel: "low"`, `--no-extensions`, `--no-skills`, `--no-mcp`, `--tools ""` or optional read-only `["read"]`), enforcing schema + live business member ID validation, and propagating `AbortSignal` cleanup.
- Add `assessMatterInitiationWithModel` (`src/orchestrator/matter-initiation.ts`, `TeamOrchestrator.assessInitiationWithModel`) and upgrade `POST /api/matters/assess` (`src/server/routes/matter-messages.ts`) to support explicit owner-only `mode: "model"` + optional `readRepo: true` with `responseCancellation`, strict `validateInitiationModelDecision` rejection of invalid enums or hallucinated member IDs (502), and provenance metadata (`assessmentSource`, `confidence`, `usedRepoRead`), while keeping `mode: "rules"` instant for typing.
- Add opt-in `请 AI 决策阵型` control in `MatterInitiationPanel.tsx` / `useMatterInitiationState.ts` with explicit secondary confirmation, optional read-only repo inspection toggle, live `取消分析` abort button, provenance badges (`AI 决策建议` vs `本地规则`), and non-destructive fallback preserving local rule suggestions on error.
- Add AI Role Designer (`designRoleDraftWithModel` in `role-design-decision.ts`, `mode: "model"` on `POST /api/members/design`, and confirmation/abort UI in `RoleArchitectModal.tsx`) plus isolated real-Pi verification script `npm(0.9.x) run demo:decision` (`src/demo/decision-smoke.ts`).
- Fix Markdown table column crushing and multi-line task composer UI (`deliverables.css`, `chat-stream.css`, `chat-composer.css`, `ComposerDock.tsx`): drop forced `white-space: nowrap` on `.md-table td:last-child`, add wrapping on `.md-inline-code` / `.md-link`, preserve balanced first-column widths on 2-column summary tables, widen AI Markdown bubbles cleanly, remove the jagged `:focus-visible` box inside `.pill-textarea`, and auto-resize multi-line composer inputs (`is-multiline`) without cramped inner scrollbars.

### New matter initiation UX & rule transparency

- Refine `assessMatterInitiation` (`src/orchestrator/matter-initiation.ts`) so negative `不做`/`不负责` clauses are excluded from positive keyword matching and domain coverage checks, drop generic false-positive gap alerts when no concrete domain gap rule matches, keep single-lead tasks scoped to `solo` when appropriate, and surface transparent human-readable local-rule basis notes (no LLM call or repo inspection).
- Rework new-matter creation layout (`ChatStage.tsx`, `ComposerDock.tsx`, `MatterInitiationPanel.tsx`, `useMatterInitiationState.ts`, `useMatterActions.ts`, `chat-composer.css`) into a centered creation card: clearly display actual active participation setup alongside optional local-rule suggestions with collapsible basis details (`为什么这样建议？`), fold granular AI/human toggles behind `调整参与方式`, pass `AbortSignal` + fallback notice on `/api/matters/assess`, sync observer state cleanly without stale `pa.defaultObserversEnabled` overrides, and scope `lead_review` presets to lead + targeted observers only.

### Role methods and capability composition

- Update all four baseline business roles and the built-in architect to definition version 1.1.0 with concrete methods, communication, Anti-Jobs and evidence-based handoff criteria. Enrich the product, engineering, QA and market methods and add the architect's actual `role-design` method.
- Preserve selected Skills, MCP declarations, communication and verification plans across design, proposal application, creation and export. Expose installed method inventory and distinguish missing/present files from runtime-unverified integrations; no dependency installation or quality guarantee is implied.
- Ground health findings in bounded source IDs and original excerpts, filter invented references and expose source navigation. Keep no-issue reports empty when appropriate, and enforce the architect's no-team-tool boundary in the host.
- Add isolated `demo:architect` and `demo:roles` with frozen synthetic tasks, real proposal application, actual role execution, file preservation and independent transcript-bound review. Help/summarize are model-free; pending review returns 2, observed failure returns 1.
- Real runs exposed structured verification plans being silently discarded. Preserve complete task/criteria/boundary objects and show missing-plan state; add an actual regression. Preserve initial failed evidence and rerun the same tasks: the created role passes targeted review after the fix, while product/market judgments and engineering coverage claims still have failures. Twelve real lead turns do not establish general improvement or stability.

### Documentation

- Revisit dr eggbot's public listing against the implemented Role Architect. Document gaps in skill/dependency composition, evidence-linked healthchecks and real-task verification, with a proposed isolated smoke scenario; no runtime capability or scheduled task is added.

### Member management reliability

- Validate role IDs before using them as filenames. Reject invalid thinking levels and multiline creation metadata, protect the built-in architect from replacement, and return 409 for explicit creation ID conflicts. Role files use staged writes and atomic replacement instead of following an existing destination symlink.
- Prevalidate member creation and role adjustments together before applying a proposal. Serialize role mutations within one server, reject repeated adjustments, and prevent duplicate or dismissed proposals from being applied. Validation failures leave the team unchanged; this is not a crash-safe transaction across SQLite and the filesystem.
- Persist role deletion markers so startup does not recreate removed baseline roles. Explicit creation/import restores a removed role; primary contact, architect and historical delivery/lead protections remain in place.
- Isolate `PA_DB_PATH=:memory:` role writes in a temporary directory. Add seven offline regressions for invalid paths, collisions, partial validation, concurrent application, symlink writes and database reopen; expand startup checks to source/compiled entry points with file and memory databases.

### Added & Refined
- **Matter Initiation Framing, Scoped Participation & Role Architect (`dr-eggbot-v2` 启发)**:
  - **立项适配评估与缺口识别 (`src/orchestrator/matter-initiation.ts`, `POST /api/matters/assess`)**：发起新事项前评估当前团队角色匹配度、推荐参与方式（单兵直办 `solo` / 主责+指定协同 `lead_consult` / 主责+定向旁听 `lead_review` / 人类先对齐 `human_first`）及人类协同人选；识别出职责覆盖缺口时不再静默兜底给默认产品经理，而是明确提示并引导按需设计或转为人类先讨论。
  - **精细化参与人数与运行时约束 (`MatterRepo`, `worker-runner.ts`, `prompts.ts`, `MatterRosterPopover.tsx`)**：修复 `createMatter` 同时传入 `observersEnabled` 与 `observerMemberIds` 时覆写为全员旁听的问题，支持发起前与运行中对单个非主责 AI 切换定向旁听；事项收窄为单兵模式（1 AI）时，在 `--tools` 与系统提示词同步禁用 `delegate_to_member` 并注入单兵引导与显式 `antiJobs`（不做清单）。
  - **Meta-Bot 对话式角色架构师与团队体检闭环 (`src/orchestrator/meta-architect.ts`, `POST /api/members/architect/chat`, `POST /api/members/batch`, `POST /api/members/adjustments/apply`, `MetaArchitectChatPane.tsx`)**：对照 `dr-eggbot-v2` 升级为可多轮追问、无工具只读隔离运行（`--tools ""`）的 Meta-Bot 架构师；按流程规划时可产出 `1~N` 个互补角色及建议人机协作阵型，团队体检时返回结构化健康检查卡（`healthFindings`）与可勾选执行的已有成员调整提案（`roleAdjustments`，支持收窄工具权限或补充 Anti-Jobs 并写入角色定义，屏蔽无关事项阵型），所有变更均需用户勾选确认后生效。同时将角色工具权责标签拆分为 `可改代码` / `含命令` / `只读` / `纯文稿` 四档（`formatRoleToolTierLabel`）。
  - **将「角色架构师」统一为一等 AI 角色与事项中途建角 (`BUILTIN_ROLE_ARCHITECT_TEMPLATE`, `POST /api/matters/:id/messages/:msgId/apply-role-proposals`, `RoleProposalCard.tsx`, `MatterRosterPopover.tsx`)**：
    - `角色架构师` 现作为内置元角色直接呈现在侧边栏名录与工作台对话体系中（不加入 `roles/` 业务模板目录，亦从普通业务事项的自动关键词路由、默认全员 AI 池与自动旁听列表中隔离）；点击即可创建支持完整持久化的建队规划与团队体检事项。
    - 任意进行中的业务事项均可通过右上角「协作成员 → 请角色架构师介入补人」中途请入架构师只读诊断；回复自动解析为内联提案确认卡（`metadata.roleProposals`），所有者勾选确认后不仅应用角色新增/权限收窄，还可一键以「内部协同 / 定向旁听 / 主责接手」身份直接将新角色加入当前事项继续推进。
  - **引导式角色设计官 (`src/roles/role-architect.ts`, `POST /api/members/design`, `RoleArchitectModal.tsx`, `MemberCard.tsx`)**：保留离线可用的快速 4 问规则直出（One Job / Explicit Anti-Jobs & 静默原则 / 协作站位 / 最小工具集），默认收紧非工程角色工具权限（不再硬编码 `bash`），并在 `buildStarterTasks` 中补全非代码工作流与人类先讨论起手式。
  - **界面收口、成员生命周期与慢速 AI 操作治理闭环 (`TeamView.tsx`, `TeamHealthcheckPanel.tsx`, `MemberInspectorModal.tsx`, `MemberCard.tsx`, `RoleArchitectModal.tsx`, `ExperienceReviewPanel.tsx`, `MatterRosterPopover.tsx`, `MatterInitiationPanel.tsx`, `src/orchestrator/meta-architect.ts`, `src/roles/template-loader.ts`, `DELETE /api/members/:id`)**：
    - **团队页与架构师对话职责解耦**：精简 `TeamView` 顶部入口，统一收口为「请角色架构师对话规划」与「+ 快速创建角色」；`角色架构师` 作为全局建队工具默认不绑定具体组织或仓库，隐藏底部组织/仓库选择器，仅保留按工作流规划角色等全局建队提示；将「团队协作体检」从架构师对话中分离，留在 `TeamView` 内就地发起且不占用近期事项列表。
    - **管理页与新建/导入操作全面弹窗化 + 慢速 LLM 二次确认 (`ModalDialog.tsx`, `TeamHealthcheckPanel.tsx`, `MemberInspectorModal.tsx`, `MemberPackageForms.tsx`, `CollaboratorsSection.tsx`, `OrganizationsSection.tsx`, `MaterialsView.tsx`, `ExperienceReviewPanel.tsx`)**：提取统一居中弹窗壳组件 `ModalDialog`（支持 Esc 关闭与统一页眉/页脚排版），将「团队协作体检」「成员编辑身份与管理经验」「+ 新增邀请同事」「+ 新建/编辑组织身份」「导入/导出角色能力包」及资料页「+ 登记项目仓库」全部从页面内联展开收口为独立聚焦弹窗，彻底避免长表单撑破主网格布局；点击「团队协作体检」或「AI 复盘提炼团队经验」前均需二次确认，执行中保留 `AbortController` 取消入口。
    - **支持安全删除非默认团队成员 (`DELETE /api/members/:id`, `MemberRepo.deleteMember`)**：为 `MemberCard` 补齐二次确认删除入口，同步清理该成员的经验记忆与关联旁听配置（禁止删除默认主联系角色）。
    - **快速创建角色预览表单完善 (`RoleArchitectModal.tsx`, `role-architect.ts`)**：去除硬编码站位卡片对用户自定义表达的限制，开放完整可编辑预览区（角色名/英文代号/头衔/所属领域/核心定位与协作关系、核心职责与不做边界等），让快速直出角色真正按用户表单意图生效。
    - **事项协作成员浮层、立项配置与运行时角色命名修复 (`MatterRosterPopover.tsx`, `MatterInitiationPanel.tsx`, `RoleProposalCard.tsx`, `template-loader.ts`, `meta-architect.ts`)**：修复成员浮层行布局错乱与长名截断问题，简化新事项立项时的协作配置展示；强制结构化 `id`（kebab-case 英文代号）与 `name`（简短中文称谓 ≤16 字）命名校验与预览清洗，并将运行时自建角色独立持久化至 `.data/roles/`（不再污染仓库 `roles/` 模板目录）。

## [0.5.0] - 2026-11-16

本地发布版本，统一包元数据为 0.5.0。包含跨项目岗位团队工作台、作用域会话接续与真实委托、旁听、显式阶段成果和基础 RSI 链路，并补齐组织隔离、文件来源发布及真实任务演示。发布范围、启动方式和已知限制见 [0.5.0 发布说明](docs/releases/v0.5.0.md)。

### Observer demo

- Add `demo:observer`, a real-Pi, isolated five-turn task covering selected late-joining observers, an intentional conflicting proposal, lead follow-up and stage publication, independent quiet review, and disabling observation.
- Retain original worker replies, session/loadout evidence and a full transcript. Separate runtime/behavior checks from independent quality review, reject empty/failed evaluations as successful silence, and support model-free `--help` / `--summarize`.
- Real validation completed five lead turns and three observer assessments with late-join context, risk intervention, lead continuation, quiet review and disabling checks passing. Independent observer review passed with retained design caveats; source/compiled offline summaries match and 107 offline tests pass. Preserve the initial presentation-wrapper false negative and validate proposal text separately from recording wrappers.

### Review evaluation

- Split `demo:review` into publication checks, scenario-specific collaboration, and independent final-document quality judgments. Add autonomous, explicitly required cross-role, and solo copy-edit scenarios without imposing a product-wide sign-off workflow.
- Add isolated repeated pairs with alternating policy order, per-scenario counts and reviewed criterion differences. Pending, invalid and missing reviews remain visible; consultation frequency is not a quality score.
- Bind independent reviews to final published snapshots and validate criterion coverage, explanations and exact line citations, including new blocking issues. Add model-free `--help` and `--summarize`; exit 2 means incomplete review, 1 means observed failures, and 0 requires all layers reviewed and passed. Preserve earlier evidence unchanged.
- Real three-scenario validation completed six lead turns: publication passed throughout and required consultations occurred, while independent review found three passing and three failing documents. Preserve the failures and counterexamples; source/compiled offline summaries match, and 102 offline tests pass. This does not establish repeated-run stability or improved role capability.

### Fixed

- Publish saved documents with mutually exclusive `sourcePath`/inline `content` inputs. The host reads exact UTF-8 file text and checks its path/content snapshot again before successful commit, rejecting stale, missing or redirected sources rather than archiving divergent text.
- Replace a same-title document draft on re-publication within a turn while retaining cross-turn versions. Keep existing inline documents and other deliverable types supported.
- Make inner/review demos publish through file sources and check exact text equality; preserve the failed paired run and add regressions for source validation, history snapshots, stale/deleted files, symlinks and re-publication.

### Documentation

- Record the built-in demo artifact review and prioritize evidence accuracy and design/acceptance consistency. Clarify that four recorded stages establish workflow evidence, not accepted output quality or a tested business application.

### Added

- Add lead-only pre-publication review guidance and `demo:review`, an isolated real-Pi baseline/current comparison with fixed contradictory design inputs, tool-order evidence, preserved history and an independent full-text review rubric. Mechanical checks do not automatically certify output quality.
- First real comparison observed specialist consultation before publication, but retained final-document state/migration contradictions. Record the failures and counterexamples rather than treating tool success as quality acceptance.
- Label the demo's default revision feedback as a fictional usage scenario rather than an actual trial; preserve any feedback already saved by the user.
- Added an opt-in built-in feedback-box matter with a separate Git workspace at `.data/inner-matter`, an isolated demo organization, and four editable prompts for discussion, real specialist consultation, V1 delivery and feedback-driven V2 revision. Preparation calls no model and fabricates no history or deliverables.
- Preserve existing files, Git state, feedback and versions on reopen. Derive guide progress from normal persisted execution evidence; keep existing acceptance text and ratings when preparing revision input.
- Added isolated regression coverage, source/compiled startup checks for the demo endpoint, and opt-in `demo:inner` real-Pi walkthrough with retained evidence.
- Fixed a stop/cleanup race discovered during final regression: `abortMatter` now waits for the execution lease to be released before returning, so an immediate organization/workspace switch can proceed.

### Reliability follow-up after `1f68160`

- Include organization identity in `v2` native-session keys and persist organization provenance on new messages. Filter chat handoffs, observer backgrounds, interruption briefs and reflection evidence by that scope; include organization memories in workspace-less reflection and reject results if the organization changes.
- Keep legacy `v1`/unscoped sessions and messages archived without guessing their organization. The first upgraded turn starts a fresh scoped session; subsequent turns resume its exact file.
- Atomically transition only pending human AI requests to approved/dismissed. Validate scope, member and attachments before approval; reject repeat handling with 409 and unavailable attachments with 410.
- Reject overlapping dispatches after asynchronous uploads without overwriting active progress, and prevent organization reassignment of a workspace with active turns.
- Update architecture and module guides against the 26 commits after `793b46b`; add isolated regressions for organization scope and request lifecycle.

### Refactored & UI/UX
  - **Page Polish, Markdown Summary Stripping & Visual Consistency**:
    - Added `stripMarkdownFormatting` (`web/src/utils.ts`) and applied it in `parseDeliverableSummary`, `Sidebar`, and `MemberCard` so card/sidebar previews render crisp plain text instead of raw `#`/`**`/`` ` ``/`-` Markdown syntax.
    - Switched keyboard vs pointer focus outlines to `:focus-visible` (`web/src/styles/tokens.css`), standardized `36px` form control heights (`select-control` + `.workspace-bind-grid`), and refined `MaterialsView` (`subpage-inner wide`, active workspace row highlighting + `当前已选` pill, and one-click `copyTextToClipboard` path copy).
    - Upgraded `TeamView` (`CollaboratorsSection`, `MemberCard`, `primitives.css`, `views.css`) to equal-width card grids (`.org-chip-list`, `.collab-humans-list`), bottom `.org-chip-actions` row, non-wrapping status pills (`5 已验证`), single-line ellipsis Git Author/Committer pills with full-text `title` tooltips, 2-line responsibility clamps, capped skill chips (`+N`), and bottom-aligned `.member-card-footer` actions; widened `.md-table` status columns (`deliverables.css`) and collapsed duplicate `.stage-center-pill` under `<= 720px` (`responsive.css`).
  - **Responsive & Narrow-Screen Shell (`<= 960px` / `<= 720px` / `<= 640px`)**: Switched `.bot-shell` tracks to `minmax(0, 1fr)` with `min-width: 0` across `.bot-sidebar`/`.main-stage`/`.compact-row`/`.feedback-row`/`.exploring-block`/`.team-grid` to eliminate horizontal overflow and right-edge clipping, and upgraded `< 960px` viewports from a full-height stacked sidebar to a sticky `mobile-topbar` + slide-over navigation drawer (`App.tsx`, `Sidebar.tsx`, `responsive.css`).
- Unified web page layout, sectioning, semantic heading hierarchy, and typography scale (`web/src/styles/tokens.css`, `primitives.css`, `shell.css`, `chat-stream.css`, `chat-composer.css`, `chat-roster.css`, `deliverables.css`, `views.css`, `responsive.css`, and views under `web/src/components/`):
  - Added `--text-micro`/`--text-xs`/`--text-sm`/`--text-base`/`--text-md`/`--text-lg`/`--text-xl`/`--text-2xl` font-size tokens and `--page-pad-*`/`--content-*`/`--section-gap` layout tokens in `tokens.css`, consolidating 13 ad-hoc pixel sizes and unifying horizontal padding (`28px`) and column widths (`840px`/`1160px`) across chat and subpages.
  - Introduced `.ui-sections-stack`, `.ui-section`, `.ui-section-head`, `.ui-section-title`, `.ui-section-desc`, and `.ui-card` primitives in `primitives.css`, replacing overloaded `.deliverable-card` usage on forms/empty states (`MaterialsView`, `MemberPackageForms`, `DeliverablesView`).
  - Normalized heading hierarchy (`<h1>` welcome hero & subpages → `<h2>` section/deliverable/form titles → `<h3>` card/approval/experience sub-headings; `.md-h1/.md-h2/.md-h3` stepped cleanly above `14px` body prose), added a titled AI members section to `TeamView` and registered-workspaces section to `MaterialsView`, adjusted `deliverables-master-col` sticky height (`calc(100vh - 112px)`), and added a `<= 640px` mobile breakpoint in `responsive.css`.
- Modularized all >1,000-line source, style, and server-test files so every file across `src/`, `web/src/`, `test/`, and `scripts/` stays under 1,000 lines while keeping public exports and behavior identical:
  - **Web Design System & Frontend Components/Hooks**: Split `web/src/styles.css` into 9 domain stylesheets under `web/src/styles/` (`tokens.css`, `primitives.css` `.ui-*` controls, `shell.css`, `chat-stream.css`, `chat-composer.css`, `chat-roster.css`, `deliverables.css`, `views.css`, `responsive.css`), and extracted modular components (`AuthGateView`, `chat/*`, `team/*`), `web/src/clipboard.ts`, and hooks (`web/src/hooks/{useHashRouteNav,useMatterEventSync,useMatterActions,useRsiDistill}.ts`).
  - **Storage, Server & Orchestrator**: Split `src/storage/repositories.ts` into domain repositories under `src/storage/repos/`, split `src/server/app.ts` into `src/server/{http,auth,uploads,sse,dispatch-runner}.ts` and `src/server/routes/*`, and split `src/orchestrator/team-orchestrator.ts` into `src/orchestrator/{types,prompts,observer-runner,delegation-runner,worker-runner,distiller}.ts`.
  - **Server Tests**: Split `test/phase3-server.test.ts` across `test/phase3-server.test.ts`, `test/web-utils.test.ts`, `test/server-rsi-and-uploads.test.ts`, and `test/server-collaboration.test.ts` while preserving all 75 offline test cases.

### Documentation
- Reconciled the architecture, runtime and module guides against `90be687` and the RSI boundary fixes below:
  - Documented unlimited default turn ceiling (`0`) with a 15-minute worker idle watchdog (historical 90-minute
    setting below is superseded).
  - Distinguished observer tools/sessions from tool-free reflection and application tracking from proven learning quality.
- Synced [docs/architecture.md](docs/concepts/architecture.md) with the `b1ea108` implementation baseline:
  - Documented meeting-room observer participation, active-run F5 hydration, interruption `progressSnapshot` &
    resume brief injection, and 90-minute default turn ceiling.
  - Documented Phase 4 multi-role RSI distillation/cancellation & inline review UX, `technical-writing` deliverable
    standard, and the 52-test offline baseline.
- Added [docs/configuration.md](docs/reference/configuration.md) and linked it from `README.md` and `docs/README.md`:
  - Covers environment variables (`PORT`, `PA_DB_PATH`, `PA_PI_EXTENSIONS`, `PA_TURN_TIMEOUT_MS`,
    `PA_PROMPT_TIMEOUT_MS`, `NODE_ENV`), storage/session paths, Pi RPC & bridge timeouts, role Markdown frontmatter
    fields, and orchestrator/observer runtime limits.
- Added a concise Chinese `AGENTS.md` and layered directory READMEs:
  - Separated role assets from parsers, runtime boundaries from local implementation guidance, and offline checks
    from real-model demos.
  - Added a dependency-free documentation link/command checker.
- Rewrote `docs/architecture.md` against the implemented runtime:
  - Documented HTTP/SSE, per-execution Pi sessions, authenticated tool bridges, scoped state, and explicit milestone delivery.
  - Separated current limits and future work from the historical four-phase design, and aligned the README document pointers.

### Changed
- Added Solution B multi-human restricted LAN collaboration (`owner` / `collaborator`), explicit separation between team
  discussion and AI dispatch, and live matter participant & role roster:
  - Added `collaborators` SQLite table, `matters.collaborator_ids_json`, invite token generation/redaction
    (`toPublicCollaborator`), and configurable `PA_HOST` LAN binding in `src/server/main.ts`.
  - Added `/api/auth/{session,login,logout}` HttpOnly cookie/header token auth (auto-authenticating loopback as Owner by
    default, gating non-loopback LAN clients or `requireAuth: true`), `/api/collaborators*` admin routes, and `403`
    collaborator boundaries across admin/execution/dialog/`autoDistill: true` endpoints.
  - Added `mode: "discussion" | "ai_request" | "dispatch"` on `POST /api/matters` & `POST /api/matters/:id/messages`, plus
    Owner `/approve-ai` and `/dismiss-ai` endpoints, preserving speaker attribution in `TeamOrchestrator` history.
  - Added invite gate & local Owner/colleague switch in `App.tsx` / `Sidebar.tsx`, a unified top-right `协作成员`
    status button and compact member grid panel in `ChatStage.tsx` (default all-AI roster with `+` / `−`
    removal/restore, in-panel `事项负责人` lead switching, Matter-wide `AI 旁听` toggle replacing per-AI observer
    selection, and removal of the bottom composer follow-up `<select>`), explicit composer mode switch & AI request
    approval cards, collaborator management in `TeamView.tsx`, and deliverable admin gating in `DeliverableCard.tsx`.
- Allowed selecting an organization directly on New Matter / Chat even before registering a workspace under it, and
  switched default member `gitName` values to English (`defaultMemberGitName`):
  - Added `matters.org_id` migration & backfill, `store.updateMatterOrganization`, `orgId` support on
    `POST /api/matters` and `PATCH /api/matters/:id`, and `orgId` resolution in `TeamOrchestrator` when running
    workspace-less matters (`company_private` org memories + `PA_ORG_*` + org email domain).
  - Added an Organization selector alongside the Repository selector in `ChatStage.tsx` (filtering repositories by
    selected organization while supporting workspace-less matters directly under new orgs such as `test-org`).
  - Defaulted `gitName` to English ASCII `displayName`/`roleTitle`/`id` (upgrading untouched non-ASCII auto-backfills
    while preserving custom `gitName`), and replaced unlabeled identity inputs in `TeamView.tsx` with labeled fields.
- Upgraded Git commit attribution to separate AI role authorship from real host/repository committer identity (`1.A`):
  - `resolveRepoGitUserIdentity` (`src/orchestrator/execution-context.ts`, `team-orchestrator.ts`) reads effective
    `user.name` / `user.email` in the workspace and preserves that real user on `GIT_COMMITTER_NAME` /
    `GIT_COMMITTER_EMAIL`, while keeping the AI role on `GIT_AUTHOR_NAME` / `GIT_AUTHOR_EMAIL` (falling back cleanly
    when unconfigured).
  - Updated `buildMemberPrompt` identity instructions and `TeamView` to distinguish `Git Author（角色）` vs
    `Git Committer（真实用户）`.
- Redesigned `DeliverableCard` and `DeliverablesView` (`web/src/components/DeliverableCard.tsx`,
  `DeliverablesView.tsx`, `web/src/utils.ts` `parseDeliverableSummary`, `web/src/styles.css`) for calmer,
  focus-and-process reading:
  - Removed the redundant green author banner and cramped 440px nested scroll box in detail view.
  - Extracted `本版重点` (lead takeaway) alongside a collapsible `过程` bar (`查看依据与版本` timeline + `原对话过程 →`).
  - Improved Markdown reading typography and tucked the acceptance form behind a `记录验收`/`修改验收` toggle.

### Fixed
- Isolated reflection and observer evidence by recorded workspace anchors and deliverable provenance:
  - Explicit version reflection stops at its publication, rejects foreign artifacts, and rechecks
    workspace/cancellation before commit.
- Staged child experience proposals and application IDs under the parent execution:
  - A failed/cancelled lead discards them; a successful main execution atomically commits deliverables, candidates
    and exact version/application links.
- Restricted memory supersession to the same member, scope and workspace, rejecting cycles and edits that detach or
  move established replacement endpoints.
- Scored only memories linked to the accepted deliverable version:
  - Repeated ratings are idempotent, changed ratings replace the current vote, and `neutral` retracts it; manual
    votes remain independent.
  - Additive tables preserve existing records and counters without guessing historical links.
- Waited for reflection cleanup during shutdown, normalized transport cancellation, and preserved successfully
  saved acceptance feedback when optional auto-distillation fails.
- Defaulted experience workspace selection to the active or source matter's repository (`web/src/utils.ts`
  `pickDefaultWorkspaceId`, `ExperienceReviewPanel.tsx`, `TeamView.tsx`, `App.tsx`):
  - When editing a cross-project (`role_general`) memory and switching its scope to `当前仓库规范` (`project_private`)
    or `company_private` (in `ChatStage`, `DeliverableCard`, or `TeamView`), the workspace selector now defaults to
    the current/source matter's repository rather than `workspaces[0]`, while remaining manually changeable.
- Deduplicated deliverable-card experience controls (`web/src/components/DeliverableCard.tsx`, `ExperienceReviewPanel.tsx`):
  - Renamed `沉淀为角色经验` to `手动沉淀经验` on `DeliverableCard`'s action bar and hid redundant `+ 手动录入` / `AI 复盘提炼团队经验`
    buttons inside the embedded `InlineExperienceReviewSection` (`showManualToggle={false}`), while keeping both
    controls in `ChatStage`'s standalone experience drawer.
- Fixed truncated raw JSON blobs in the `过程与工具事件` panel (`src/orchestrator/team-orchestrator.ts`, `web/src/utils.ts`):
  - Replaced `.slice(0, 16000)` raw event serialization with compact valid JSON tool-event notices (`type`,
    `toolCallId`, `toolName`, truncated `args`, `isError`).
  - Added regex fallback parsing in `formatNoticeEventLine` (plus `isKeyNoticeEvent`) so previously persisted
    truncated tool notices also render cleanly without dumping raw file contents.
- Fixed UI visual clutter across the `ChatStage` collaboration popover and `ExperienceReviewPanel` (`web/src/components/ChatStage.tsx`, `ExperienceReviewPanel.tsx`, `web/src/styles.css`):
  - Removed duplicate red `待复核` alert badges and empty `命中 0 · +0 / -0` telemetry from newly distilled `candidate`
    items (keeping `+1`/`-1` feedback on verified rules) and removed nested card borders inside the floating
    drawer.
  - Rendered long delegation briefs/answers as collapsible Markdown cards, ordered `过程与工具事件` newest-first with a
    `仅看关键/异常事件` filter and progressive disclosure (`80` items initially), and aligned `.btn-pill-outline.active`
    styling with `.collab-tab-btn.active`.
- Fixed worker `runPromptAndWait` still hitting a 30-minute (`1,800,000 ms`) cutoff in `TeamOrchestrator`:
  - `dispatchMatter` previously left `run.timeoutMs` as `undefined` (before resolving `turnDeadlineMs`), causing
    `executeWithWorker` to fall back to `PiRpcWorker`'s `1,800,000 ms` hard timeout.
  - Resolved `run.timeoutMs` and `run.deadlineAt` cleanly (`PA_TURN_TIMEOUT_MS` -> `PA_PROMPT_TIMEOUT_MS` ->
    `5,400,000 ms`) so both lead and delegated workers receive remaining turn budget, and aligned `PiRpcWorker`'s
    standalone default to `5,400,000 ms` (90 minutes).
- Allowed updating `observerMemberIds` via `PATCH /api/matters/:id` and the `ChatStage` observer seat popover even
  while a matter turn is running (still returning HTTP 409 for active workspace switches), so users can invite or
  adjust observers live without stopping the lead.
- Restored live execution progress, elapsed timer, streamed partial output, and the Stop button across browser refreshes (`F5`):
  - Snapshotted in-flight runs in `src/server/app.ts` (`activeRuns` on `GET /api/bootstrap` and `activeRun` on
    `GET /api/matters/:id`) and hydrated them in `web/src/App.tsx`.
- Distinguished server shutdown/restart aborts (`cancelReason: "shutdown"`) from user-initiated stops in
  `TeamOrchestrator` so restarts no longer claim "已按你的要求停止本次执行".

### Added
- Added Default Organization (`默认组织`, `org-default`) management and workbench-wide organization visibility:
  - **Storage & Startup Migration (`src/storage/`, `src/server/main.ts`)**: Added `organizations.is_default` migration,
    `DEFAULT_ORGANIZATION_ID`, `ensureDefaultOrganization`, `setDefaultOrganization`, `getDefaultOrganization`, and
    `assignOrphanWorkspacesToDefaultOrganization` (seeding the default org on startup when none exist).
  - **HTTP API (`src/server/app.ts`)**: Added `POST /api/organizations/:id/default`, `isDefault` support on organization
    `POST`/`PATCH`, `repoGitUser` enrichment on workspace DTOs, and automatic attachment of new workspaces without
    explicit `orgId: null` to the active default organization.
  - **UI Visibility (`ChatStage.tsx`, `MaterialsView.tsx`, `TeamView.tsx`, `ExperienceReviewPanel.tsx`)**: Surfaced
    active organization pill, hero context bar (`组织` / `仓库` / `Git 真实提交者`), and org-prefixed workspace
    selector in 「新建事项 / 对话页」, plus default-organization badge/switching in `TeamView` and default org
    pre-selection in `MaterialsView` and `ExperienceReviewPanel`.
- Strengthened organization and member identity, Git commit attribution, and 3-tier experience/memory isolation (`role_general` / `company_private` / `project_private`):
  - **Storage & Identity Resolution (`src/storage/`)**:
    - Added `organizations` table, `workspace_links.org_id`, `member_memories.org_id`, and private `team_members`
      identity columns (`git_name`, `git_email`, `identity_summary`) with additive SQLite migrations + default
      backfills, plus `resolveEffectiveGitIdentity(member, organization)`.
    - Preserved customized private identities on `syncRoleTemplates` and kept shareable `roles/*.md` serialization sanitized.
    - Upgraded `listRelevantMemories`, `findActiveDuplicateMemory`, and `validateMemoryReplacement` so
      `company_private` shares across workspaces belonging to the same `orgId` (preserving legacy single-workspace
      fallback when ungrouped) while isolating other organizations and strict `project_private` repo memories.
  - **Orchestrator & Real Git Attribution (`src/orchestrator/team-orchestrator.ts`, `src/rpc/team-extension.ts`)**:
    - Injected `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL`, `PA_MEMBER_*`,
      and `PA_ORG_*` env vars into `workerFactory` runs (verified against real `git commit` overriding repo
      `.git/config`).
    - Added a structured `## 角色与组织身份（Role & Organization Identity）` section and grouped 3-tier memory subsections
      to `buildMemberPrompt`, and routed `propose_experience` + `distillExperiences` `company_private` memories to
      `orgId` when the active workspace belongs to an organization.
  - **HTTP API & Workbench UI (`src/server/app.ts`, `web/src/`)**:
    - Added `/api/organizations`, `PATCH /api/organizations/:id`, `PATCH /api/workspaces/:id`,
      `PATCH /api/members/:id`, and `orgId` support on bootstrap, workspace creation, and memory CRUD.
    - Added Organization Management strip, inline member identity + Git signature editor, 3-tier memory scope
      summary & filter in `TeamView`, Organization selector in `MaterialsView` and `ExperienceReviewPanel`, and
      offline tests (`test/phase2-orchestrator.test.ts`, `test/rsi-boundaries.test.ts`,
      `test/phase3-server.test.ts`).
- Added end-to-end chat image upload, drag-and-drop, and clipboard paste support (`src/server/`,
  `src/orchestrator/team-orchestrator.ts`, `src/index.ts`, `web/src/`):
  - **Composer UX & Preprocessing (`web/src/`)**:
    - Added image picker button + hidden file `<input>`, drag-and-drop overlay on `.composer-dock-inner`, clipboard
      `onPaste` image capture, removable thumbnail bar above `.pill-composer`, support for image-only or text+image
      submission (`MAX_COMPOSER_IMAGES = 6`, PNG/JPEG/WebP/GIF with client canvas downsizing via
      `prepareComposerImages`), and in-bubble image thumbnails with click-to-zoom lightbox (`parseMessageImages`).
  - **Upload Persistence & Serving (`src/server/`)**:
    - Added `uploadsDir` option (`.data/uploads` in `main.ts`, bounded in-memory fallback when omitted in tests),
      36MB JSON request limit (HTTP 413), MIME/base64/count/5MB validation (`HttpRequestError`), safe
      `GET /api/uploads/:filename` serving, and image-only `POST /api/matters` / `POST /api/matters/:id/messages`
      support.
  - **Orchestrator & Pi RPC Multimodal Forwarding (`src/orchestrator/team-orchestrator.ts`)**:
    - Added `PromptImageAttachment`, extended `DispatchMatterInput` and `RpcWorkerLike.runPromptAndWait` with
      `images?: ImageContent[]`, forwarded attached images to both lead and `runObservers` workers, persisted
      lightweight `{ url, mimeType, name }` references in user message `metadata.images` (without storing base64
      blobs in SQLite), and annotated historical turns (`[附带 N 张图片]`) for newly joining workers/observers.
- Added `npm(0.9.x) run demo:rsi`, an isolated real-Pi check for proposal tools, committed candidates, document files,
  version-specific feedback and tool-free reflection, plus regression tests for scope, failed-parent rollback,
  replacement invariants, feedback deltas and shutdown/cancellation.
- Added `skills/technical-writing/SKILL.md` (wired into all four default role
  definitions in `roles/`, listed in `skills/README.md`, and reinforced in `TeamOrchestrator` &
  `publish_deliverable` schema) establishing the deliverable-writing standard:
  - **简练 · 有重点 · 有过程** (1–3 sentence `changeNote`, lead-with-conclusions structure, mode separation, and concise
    verification/collaboration evidence without raw log walls).
- Added end-to-end cancellation support for in-flight AI experience distillation:
  - Added `abortDistillation(matterId)` & `signal` propagation in `TeamOrchestrator.distillExperiences` (`src/orchestrator/team-orchestrator.ts`, also triggered during `shutdown()`).
  - Added `POST /api/rsi/distill/abort` and response-close abort propagation on `POST /api/rsi/distill` (`src/server/app.ts`), plus `取消提炼` buttons alongside active distill states in `DeliverableCard` and
    `InlineExperienceReviewSection` backed by browser `AbortController` (`web/src/api.ts`, `web/src/App.tsx`,
    `web/src/components/`).
- Preserved execution progress snapshots and resumption briefs across interrupted turns:
  - Saved `progressSnapshot` metadata (stopped stage, label, elapsed duration, active delegations, and recent
    activity logs) on both failed (`src/server/app.ts`) and aborted (`TeamOrchestrator`) `user`-channel messages
    via shared `buildProgressSnapshot`.
  - Rendered collapsible `<ProgressSnapshotCard />` summaries below warning/aborted bubbles in `ChatStage` (`web/src/components/ExploringStatus.tsx`, `web/src/styles.css`), and injected a scoped
    `buildInterruptionResumeBrief` summary when the lead resumes so follow-ups like `"继续"` pick up from the
    breakpoint without re-running completed work.
- Implemented the Phase 4 RSI experience-distillation, verification, and acceptance-linked evaluation loop across
  storage, tool bridge, orchestrator, HTTP/SSE server, and web UI (while keeping unattended scheduled overnight
  runs and public marketplace out of scope):
  - **Storage & Schema (`src/storage/`)**:
    - Added `status` (`candidate` | `verified` | `rejected` | `superseded`), `rationale`, `source_deliverable_id`,
      `superseded_by`, `supersedes_memory_id`, `applied_count`, `positive_count`, `negative_count`,
      `last_applied_at`, and `updated_at` on `member_memories`, plus `deliverables.feedback_rating` (`positive` |
      `negative` | `neutral`).
    - Added `memory_applications` table with idempotent outcome tracking (`recordMemoryApplications`,
      `evaluateMatterMemories`, `evaluateMemory`, `updateMemory`, `markMemorySuperseded`,
      `findActiveDuplicateMemory`).
  - **Active-Work Proposal & Isolated Reflection (`src/rpc/`, `src/orchestrator/team-orchestrator.ts`)**:
    - Added `propose_experience` Pi extension tool (enabled for lead & internal specialists, blocked in observer
      mode via `PA_CAN_EXPERIENCE="false"`, staged and committed as `candidate` only on non-aborted completion).
    - Added `TeamOrchestrator.distillExperiences()` running a read-only no-tools reflection worker (`--no-extensions --no-skills --no-mcp --tools ""`, `noSession: true`) to extract deduplicated candidates and
      `supersedesMemoryId` suggestions; differentiated `[已验证]` vs `[待验证]` in prompt injection and recorded memory
      injections cleanly.
  - **HTTP/SSE & Workbench UI (`src/server/app.ts`, `web/src/`)**:
    - Extended `POST /api/deliverables/:id/feedback` with optional `rating` and `autoDistill`, and added
      `POST /api/rsi/distill`, `PATCH /api/memories/:id`, `POST /api/memories/:id/evaluate`, and
      `GET /api/memories/:id/applications`.
    - Upgraded `DeliverableCard` / `DeliverablesView` (acceptance rating chips, AI experience distillation action,
      auto-distill toggle, manual `company_private` scope + rationale + `candidate`/`verified` draft controls) and
      `TeamView` (verified vs pending candidate badges, status filter tabs, rationale & hit/+/- telemetry, inline
      verify/edit/scope-switch/evaluate/reject/add actions).
  - **Offline Tests**: Added `test/rsi-lifecycle.test.ts` and HTTP/SSE RSI integration
    tests in `test/phase3-server.test.ts` (44 offline tests passing).
- Raised the default multi-agent matter turn ceiling in `TeamOrchestrator` from 30 minutes (`1,800,000 ms`) to 90
  minutes (`5,400,000 ms`, configurable via `PA_TURN_TIMEOUT_MS` / `PA_PROMPT_TIMEOUT_MS`) with explicit timeout
  duration in the error message, preventing active multi-specialist chains from timing out right before final lead
  synthesis while preserving `PiRpcWorker`'s 300s inactivity watchdog.
- Proactive meeting-room observer participation (`observerMemberIds` on matters):
  - Enforced `PA_CAN_DELEGATE`/`PA_CAN_PUBLISH` restrictions, isolated `observer` Pi session scope, and `[SILENT]`
    no-op filtering vs independent `user`-channel interjections tagged with `observerIntervention: true`.
  - Added `PATCH /api/matters/:id` observer updates with 409 busy guard, per-speaker avatars/ `旁听补充` badges in
    `ChatStage`, and a meeting-seat selector pill in the composer bar.
- Persisted Pi session continuation scoped by matter, member, workspace path and conversation mode, including
  restart recovery, scoped handoff context, legacy session lookup and session-header validation.
- Shipped Pi extension with real `delegate_to_member` and `publish_deliverable` tools over an authenticated
  per-worker loopback bridge. Internal work returns to the caller and stays in collaboration records.
- Actual loading of the 13 initial role Skills, explicit tool selection, delayed capability handshake for
  dynamically registered tools, and required tool/MCP dependency checks.
- SQLite matter execution ownership, cancellation across delegation trees, bounded delegation depth/count,
  duplicate-call handling, and orderly service shutdown.
- `npm(0.9.x) run demo:team` verifies real Pi model delegation, an actual document, and recall after restarting the host
  process in a disposable workspace/database. Regression tests cover continuity, isolation, tool transport and
  failure/cancellation boundaries.

### Changed
- Refactored Phase 4 RSI experience distillation & verification into a multi-role, multi-dimensional, in-context workflow:
  - **Experience Dimensions & Multi-Role Attribution (`src/storage/`, `src/rpc/`, `src/orchestrator/team-orchestrator.ts`)**:
    - Added `category` (`efficiency` | `troubleshooting` | `collaboration` | `user_correction` |
      `domain_constraint` | `general`) to `member_memories` and `propose_experience` (with SQLite schema migration
      + backfill); extended `updateMemory` and `PATCH /api/memories/:id` to support reassigning `memberId` and
      updating `category`.
    - Updated `TeamOrchestrator.distillExperiences()` to default to `scopeMode: "team"`, gathering all
      participating roles (`lead`, `user` speakers, `internal_collab` delegates, observers) plus user corrections,
      failure/error notices, and interrupted `progressSnapshot`s so candidates are attributed to the specialist who
      solved or owns each insight rather than flattening everything onto the deliverable author.
  - **Cross-Role Evaluation & Server Broadcasts (`src/server/app.ts`)**:
    - Updated `POST /api/deliverables/:id/feedback` to score applied memories across all participating members on
      the matter, and broadcast `memory_updated` for every affected role when distilling or reassigning
      experiences.
  - **In-Context Review Loop (`web/src/components/ExperienceReviewPanel.tsx`, `DeliverableCard.tsx`,
    `ChatStage.tsx`, `TeamView.tsx`)**:
    - Replaced cross-page hunting with shared `InlineExperienceReviewSection`, `ExperienceItemCard`, and
      `ManualExperienceForm` components embedded directly inside `DeliverableCard` (`本次协作提炼与关联经验` +
      member/category selectors + explicit scope labels) and `ChatStage`'s floating `经验复盘` header tab (works
      mid-flight before any deliverable is published).
    - Added batch-approve (`全部核验通过`), member/category editing, and clickable source links (`查看原对话` / `查看来源成果`) in `TeamView`.
- Switched turn and worker execution timeouts to an activity-driven Goal/Plan-friendly model (Solution A):
  - Defaulted `PA_TURN_TIMEOUT_MS` / `PA_PROMPT_TIMEOUT_MS` to `0` (disabling the fixed wall-clock guillotine while
    work is actively progressing, with positive ms overrides still supported).
  - Raised the inactivity watchdog default from `5` minutes to `15` minutes (`900,000 ms`, configurable via
    `PA_IDLE_TIMEOUT_MS` or `0` to disable) while keeping `suspendIdleTimeout()` across host-bridged delegations,
    deliverable publishing, and dialogs.
- Anchored composer popovers (`.quick-prompts-popover`, including the `旁听` member picker and `+` starter prompt
  menu) with `position: absolute; bottom: calc(100% + 8px)` above `.composer-dock-inner` plus click-outside and
  `Escape` dismissal, preventing them from resizing the composer dock or shifting the main message stream.
- Converted `ChatStage`'s top-right collaboration drawer (`.collab-dock-panel`) into an anchored floating overlay
  popover (`top: 64px; right: 24px`) with click-outside and `Escape` dismissal, so opening `团队委托 · 事件` no longer
  pushes down or squeezes the main conversation stream.
- Tightened proactive observer background injection (`buildObserverContextDigest`):
  - Late-joining or active observers now receive only a compact summary (matter title/summary, delivered milestone
    titles, up to 16 truncated recent user-channel excerpts capped within 6,000 chars, plus the current turn's
    prompt & lead reply) rather than dumping full 20,000-character verbatim transcripts.
- Role directory discovery now excludes `README.md`, so local asset documentation does not become an invalid team member.
- Follow-up messages keep the matter's lead and workspace; a new matter still uses explicit selection, initial
  keyword routing or the primary contact, while specialist collaboration is decided by the executing member.
- Ordinary replies and clarification no longer become automatic documents or mark the matter delivered:
  - Only the lead publishes reviewable milestones, explicitly requested versions or substantial revisions, with a
    required change basis linked to the source conversation.
  - Internal specialists return results to the lead; drafts are staged, validated and archived only when the turn succeeds.
- Company-private memories now require a workspace to be injected; unscoped historical memories remain viewable;
  imported role definitions do not install plugins or Skills automatically.
- Removed the UI's `修改` prefix shortcut that implicitly exported any reply as a new version; revision requests now
  use the same explicit milestone decision as other dialogue.
- Active turns reject concurrent messages and workspace switches with HTTP 409; saved session failures are reported
  instead of silently starting a new conversation.
- Fixed `ChatStage` top collaboration header label & drawer placement:
  - Split the ambiguous combined count into `团队委托 (N) · 事件 M`, docked the panel directly beneath `.stage-header` so
    clicking it stays visible regardless of scroll position, and separated `团队内部委托` and `过程与工具事件` into explicit
    tabs.
- Fixed 300s HTTP bridge transport timeout during long colleague delegations:
  - Replaced `fetch()` in `team-extension.ts` with `node:http` (`timeout: 0`, avoiding Undici's 300s
    `headersTimeout`) and disabled `requestTimeout`/`headersTimeout` in `team-tool-bridge.ts`.
  - Removed failed delegation entries from `run.delegations` on error so same-task retries execute a fresh worker
    instead of replaying cached failures.
- Added humanized role mood micro-animations to `BotFaceIcon` (idle blinking, thinking glance/bob + thought
  bubbles, focused tool-scanning eyes, waiting-user attention pip, and finalizing happy eyes with reduced-motion
  support) and redesigned `ExploringStatus` + `Sidebar` into a live team desk showing per-role animated avatars,
  labeled 5-stage stepper, active colleague cards, and recent tool/writing activity feed.
- Aligned frontend state with the backend turn & scope boundaries:
  - Prevented optimistic workspace changes from masking 409/errors, guarded active-turn sends/switches in
    `ChatStage`, kept SSE connections open across matter switches via refs, rendered deliverable `changeNote`
    summaries in `DeliverableCard`, and labeled memory workspace bindings in `TeamView`.
- Suspended parent `PiRpcWorker` inactivity watchdog while host-bridged team tool calls (`delegate_to_member`,
  `publish_deliverable`) are executing:
  - Preserved child worker idle watchdogs and overall turn deadlines, forwarded delegated colleague progress (`activeDelegations`, concrete tool path/command summaries, throttled writing snippets, and `recentLogs`
    activity feed) plus `collabUpdated` SSE sync to `ExploringStatus` and `App.tsx`, and added per-turn collapsible
    delegation summary cards plus structured delegation/event sections in `ChatStage` (`协作过程`).
- Marketing's declared tools now match the installed Pi baseline (`read`, `bash`), replacing the unimplemented
  `web_search` declaration; no claim of a dedicated search service is made.

## [0.4.0] - 2026-11-14

### Changed
- **Grok-Bot-Inspired Two-Column Interactive Workspace (`web/src/App.tsx`, `web/src/styles.css`, `web/src/hashRouter.ts`)**:
  - Replaced the constrained three-column layout with a `292px` left sidebar (`#f6f8f7`) and a spacious centered
    conversation canvas (`max-width: 820px`).
  - Added tilted SVG bot avatars (`BotFaceIcon`) across the quick-roster strip, active header pill, and
    `#/chats/new` hero; added sidebar matter search toggle and recent-matter status previews.
  - Changed the default landing hash route from `#/deliverables` to `#/chats` so the workbench opens directly into
    the conversation-first workspace.
- **Streamlined Conversation Flow**:
  - Removed duplicate message and full deliverable-card rendering inside `#/chats/:id` and replaced inline chat
    deliverable blocks and feedback forms with a compact one-line archive pill (`✓ 已归档至成果库 · V{n}` with quick
    links to `#/deliverables` and preview URLs), while keeping full deliverable inspection and acceptance feedback
    in `#/deliverables`.
  - Suppressed redundant `matter_settled` top banners when already viewing the settled matter's conversation, and
    simplified `#/chats/new` to a clean centered hero without bulky 3-card onboarding clutter (keeping `+` starter
    prompts accessible from the floating bottom pill composer).

### Added
- **In-Flight Run Abort / Stop Controls**:
  - Added `RpcWorkerLike.abort?()` and `TeamOrchestrator.abortMatter(matterId)` (sends Pi RPC `abort` with a
    `1500ms` fallback to `worker.stop()`, suppresses deliverable archival for aborted runs, and records `[已中断执行]` /
    stop confirmation), plus `DialogBroker.cancelForMatter(matterId)`.
  - Added `POST /api/matters/:id/abort` and the `matter_aborted` SSE event (`src/server/app.ts`, `web/src/api.ts`).
  - Added immediate stop actions in the UI via `ExploringStatus` (`停止` button) and the bottom pill composer (`■`
    `.pill-stop-btn`).
- **Matter Workspace Sync & Live Switching**:
  - Added `PersonalAgentStore.updateMatterWorkspace(matterId, workspaceId)` and `PATCH /api/matters/:id` (`src/storage/repositories.ts`, `src/server/app.ts`, `web/src/api.ts`) so bound repositories can be corrected
    mid-thread.
  - Synced `selectedWorkspaceId` to `matterDetail.matter.workspaceId` on matter load/refresh and persisted
    new-matter selection in `localStorage` (`pa.defaultWorkspaceId`).

### Tests
- Updated `test/phase2-orchestrator.test.ts` and `test/phase3-server.test.ts`:
  - Included HashRouter `#/chats` default route checks and a new server integration test for aborting a running
    matter and updating its bound workspace.

## [0.3.1] - 2026-11-14

### Added
- **V4 UX Guidance, Team Management, Live Progress & Hash Router**:
  - Replaced technical empty state in `交付给我` with a 3-step onboarding card featuring workspace selection and
    one-click starter prompts for `研发经理`, `产品经理`, and `测试经理` (`web/src/App.tsx`).
  - Added `我的团队` tab and backend APIs (`POST /api/members`, `POST /api/members/:id/primary`,
    `GET /api/members/:id/export`, `POST /api/members/import`, `POST /api/memories`):
    - Supports adding custom roles, switching the default primary contact, viewing/saving scoped memories, and
      importing/exporting sanitized role Markdown packages (`src/server/app.ts`, `src/storage/repositories.ts`).
  - Added 5-stage live progress reporting (`DispatchProgressEvent` + `matter_progress` SSE events) across
    `TeamOrchestrator`, HTTP server, and top/right progress cards (`src/orchestrator/team-orchestrator.ts`).
  - Added safe zero- `dangerouslySetInnerHTML` Markdown rendering (`web/src/MarkdownView.tsx`) and completion
    banners on deliverables.
  - Added lightweight URL Hash Router (`web/src/hashRouter.ts`):
    - Supports `#/deliverables/:id`, `#/chats/:id`, `#/chats/new`, `#/team`, and `#/materials` with refresh
      persistence and browser back/forward navigation.
  - Added tests for `matter_progress` SSE, team/memory APIs, and `hashRouter` (`test/phase3-server.test.ts`).

## [0.3.0] - 2026-11-14

### Added
- **Phase 3 V4 Workbench, HTTP/SSE Server & Preview Runner**:
  - Added Node HTTP + SSE backend (`src/server/app.ts`, `src/server/dialog-broker.ts`, `src/server/main.ts`):
    - Supports real-time text streaming, matter dispatch, separated `user` vs collapsed `internal_collab`/`notice`
      channels, interactive `extension_ui_request` approval resolution, deliverable versioning & feedback, and
      workspace binding.
  - Added `PreviewManager` (`src/server/preview-manager.ts`) to launch, monitor, and stop independent local
    preview services (`http://127.0.0.1:<port>`) for V4's "打开查看 →" links.
  - Added React 19.3.0 V4 three-column workbench (`web/src/`, bundled via `esbuild` in `scripts/build-web.mjs`):
    - Includes `交付给我`, `和同事聊`, `已有资料`, collapsible `我的同事`, interactive approval cards, and collapsed `协作对话`.
  - Added Phase 3 server & preview integration tests (`test/phase3-server.test.ts`).

## [0.2.0] - 2026-11-14

### Added
- **Phase 2 Role Templates, SQLite Store & Orchestrator**:
  - Added 4 shareable Markdown + YAML frontmatter role templates under `roles/` (`marketing-lead.md`,
    `product-manager.md`, `engineering-manager.md`, `qa-manager.md`) and loader/serializer (`src/roles/`).
  - Added local SQLite storage built on Node's `node:sqlite` (`src/storage/database.ts`, `src/storage/repositories.ts`):
    - Separates shareable role templates from scoped private memories (`role_general`, `company_private`,
      `project_private`), `matters`, `matter_messages` (`user` / `internal_collab` / `notice` channels), versioned
      `deliverables`, `workspace_links`, and `worker_sessions`.
  - Added `TeamOrchestrator` (`src/orchestrator/team-orchestrator.ts`):
    - Supports keyword-based routing ("按事找人"), workspace `cwd` mounting, internal role-to-role delegation,
      `waiting_user` dialog handling, and auto-versioned deliverable recording.
  - Added Phase 2 unit and orchestration tests (`test/phase2-orchestrator.test.ts`).

## [0.1.0] - 2026-11-14

### Added
- **Phase 1 Pi RPC Worker (`src/rpc/`)**:
  - `attachJsonlLineReader` & `serializeJsonLine` (`src/rpc/jsonl.ts`):
    - Strict LF-only JSONL framing avoiding `node:readline` splitting on `U+2028`/`U+2029`.
  - `PiRpcWorker` (`src/rpc/pi-rpc-worker.ts`):
    - Subprocess-isolated `pi --mode rpc` runner with `id`-correlated commands, `prompt`
      `disposition === "handled"` fast path, and `agent_settled` completion detection.
    - Handles bidirectional `extension_ui_request`/`extension_ui_response`, non-blocking UI notice routing, and
      graceful stdin-EOF shutdown.
  - Smoke demo (`src/demo/rpc-smoke.ts`) verified live against `pi` `1.5.2` using `kimi-coding / kimi-for-coding`.
  - Unit test suite (`test/pi-rpc-worker.test.ts`) covering JSONL framing, concurrent requests, handled prompts,
    streaming, and bidirectional dialogs.
- **Engineering Baseline**:
  - Added TypeScript strict configuration (`tsconfig.json`, `tsconfig.build.json`) targeting Node.js `>= 22.19.0`.
  - Added `@biomejs/biome` `2.3.5` (`biome.json`) with tab indentation, a 120-column line width, and `useConst`.
  - Added root `README.md` and `CHANGELOG.md`.

### Documentation
- Added `docs/architecture.md` (`a91c1cf`): Pi RPC-based system architecture, domain models, and 4-phase roadmap.
- Initialized Git repository and committed baseline product direction, V1–V4 prototypes, and Grok Bot references (`52d8adc`).
