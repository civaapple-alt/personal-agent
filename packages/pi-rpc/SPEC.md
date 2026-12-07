---
id: module-pi-rpc
type: module-design
status: active
title: "@pa/pi-rpc — 纯 Pi RPC 子进程原语底座"
parent: architecture
depends-on: [module-contracts]
tags: [pi-rpc, subprocess, protocol]
---

## 职责

`@pa/pi-rpc` 封装与本机 `pi --mode rpc` 子进程的底层通信原语：进程拉起、JSONL 帧编解码、会话命令（`prompt`、`abort`、`get_commands`）、流式事件订阅、超时/清理以及 `ctx.ui` 对话框往返桥接（`DialogBroker`）。本包只关心 Pi RPC 协议本身，不含任何 PA 业务模型或 SQLite 逻辑。

## 公开面

- 进程会话控制器、RPC 命令发送器、事件订阅与中断句柄。
- 本地目录安装：Pi 包（`package.json` 的 `pi` 资源，或顶层 `skills` / `prompts` / `extensions` / `themes`）交给 `pi install <绝对路径>`，本地包记住原路径，不复制。其他目录只登记为市场，不批量启用。市场条目来自 `marketplace.json` 或目录里的插件和技能；没有本地文件的条目不能启用。点「添加」才把该插件的技能、命令和子智能体复制到 `~/.pi/agent/skills/pa-local/<市场>/<插件>/`。目录自身有 `SKILL.md` 时，这一项目录就是技能，整目录复制。取消会从 `enabled.json` 去掉该条目，并删除 `pa-local/<市场>/<插件>/` 里的副本；来源目录保持不动。详情按技能、子智能体、MCP、规则、命令分组读取本地目录。`agents/*.md` 只作为按次派发的角色参考，不成为 `AgentProfile`，frontmatter 里的工具名也不是白名单。派发契约见 [submodule-server-orchestrator](../../packages/server/src/orchestrator/SPEC.md)。`source.json` 记录来源，`enabled.json` 记录已启用条目。
- `pa-local` 是 PA 放副本的目录，不是 `pi install` 的安装位置。Pi 自己的包记在 `~/.pi/agent/settings.json` 的 `packages`：`npm:` 在 `~/.pi/agent/npm`，`git:` 在 `~/.pi/agent/git`，`local:` 保留原路径。Pi 启动时递归扫描 `~/.pi/agent/skills`：目录里有 `SKILL.md` 就把它当作技能根并停止下探，没有就继续进子目录，所以 `pa-local` 里的副本会被发现。`source.json` 和 `enabled.json` 只给 PA 用，Pi 不把它们当技能。带 `disable-model-invocation: true` 的技能被发现后仍只通过 `/skill:<名称>` 显式调用。个人模式随这份用户技能目录一起扫描；团队隔离传 `--no-skills` 时不扫描宿主机上的 `pa-local`。登记见 [pi-compatibility.md](../../pi-compatibility.md) 的 `pi-pa-local-skill-copies`。
- `DialogBroker`：将 Pi 子进程发出的结构化 UI 确认/提问请求挂起为可响应句柄，供宿主 HTTP 接口（`/api/dialogs/:id/respond`）回填结果。
- 目录补充说明：[README.md](README.md)

## 边界

- **允许依赖**：Node.js 内置模块与 `@pa/contracts`（仅类型/共享协议常量）。
- **禁止依赖**：`packages/server`、`apps/*`、`react`、`node:sqlite` 或任何业务仓储（由 `npm run check:boundaries` 强制校验）。

## 不变量

- 严禁在同一子进程上重叠发送冲突的 `prompt` 请求；取消操作必须可靠透传 `abort` 并回收子进程句柄。
- 所有 Pi 协议适配与版本假设必须同步登记在 [pi-compatibility.md](../../pi-compatibility.md)。
