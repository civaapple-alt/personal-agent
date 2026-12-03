---
id: module-pi-extensions
type: module-design
status: active
title: "pi-extensions/* — 便携纯 Pi 扩展家族"
parent: architecture
depends-on: []
tags: [extensions, pi-extensions, portable]
---

## 职责

`pi-extensions/*` 存放不依赖 Personal Agent 宿主架构、可直接被原生 `pi` 加载运行的便携扩展与配套 Skills。它们只通过标准 Pi Extension API 与工具契约工作，供 PA 复用也面向原生 Pi 生态保持可移植性。

## 当前扩展家族（5 个功能扩展 + `shared`）

- [ask-user-question](ask-user-question/README.md)：基于 ThinkRail 便携扩展，通过 Pi 原生交互提供 `ask_user_question` 问卷；PA 当前仅在具有人机对话桥接的 Main 会话装配，RPC 使用逐题对话框。
- `next-steps`：提供 `suggest_next_steps` 工具，输出结构化后续建议。
- `unified-board`：提供纯异步子代理委派、成果汇报与后台长命令工具（`define_subagent`、`invoke_subagent`、`report_artifacts`、带 `bash` 权限时的 `background_command`）与配套 Skills（`independent-review`、`team-queue`）。
- `visualize`：提供内联图表与 HTML 预览工具。
- [spec-graph](spec-graph/README.md)：提供分形 `SPEC.md` 派生索引、8 个 `spec_*` 工具（5 只读/校验 + 3 frontmatter 管理）、读写自适应 `pi-spec-graph` 命名系统提示段与配套 Skill（[spec-graph/SKILL.md](spec-graph/skills/spec-graph/SKILL.md)）；`core/` 零 `@pa/*` 且零 Pi 依赖，可直接供宿主复用于只读检索与文档门禁，并提供独立只读 CLI；task-spec 创建与排除准备辅助共用局部 `.pa/.gitignore`，保留已有规则且不修改 Git 元数据；若工作区已跟踪 `.pa/context/`（如本仓库）则进入 tracking mode，不再追加 `/context/`。
- `shared`：跨便携扩展复用的零宿主依赖辅助模块。
- `skills`：可独立加载的便携 Skill，包括访谈技能 [grill-me](skills/grill-me/SKILL.md)，不要求加载提问扩展。

## 边界与不变量

- **零宿主依赖**：严禁 import 任何 `@pa/*` 包、PA 数据库表结构或宿主内部路径（由 `npm run check:boundaries` 与 `npm run check:pi-packages` 强制校验）。
- **原生 Pi 独立可加载**：所有功能扩展与配套 Skills 必须在无 `PA_*` 环境变量的隔离临时目录通过 `npm run check:pi-packages` 原生 `pi --mode rpc --offline` 加载校验。
- **严守 Pi 契约**：必须通过 `npm run check:pi-contract` 全仓 0 豁免检查（不覆写 `--tools` 白名单、不破坏 Prompt Cache、不劫持 `/` 斜杠命令）。

## 关键决策与权衡

- **`spec-graph` 零外部运行时依赖**：内置轻量 YAML frontmatter 解析与无损原地更新器、BM25F/RRF 检索与 NFC 总序遍历，不引入 `yaml` 或 `typebox` 第三方运行时包，确保原生 `pi` 无需额外 `npm install` 即可加载。
- **按激活工具集自适应提示段**：`spec-graph` 在 `before_agent_start` 检查 `pi.getActiveTools()` 自动切换读写/只读/空规则，零 `PA_*` 环境变量依赖，在原生 `pi --tools` 裁剪下同样生效。
