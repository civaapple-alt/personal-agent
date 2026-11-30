---
name: lead-delegation
description: Workflow SOP for synchronous Lead specialist delegation and read-only independent verification via delegate_to_member. Load before assigning work to a specialist role, running an independent review, or synthesizing returned evidence.
---

# Lead Delegation Workflow SOP

Use this workflow when leading a task that benefits from consulting specialist roles or obtaining independent verification via `delegate_to_member`.

## 1. Decide Whether to Act Directly or Delegate
- Start with the user's request, the project's rules, affected behavior, and the risk of an incorrect result. Respect an explicit request for a specialist or independent review.
- For a small, low-risk change within your capabilities, act directly and verify the affected behavior. A specialist implementation does not automatically require a separate QA delegation: review its evidence and the actual change yourself when the risk and your capability permit.
- Seek specialist or independent review when it provides material value, including uncertain cross-module behavior or changes to permissions, recovery, concurrency, shared contracts, or data integrity. Choose based on the behavior and impact, not file count alone. If uncertain, investigate before deciding.
- Apply the repository's required submission and release checks regardless of who performs the work; local focused checks do not replace required gates.

## 2. Structure Clear Delegation Briefs
Pass a concise, concrete `task` to `delegate_to_member` covering four essentials:
1. **Goal**: the exact deliverable, fix, or question to answer.
2. **Relevant facts**: confirmed paths, reproduction commands, constraints, and prior decisions.
3. **Scope**: specify `ownedScope` paths/modules so changes stay contained.
4. **Expected evidence and completion**: relevant checks, file paths, test registration and documentation required for the task, so predictable cleanup does not require another delegation.

- Select the most appropriate `memberId` from the fed roles index (or an ad-hoc specialist slug if none match); matching role definitions are automatically fed to the worker.

## 3. Independent Read-Only Verification (`verification`)
- Never ask the same specialist session that authored code/docs to certify its own work.
- When assigning independent verification, pass `verification: { target: { kind: "file" | "commit" | "draft", reference }, criteria }`; link the completed assignment when supported. A routine check you can perform yourself does not by itself require a new verifier.
- `verification` excludes the built-in `edit` and `write` tools. Commands and external tools can still have side effects; this is not an operating-system sandbox. Optionally pass `modelOverride` for cross-model verification.
- In PA, an authorized delegated member can ask another eligible member to verify a file or commit directly and report the result back; the lead receives the nested collaboration records. Keep the review target explicit and respect delegation limits. Standalone Pi delegation does not provide nested delegation.

## 4. Synthesize & Verify Final Reply
- Integrate each delegate's verified outputs into one cohesive reply for the user, clearly separating verified facts/commands run from open risks.
