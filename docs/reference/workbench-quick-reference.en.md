# Workbench features at a glance

This reference summarizes current workbench behavior by feature. The [user guide](../guides/user-guide.md) covers the full workbench UI.

## PA and Pi

PA (Personal Agent) is the workbench that manages matters, role collaboration, and decisions. Pi runs the role sessions, connects to models, and invokes tools. PA starts and manages those sessions through Pi's RPC interface.

## Matters and dispatch

Use the composer to ask a question, discuss a proposal, or assign work without switching between separate discussion and execution modes. Mention a role with `@` to select a recipient for the turn; set the matter lead in the collaboration members panel.

For example, asking QA to run the login regression or asking which login cases to cover are both handled directly by the role using its own tools and judgment. Use Stop execution to interrupt an active turn.

## How roles work and execute

Each AI role runs with Pi's default runtime tools, on-demand Skills (via compact, paginated `skill-catalog` and `load_available_skill`), `<pa_docs>` on-demand documentation pointers, and Human Question (`request_clarification`) in a single persistent Pi session per matter workspace (carrying over loaded Skills and anchors across `session_compact`):

- For questions, advice, or status checks, the role replies directly (using read-only inspection when helpful) without modifying files, committing, or publishing deliverables.
- When your intent to act is clear, the role executes, delegates (optionally attaching Space `handoffDocumentIds` with preflight validation), or publishes deliverables within its role boundaries. For direct solo Pi workflows without team delegation overhead, pick `Pi Default`.
- When scope, trade-offs, or side-effecting authorization need your input, the lead calls `request_clarification` to show a decision card and waits for your answer.

## Collaboration and observers

The matter lead replies by default. Use `@` to address a teammate or an AI role (mentioning only human teammates saves the message without triggering AI). When AI observers are enabled, selected AI collaborators can contribute relevant findings after the reply. The lead still responds and delegates according to the matter settings when observers are off. Open the turn’s delegation details to see assignments and reports.

## Decisions

Suppose you ask AI to verify sign-in and the test scope is open. The role can call `request_clarification` to ask whether to include password recovery.

1. The assigned respondent picks “Include password recovery” or enters a custom reply, then submits the answer.
2. The card shows that it was answered and records who answered and when.
3. AI resumes with the selected scope when the matter is idle and dispatch is allowed. An authorized member can continue a saved answer if it has not resumed.

The pending decisions panel links to cards waiting for an answer.

Ask for a decision card demo and open the trial below the help reply to submit a sample answer.

## Roles and permissions

Open Role Architect or invite it from the collaboration members panel. Review each proposed role, its responsibilities, tools, availability scope, and intended matter participation before confirming. Creating a role and adding it to a matter are separate choices.

## Spaces and Git history

Each organization, repository, human user, AI role, and custom space has its own Git repository under a scoped directory in `<dataDir>/spaces/`. Private matters default to the initiator's personal user space; non-private matters default to their repository space or organization space.

Open Space from the matter header or sidebar to browse spaces, create or edit Markdown documents (optionally linked to an organization, repository, and relative file path or URL), and inspect Git commit history and unified diffs. Business repository edits via `write`/`edit` stay in the business repository itself. Matter retrospectives (RSI) distill candidate experiences directly from the conversation and space documents.

Open **Version feedback** to rate or comment on the current commit. Select a historical commit to review that version. Saving again updates your feedback for that commit.

## Models, repositories, and capabilities

Use the composer model picker to select the lead's model for the matter. Authorized administrators configure organization role and platform defaults. Select the matter's repository in its settings.

Web search requires administrator setup. The service account uses Pi to install and manage pstack and other skill packages. Check the active tools for the running role before claiming a capability is available. PA capabilities are configured through platform settings, roles, and skills. Pi manages installation of its own extensions. New PA product capabilities require a maintained PA release.

Ask what tools or extensions the role can use to see the tools reported when it started in this workspace. Human Question provides `request_clarification`. Leads use it to request decisions from people, and collaborators use it to ask their delegator.

The lead receives team role declarations and the latest scoped internal startup evidence. A role definition or historical tool list does not guarantee a future worker's tools or success. Tool registration does not prove credentials, network, or provider operation; a call without a reported error does not prove output quality. Ordinary collaborators with `bash` can modify files even without `write`. Observers and independent verifiers use narrower tool lists. Pi runs with the service account's permissions and is not an OS sandbox.

For GitHub fetches, matter events identify a temporary clone, an API view, or an unknown retrieval method when the tool result supports that classification. A temporary clone may disappear when the worker exits; it is not a registered workspace. Verify the path or fetch again before reuse. Report inspected files, known truncation, and verified revisions without inventing file counts or claiming to have inspected other local copies.

## Team experience

When a repeatable workflow or deterministic helper script works well, a role can stage a standard `SKILL.md` + `scripts/*` proposal via `propose_skill` for human confirmation and govern script execution in **Settings → Skills & Trust** using the Four-Step Trust `tool_call` gate. Deterministic **Session Insights** scans real Pi session logs and feeds findings into Role Architect team healthchecks (`read_team_roles` / `propose_role`) so role boundaries and Skills evolve from real evidence.
