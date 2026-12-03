---
id: task-default-scratch-workspace
type: task-spec
status: done
title: "New Chat workspace picker + scratch default workspace"
parent: module-web
depends-on: [submodule-server-server]
references: []
implements: []
covers: []
tags: [workspace, chat, composer, default-cwd]
---

## Intent

New Chat（非 Project）可在 Composer 选择工作区，并提供「临时工作区」选项：cwd 独立于业务仓（默认 `~/.pa/workspaces/default`），便于临时问答、不代入项目 AGENTS.md / 仓库 Skills。与 Project 无关。

## Acceptance

1. 落地 New Chat：Composer 工作区锚点可切换「临时问答」+ 已登记业务仓；仅草稿可改。
2. 「临时问答」经 boot 登记，路径为 `PA_DEFAULT_WORKSPACE_DIR` 或 `~/.pa/workspaces/default`，含最小 AGENTS.md。
3. `+ New Chat` 默认选中临时问答；Repos 仓 `+` 仍绑该仓。
4. 已发送个人对话与 Project 锚点只读。
5. SPEC / CHANGELOG / `test/scratch-workspace.test.ts` 覆盖。

## Decisions

- Composer 锚点仅落地 New Chat 可选。
- 临时仓登记为固定 Workspace（优先 id `ws_pa_scratch`）。
- 已发出个人对话不可改绑。

## Design

- `ensureScratchWorkspace` in `packages/server/src/server/scratch-workspace.ts`; called from `bootHost`.
- Contracts: `PA_SCRATCH_WORKSPACE_ID` / `NAME` / `isScratchWorkspace`.
- Web: landing picker in `UnifiedComposerDock`; `App` New Chat selects scratch; `sessionStore` persists `pa.defaultWorkspaceId`.
