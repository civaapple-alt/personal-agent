---
name: pa-capturing-skills
description: "Use when evidence from completed work suggests creating or improving a reusable Skill or deterministic helper script."
---

# Capture and improve Skills

1. Identify concrete evidence and a likely future use. Do not turn a one-off task or an unverified idea into a Skill.
2. Inspect existing discoverable Skills, project instructions, and scripts. Prefer a focused update to an existing home when it covers the same work.
3. Choose a destination that the current agent can discover and that the current user is authorized to write. Prefer the project Skill directory for repository-specific work. Do not place personal or private material in a shared project.
4. Prepare a concise proposal with the trigger, intended behavior, target files, and evidence. Ask the user to approve creation or update before writing. If approval is denied or unavailable, stop without writing.
5. After approval, use native file tools to create or edit a standard `SKILL.md` and only the supporting files needed. Keep instructions concise, avoid duplication, and use deterministic scripts only when they add value.
6. Check frontmatter, paths, and the changed content. Where feasible verify the target agent can discover the Skill; report what was checked and any remaining limitations.

Pi's own resource discovery, project trust, and `disable-model-invocation` rules apply. A Skill is not an operating-system sandbox.
