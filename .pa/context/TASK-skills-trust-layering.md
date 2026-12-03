---
id: task-skills-trust-layering
type: task-spec
status: done
title: "Skills settings: five source layers, no aggregate 全部 rows"
parent: module-web
depends-on: []
tags: [web, settings, skills, ux]
---

## Goal

Settings → 技能 left nav groups by real skill origin; no per-section「全部」aggregate rows.

## Product

Confirmed source layers:
1. **本机 Pi 包** — `pi install` / `pi list` (short `pstack`, full `git:github.com/backnotprop/pstack`).
2. **PA 随包** — startup `--skill` mounts (`pa-builtin:*`); not `--extension`.
3. **PA 平台托管** — only `.data/skills/{global,orgs,users,workspaces}`, by scope.
4. **宿主机用户** — OS user running PA: `~/.agents/skills` and `~/.pi/agent/skills` (≠ PA personal scope).
5. **工作区仓库** — each bound repo’s `.agents/skills` / `.pi/skills`, keyed by repo path.

No「全部托管 / 全部内置 / 全部 Pi 原生」nav rows. Default selection = first non-empty leaf. Dedup paths that appear in both managed scan and `get_commands`.

## Design

Client-only classification in `skillsTrustUtils.ts`; rewire `SkillsTrustNav` / `SkillsTrustPanel`. Path→`git:`/`npm:` package id; unit tests for parsers. SPEC + CHANGELOG.
