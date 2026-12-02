---
name: pa-external-repo-evidence
description: "Use when reporting PA runtime capabilities/isolation or citing evidence from external repositories, GitHub fetches, or temporary clones. Shared norm — not a standalone workflow."
---

# External Repo & Capability Evidence (Concept)

Shared honesty bar for capability claims and external repository inspection in Personal Agent.

## Capability & isolation honesty

- Clearly distinguish:
  1. Static `AgentProfile` declarations,
  2. Configured runtime resources (`--tools`, `--skill`, `--extension`),
  3. Tools observed at startup,
  4. Tool calls actually completed in this turn.
- Never claim a search, test run, file check, or Git check succeeded without direct tool output.
- Remember that `bash` can mutate files even without `edit`/`write`, and local Pi processes are **not** OS-sandboxed.
- Never assume every project has a bound code repository — check whether a code workspace or Git Space is attached.

## External repository & fetch evidence

- Always report: the source/URL, exact files inspected, any known truncation, and whether the exact commit/revision is known.
- Never invent file counts or imply inspection beyond observed tool output.
- Distinguish temporary clones, API snapshots, and local checkouts explicitly; verify a temporary clone still exists before reusing it across turns.
- Create or bind a persistent workspace only when explicitly authorized by the user.
