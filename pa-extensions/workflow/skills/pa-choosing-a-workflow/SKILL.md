---
name: pa-choosing-a-workflow
description: "Use at the start of a new piece of work involving project spec onboarding, any feature/behavior change/bug fix, multi-specialist board collaboration or independent review, formal Space deliverables, or reusable skill capture. Not for continuing an active workflow, plain questions, read-only checks, or edits that change no behavior."
---

# Choosing a Workflow (Root Router)

Classify new workflow-eligible work and hand off to exactly one workflow skill. Work already routed resumes its active workflow instead of re-entering this router. Never run a routed skill from memory — read its `SKILL.md`.

## Classify

Evaluate the new request in order:

1. **No code workspace bound?** Inspect the actual workspace or attachment, independently of whether `spec_*` tools exist. A code workspace without Pi tools is still a code workspace. Skip spec onboarding and brainstorming; classify directly across items 4–6 below.
2. **Project spec onboarding?** The user asks to initialize or import specs, or the bound code workspace has no durable specs yet and the user is starting or onboarding the project.
3. **Changes what the product does?** A feature, behavior change, bug fix, or UI/chrome polish in a code workspace — however small, and even when the request already spells out the design or points at a visual reference. Light polish still routes here; **pa-brainstorming** scales down (short `task-spec`, skip interview) instead of exiting the workflow.
4. **Multi-specialist delegation or independent review?** Work requiring parallel specialists (`scout`/`planner`/`worker`/`reviewer`) via `define_subagent` / `invoke_subagent` or independent reviewer reports.
5. **Formal Space deliverable?** Creating or updating a cross-project plan, research brief, or formal deliverable in a PA Space (`save_space_page`).
6. **Reusable skill or script capture?** Distilling a proven workflow, user correction, or deterministic helper script as a standard Pi Skill.

If none applies (plain questions, explanations, read-only checks, typos, doc/config-only edits, or mechanical refactors), proceed directly without announcing a workflow.

If the route is genuinely ambiguous, ask one concise clarifying question per **pa-asking-clarifications** rather than guessing. Match ask count and execution density to user signals (high-bandwidth go-ahead vs fatigue / shallow topic familiarity) using that same norm — PA reduces collaboration friction, not only missing facts.

## Route

| Classification | Route |
| --- | --- |
| Project spec onboarding (code workspace) | Read and follow **pa-setting-up-a-project** |
| Feature, behavior change, or bug fix (code workspace) | Read and follow **pa-brainstorming** |
| Multi-specialist board collaboration / independent review | Read and follow **pa-team-collaboration** |
| Formal Space deliverable | Read and follow **pa-space-deliverables** |
| Reusable skill / script capture | Read and follow **pa-capturing-skills** |
| None of the above | Proceed directly without announcing a workflow |

One route per piece of work. If a code change also needs multi-specialist execution or a Space deliverable, run **pa-brainstorming** first and transition afterward.

## Red flags — stop and re-route

- Editing product code for a feature, behavior change, bug fix, or UI polish without entering **pa-brainstorming**.
- Treating "it's small", "the user already specified the design", or "just match this screenshot" as a reason to skip — the workflow scales down (light polish), it does not switch off.
- Loading **pa-brainstorming** for plain questions, read-only checks, or non-behavior edits.
- Re-entering this router while continuing an already-routed workflow.

## Handoff

Name exactly one target: **pa-setting-up-a-project**, **pa-brainstorming**, **pa-team-collaboration**, **pa-space-deliverables**, **pa-capturing-skills**, or **no matching workflow** (proceed directly).
