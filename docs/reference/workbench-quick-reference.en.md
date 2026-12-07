# Workbench Quick Reference

Concise reference for Personal Agent (PA) `0.10.x` unified workbench behavior. See the [User Guide](../guides/user-guide.md) for walkthroughs and [architecture.md](../../architecture.md) for core decisions.

## PA and Pi

PA is a self-hosted, cross-project collaborative AI workbench handling Org/Workspace RBAC, `Project`/`Chat`/`UnifiedBoard` orchestration, directory-based Spaces, and Pi Skills. **Pi** is the sole execution engine owning models, sessions, compaction, and tool loops, driven by PA over local `pi --mode rpc` subprocesses.

## Projects, Workspaces, and Chats

- **Workspaces**: Register local or managed Git repositories with optional restricted member ACLs and Pi project trust settings.
- **Projects & Chats**: A `Project` links one or more workspaces and a default shared `Space`. Daily work runs in a persistent `Chat` (`--session`) with native `/skill:*` passthrough, image/text attachments, and explicit abort (`POST /api/chats/:chatId/abort`).

## On-Demand UnifiedBoard & Independent Review

- For multi-specialist work or cross-model verification, the main chat spawns isolated `AgentProfile` instances (`builtin: scout, planner, worker, reviewer` plus custom profiles) via `invoke_subagent` and exchanges updates through `unified_board_posts`.
- Queued writes to the same repository serialize within this PA process; background commands do not hold that lock and may write concurrently.
- Reviewer reports remain in TaskRun output and sessions. Reviewer can use `bash`; it is not confined by an OS-level read-only sandbox.

## Human-in-the-Loop (`DialogBroker`)

When the Main Agent calls `ask_user_question`, Pi dialogs appear through `DialogBroker`. Submitting a response (`POST /api/dialogs/:dialogId/respond`) resumes the Pi turn.

## Spaces

Spaces store documents and artifacts in ordinary directories under `.data/spaces/`. Individual user spaces are private to their owner. Current Spaces do not provide Git commit history or version feedback.

## Models and Skills

- **Model Resolution**: Configured across chats, `AgentProfile`s (with `org_agent_profile_overrides`), and platform defaults, optionally filtered by the platform model pool. Every `TaskRun` records both requested and actual runtime models.
- **Skills**: Propose evidence-backed creation or updates and use native file tools after user approval. Pi discovers Skills according to its resource and workspace trust rules.
- **Session Insights**: Deterministic, zero-LLM scanning of real Pi `.jsonl` session logs surfaces recurring command failures and rework hotspots.
- **Security Note**: Pi and its tools run with the host OS account's permissions; application-level tool allowlists are not an OS sandbox (see [SECURITY.md](../../SECURITY.md)).
