---
name: proposal-scoped-execution
description: Advance a numbered project proposal or a specified stage through its complete, evidence-backed scope without drifting into unrelated roadmap work.
---

# Proposal-scoped execution

Use this skill when asked to implement or advance an existing numbered proposal. Treat the user's request and the proposal as the scope boundary, and the roadmap as a portfolio map.

## Establish the requested scope

1. Read the documentation index, the selected proposal, and only the roadmap sections that explain its dependencies or sequencing. Check the proposal's current status, stage, acceptance criteria, and linked sibling proposals.
2. Check Git status and the current commit before editing. Preserve existing user changes and distinguish them from work for this slice.
3. Match the work unit to the request. “Start” or “advance” a named stage means complete all of that stage's deliverables and acceptance criteria, including integration, documentation and verification. A request for a specific part limits the work to that part; an explicit request to finish the proposal covers the whole proposal.
4. For an open-ended request to advance a multi-stage proposal, choose the next coherent stage based on its dependencies and state the intended scope. Do not reduce a named stage to its first independently reviewable change.
5. Keep later stages, sibling proposals and unrelated roadmap items out of scope unless the user requests them. If a dependency is necessary to finish the requested work, address it within the authorized scope and document it.

## Implement against evidence

- Run each code slice through **pa-brainstorming**: open a `task-spec` that links the proposal and stage and carries the slice's acceptance criteria. The proposal's recorded decisions are the accepted design, so go straight to Build; return to the product or technical phase only for a decision the proposal left open, and record that decision in the proposal too. A stage may need several task-specs; finish each one with `amending-specs.md`.
- Trace each applicable acceptance criterion to its owning code path, persisted state, user-visible result, and existing tests before changing code.
- Make the smallest complete change at the layer that owns the behavior. Add a focused regression test for the reproduced gap. Current behavior goes into the owning `SPEC.md` or README through spec amendment; the proposal records stage status and the verification evidence actually obtained; update the changelog when the change is substantive.
- Iterate within the requested scope: complete the remaining deliverables, integrate them, fix discovered gaps, and validate until its acceptance criteria are met. Internal milestones or commits alone are not reasons to return control to the user — but **unclear decisions, conflicting guidance, or low-bandwidth user signals are** (see **pa-asking-clarifications** pace matching). Prefer a reviewable narrower slice over grinding a full stage while the user is exhausted, distracted, or still forming intent.
- Validate in increasing scope: focused tests for the changed path, relevant checks, then the repository's full required checks once the work is stable. After a failure, fix its cause and rerun the narrow check before repeating broad suites.
- Keep evidence types distinct. A unit test, isolated browser test, real Pi process with a local fake endpoint, and a real external side effect prove different things. Record what each establishes and what remains unverified.
- If validation tools generate files that another checker scans, run them in an order that avoids generated artifacts being mistaken for source documents.

## Stop and report

Stop when the requested scope meets its acceptance criteria and has reviewable evidence, when a real blocker requires user input or an external change, or when continuing would outrun the user's current decision bandwidth (fatigue, reversals, shallow familiarity with the open fork). On a blocker, finish independent work and report exactly what remains and why — including a smaller next slice if the full stage is too heavy right now. Report the change, validation results and known limits, and suggest the next existing stage or a relevant review without starting it automatically. Do not mark the entire proposal complete unless every proposal-level completion criterion has been audited.

When committing, group a reviewable behavior with its tests and necessary documentation. Avoid a commit for every intermediate test/fix cycle. Rewrite existing history only when the user clearly requests history cleanup; first confirm the target range is local and unpublished, preserve the requested anchor, and verify the resulting tree is identical to the pre-rewrite tree.
