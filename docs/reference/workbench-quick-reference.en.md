# Workbench Quick Reference

Concise reference for Personal Agent (PA) `0.10.x` unified workbench behavior. See the [User Guide](../guides/user-guide.md) for walkthroughs and [Domain Model](domain-model.md) for entity definitions.

## PA and Pi

PA is a self-hosted, cross-project collaborative AI workbench handling Org/Workspace RBAC, `Project`/`Chat`/`UnifiedBoard` orchestration, Git Spaces, and Skill trust gates. **Pi** is the sole execution engine owning models, sessions, compaction, and tool loops, driven by PA over local `pi --mode rpc` subprocesses.

## Projects, Workspaces, and Chats

- **Workspaces**: Register local or managed Git repositories with optional restricted member ACLs and Pi project trust settings.
- **Projects & Chats**: A `Project` links one or more workspaces and a default shared Git `Space`. Daily work runs in a persistent `Chat` (`--session`) with native `/skill:*` passthrough, image/text attachments, and explicit abort (`POST /api/chats/:chatId/abort`).

## On-Demand UnifiedBoard & Independent Review

- For multi-specialist work or cross-model verification, the main chat spawns isolated `AgentProfile` instances (`builtin: scout, planner, worker, reviewer` plus custom profiles) via `board_spawn` and exchanges updates through `unified_board_posts`.
- Concurrent writes to the same repository serialize through `workspace-write-queue`; cross-repo and read-only runs execute in parallel.
- Independent verification records `review_evidence` with `independence_status` (`confirmed`/`unconfirmed`), `freshness_status` (`fresh`/`stale`), and start/end workspace digests.

## Human-in-the-Loop (`DialogBroker`)

When an extension calls `request_clarification` or a script hits a trust gate, the `TaskRun` enters `waiting_human` and renders an interactive card. Submitting a response (`POST /api/dialogs/:dialogId/respond`) resumes the suspended Pi turn immediately.

## Git Spaces & Version Feedback

Organizations, workspaces, individual users (strictly private, owner-only read/write), and custom spaces each own an independent Git repository under `.data/spaces/`. Every save creates a Git commit with full Unified Diff history and per-commit feedback (`space_document_feedback`), without duplicating business repository files.

## Models, Skills & Four-Step Trust

- **Model Resolution**: Configured across chats, `AgentProfile`s (with `org_agent_profile_overrides`), and platform defaults, optionally filtered by the platform model pool. Every `TaskRun` records both requested and actual runtime models.
- **Skill Capture & Trust**: Confirmed `propose_skill` proposals write standard `SKILL.md` + `scripts/*` discovered natively via Pi `--skill`. Script execution is gated by a Pi `tool_call` hook backed by `skill_trust_policies` (`confirm` → `autonomous`).
- **Session Insights**: Deterministic, zero-LLM scanning of real Pi `.jsonl` session logs surfaces recurring command failures and rework hotspots.
- **Security Note**: Pi and its tools run with the host OS account's permissions; application-level tool allowlists are not an OS sandbox (see [SECURITY.md](../../SECURITY.md)).
