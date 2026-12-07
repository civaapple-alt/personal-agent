---
id: pi-compatibility
type: architecture-design
status: active
title: Personal Agent — Pi RPC 与生态兼容性登记表
parent: architecture
covers: [pi-rpc-protocol, pi-cli-flags, pi-extension-hooks, pi-resource-discovery, pi-contract-gate]
tags: [pi, compatibility]
---

## 用途

本文件集中登记 Personal Agent（PA）对本机 **Pi CLI / Pi RPC 协议 / Pi 扩展钩子** 的显式依赖、宿主侧适配点以及移除门禁。任何针对 Pi 行为的新增适配、环境变量约定或版本假设都必须登记于此；当上游 Pi 行为变化或适配不再需要时，按登记的移除条件清理，避免历史兼容代码堆积。

## 当前依赖的 Pi 原生契约

| 能力面 | PA 使用的 Pi 机制 | 所属模块 | 约束与验证方式 |
| --- | --- | --- | --- |
| **RPC 子进程协议** | `pi --mode rpc`（stdin/stdout JSONL：`prompt`、`abort`、`get_commands`、事件流、UI Dialog 往返） | `packages/pi-rpc` | 协议解析与超时重试集中在 `@pa/pi-rpc`，不散落到业务编排层；实机验证见 `npm run demo:rpc` |
| **会话持久化与压缩** | `--session <path>` + `session_compact` 事件续接 | `packages/server/src/orchestrator/unified` | 不在宿主手工拼装历史 `transcript`，长会话续接完全依赖 Pi 原生会话文件 |
| **静态工具边界** | `--tools <list>` 精确传参 | `packages/server/src/orchestrator/unified/pi-rpc-executor.ts` | 严禁 `--tools *` 或 `setActiveTools(getAllTools())`（由 `npm run check:pi-contract` 全仓 0 豁免强制拦截） |
| **Skill 与扩展装载** | `--skill <dir>`、`-e <ext>`、`--no-extensions` | `packages/server/src/orchestrator/unified/pi-rpc-executor.ts`、`packages/server/src/extensions/` | 尊重 `disable-model-invocation: true`，手动 Skill 通过 `get_commands` 暴露为 `/skill:*`，不反向正则抓取 `<available_skills>` |
| **工具调用与人机确认门禁** | 扩展 `ctx.ui`（经 `DialogBroker` 桥接至 `/api/dialogs/:id/respond`） | `pi-extensions/ask-user-question`、`packages/pi-rpc` | 提问走 Pi 原生 UI 通道；PA 不再提供逐 Skill 脚本信任 hook |
| **命名系统提示段（Prompt Cache 稳定）** | `before_agent_start` 原地写入 `event.systemPromptOptions.sections[<key>]` 且不返回 `systemPrompt` | `pi-extensions/spec-graph`（`pi-spec-graph`）、`pa-extensions/workflow/pi`（`pa-workflow`，仅 `role === "main"`） | 仅做分段 diff 补丁而不强制整段重写系统提示；`pi-spec-graph` 按激活 `--tools` 白名单自动在读写/只读间切换；`pa-workflow` 绝不注入 `subagent`；已在本机 `pi 1.7.0` 通过 `npm run check:pi-packages` 与 3 条真机冒烟实测 |

## 宿主侧适配点登记

| 适配 ID | 现象 / 原因 | 当前宿主处理 | 移除或升级门禁 |
| --- | --- | --- | --- |
| `pi-offline-default` | Pi 启动时默认联网检查更新与模型目录，在离线/内网/受限环境会拖慢启动 | 当前统一执行路径未传 `--offline`；其他发现或探测路径需分别核实，不能将其写成统一运行时保证 | 当上游 Pi 提供内置非阻塞启动检查且不影响离线环境启动时复评 |
| `pi-local-resources-tristate` | 个人本机期望继承 `~/.pi` / `~/.agents` / `pi install` 已装包，多租户团队部署需防止宿主机个人资源泄漏 | 隔离模式传 `--no-skills --no-prompt-templates --no-context-files --no-approve`，PA 与受信任本地工作区 Skill 通过 `--skill` 显式装配；Pi 原生 `--append-system-prompt <file>` 装配可信工作区根上下文，真实 Pi 1.7.0 验证显式 Skill 与上下文，命令列表按工作区 ACL 发现 | 架构级安全边界，长期保留 |
| `pi-pa-local-skill-copies` | 技能组和 Claude 插件不是 Pi 包。`pi install` 只登记一个空扩展，看不到里面的技能。Pi 的包在 `settings.json` 的 `packages`（`npm:` → `~/.pi/agent/npm`，`git:` → `~/.pi/agent/git`，`local:` 保留原路径） | 添加后把技能复制到 `~/.pi/agent/skills/pa-local/<市场>/<插件>/`。个人模式依赖 Pi 递归扫描用户技能目录发现其中的 `SKILL.md`；`source.json` 与 `enabled.json` 只给 PA 登记。`disable-model-invocation: true` 仍只通过 `/skill:*` 显式调用。团队隔离的 `--no-skills` 不扫描这份宿主机目录 | Pi 能直接安装并发现这类目录，或不再递归扫描 `agent/skills` 时，去掉 `pa-local` 副本 |
| `pi-workflow-section-active` | 旧版在 `before_agent_start` 返回完整 `systemPrompt` 会导致 Prompt Cache 失效，P-1008 S2 已验证本机 Pi `1.7.0` 支持原地修改 `event.systemPromptOptions.sections["pa-workflow"]` 且不返回 `systemPrompt` | `pa-extensions/workflow/pi/index.ts` 仅对 `role === "main"` 注入 3 行字节稳定路由段（含 compaction 重读兜底），`subagent` 绝不装载；离线单测见 `test/workflow-extension.test.ts`，3 条真机冒烟已实测通过 | 长期不变量（若上游 Pi 调整 `systemPromptOptions.sections` 签名时同步更新） |
| `pi-slash-passthrough` | 用户输入的 `/skill:*` 等原生斜杠命令必须原样透传给 Pi | 由 `scripts/check-pi-contract.mjs` 规则 `no-slash-command-rewrite` 强制禁止拦截或转义 | 长期不变量，不可移除 |
| `pi-s6-tool-cards` | Pi 工具调用结果需要在 PA 运行记录中持久展示 | 精确装配 `visualize`、`suggest_next_steps`（仓库对话的轻量子代理不装配 `suggest_next_steps`）；只记录成功的结构化展示参数及筛选后的网页搜索来源，`visualize` 的 PA 适配禁止文件预览；`ask_user_question` 在 `tool_execution_end` 时记录精简问答（问题、选项标签、回答，不含预览）并带 `textOffset` 就地展示 | Pi 原生提供等价可持久工具展示并支持宿主级能力裁剪时复评；升级时验证工具 Schema、历史记录与取消语义 |
| `pi-ask-user-question-batch` | ThinkRail `ask_user_question` 使用 `message_end` hook 隔离同一模型消息中的提问工具调用，其他调用需在回答后重新发出 | 引入 Apache-2.0 便携扩展，仅在有对话处理器的 Main 会话精确装配；本机 Pi 1.7.0 与本地假模型验证提问、回答、取消和混合工具批次隔离 | Pi 或上游扩展原生提供等价批次语义时复评；升级时验证消息改写、工具执行顺序和取消行为 |
| `pa-ask-card-inline-other` | Pi `ui.select` 不能携带自由文本，扩展的「Other…」需再弹一次 `ui.input`；上游单选题没有「只跳过本题」 | 网页提问卡隐藏 `Discuss this…` / `Chat about this`，选项下内联「其他」输入：以 `value: "Other…"` + `followUpInput` 回应，`DialogBroker` 用该文本直接回答同一对话紧接着的 `input` 对话框（不再展示；下一个不是 `input`、Stop 或取消时丢弃）；扩展本地新增保留选项 `Skip`（本题记为未回答，继续下一题） | Pi 选择框原生支持自由文本、或上游扩展提供单题跳过时移除；升级扩展时核对保留标签与 `dialogs.ts` 的 Other→input 顺序 |

## 核验与升级流程

1. 升级本机 Pi CLI 或修改任何传给 Pi 的 CLI 参数/扩展钩子后，先运行 `npm run check:pi-contract` 与 `npm test`。
2. 涉及真实 RPC 握手、Skill 发现、`tool_call` 拦截或会话压缩时，运行 `npm run demo:rpc` 与 `npm run demo:unified` 做真机冒烟，并将核验结论同步到本登记表。
