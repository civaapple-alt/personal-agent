---
name: proposal-scoped-execution
description: Advance one numbered project proposal through a bounded, evidence-backed implementation slice when it sits under a broader roadmap or contains multiple stages.
---

# Proposal-scoped execution

Use this skill when asked to implement or advance an existing numbered proposal. Treat the selected proposal as the scope boundary and the roadmap as a portfolio map. Do not turn “advance this proposal” into an instruction to finish every stage or sibling proposal.

## Set one deliverable

1. Read the documentation index, the selected proposal, and only the roadmap sections that explain its dependencies or sequencing. Check the proposal's current status, stage, acceptance criteria, and linked sibling proposals.
2. Check Git status and the current commit before editing. Preserve existing user changes and distinguish them from work for this slice.
3. Translate the request into one concrete deliverable from the selected proposal. Prefer the smallest unresolved behavior or evidence gap that can be implemented and reviewed independently. State the slice and its stop condition before broad implementation when the request is open-ended.
4. Keep sibling proposals and unrelated roadmap items out of scope. If an acceptance criterion reveals a dependency, document it and continue only when it is necessary for the selected slice.

## Implement against evidence

- Trace the chosen acceptance criterion to its owning code path, persisted state, user-visible result, and existing tests before changing code.
- Make the smallest complete change at the layer that owns the behavior. Add a focused regression test for the reproduced gap and update the owning README, proposal evidence, and changelog when the change is substantive.
- Validate in increasing scope: focused tests for the changed path, relevant checks, then the repository's full required checks once after the slice is stable. After a failure, fix its cause and rerun the narrow check before repeating broad suites.
- Keep evidence types distinct. A unit test, isolated browser test, real Pi process with a local fake endpoint, and a real external side effect prove different things. Record what each establishes and what remains unverified.
- If validation tools generate files that another checker scans, run them in an order that avoids generated artifacts being mistaken for source documents.

## Stop and report

Stop when the chosen slice meets its stated acceptance criteria and has reviewable evidence. Report the change, validation results, known limits, and the next proposal or unresolved slice. Do not mark the entire proposal complete unless every proposal-level completion criterion has been audited.

When committing, group a reviewable behavior with its tests and necessary documentation. Avoid a commit for every intermediate test/fix cycle. Rewrite existing history only when the user clearly requests history cleanup; first confirm the target range is local and unpublished, preserve the requested anchor, and verify the resulting tree is identical to the pre-rewrite tree.
