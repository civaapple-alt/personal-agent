---
name: team-queue
description: "Orchestrate a development task as an architecture-first queue. The main agent evaluates scope and freezes contracts, then delegates independent bounded slices to FlashWorker, reviews outputs, handles coupled lifecycle work, and verifies the combined result. Use for multi-file refactors, migrations, staged proposals, broad debugging, and test completion where work can be split safely."
argument-hint: "[goal, proposal, issue, file-scope]"
disable-model-invocation: true
---

# Architecture-first team queue

Use this workflow when one task contains multiple independently deliverable slices. The current main agent remains the architect and final reviewer.

## 1. Establish the queue

- Read the relevant repository instructions, proposal or issue, and owning module READMEs.
- Check Git state and preserve unrelated work.
- Split the request into independently reviewable items with a clear stop condition.
- Classify each item:
  - **Main-owned**: architecture, contracts, coupled state machines, permissions, protocol, persistence, security, and final integration.
  - **FlashWorker-safe**: pure functions, mechanical migration, independent view models, formatting, fixtures, and focused tests after their contract is frozen.
- State the queue before broad implementation. Do not execute later items early.

## 2. Freeze contracts in the main context

Before delegating:

- Identify exact files, symbols, source ranges, inputs, outputs, and existing exports.
- Record behavior and invariants that cannot change.
- Specify forbidden areas and required compatibility re-exports.
- Name focused tests and repository gates for the slice.

If these facts are not yet known, continue the investigation in the main context instead of delegating.

## 3. Delegate only independent slices

Invoke the hidden `FlashWorker` custom agent for bounded FlashWorker-safe items.

Each delegation must contain:

- one concrete deliverable and stop condition;
- the frozen contract and forbidden scope;
- exact files to inspect and edit;
- required tests and validation commands;
- whether to edit documentation;
- an explicit instruction not to commit unless the user requested it.

Run independent worker tasks in parallel only when they do not edit overlapping files, share an unstable contract, or depend on one another's output. Prefer separate tasks for overlapping scopes.

## 4. Review worker output

After each worker completes:

- inspect the actual diff, not only the worker summary;
- verify that contracts, exports, invariants, and scope were preserved;
- rerun targeted checks when evidence is missing or suspicious;
- fix integration issues in the main context;
- keep each independently reviewable slice as a separate commit when committing is requested.

Reject a worker result that changes a frozen interface or broadens scope. Do not normalize an incorrect result by changing the contract afterward.

## 5. Finish coupled work and verify

Keep these in the main context:

- asynchronous lifecycle and cancellation;
- React Hook or SSE ordering;
- authorization and persistence transactions;
- RPC framing, process ownership, and session recovery;
- cross-module integration and final behavior review.

Use [the repository development guide](../../../docs/guides/development.md) to choose validation. Run the narrow checks first, then the required repository gates. Distinguish passing tests, browser evidence, real-model evidence, and known pre-existing failures.

## 6. Report and continue

Report the completed queue items, commits, validation, retained risks, and the exact next item. Do not mark the whole task or proposal complete until every stated acceptance condition has evidence.
