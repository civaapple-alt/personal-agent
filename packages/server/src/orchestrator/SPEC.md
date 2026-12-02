---
id: submodule-server-orchestrator
type: submodule-design
status: active
title: "orchestrator — UnifiedChatRuntime 与单轨执行编排"
parent: module-server
depends-on: [module-contracts, module-pi-rpc, module-pi-extensions]
tags: [orchestrator, unified-runtime, board]
---

## 职责

`packages/server/src/orchestrator` 是个人与团队协作的唯一运行编排核，由 `unified/` 单轨引擎与 `runtime/` 支撑模块组成：

- **`unified/`（单轨统一引擎）**：管理 `UnifiedChatRuntime`、`unified-runner`、`pi-rpc-executor`（按需装配 `--session` / `--skill` / `--tools` / `--offline` / `--approve`）、`board-scheduler` & `board-tools`（多专家分身调度与公告板读写）、`workspace-write-queue`（同仓写串行、异仓/只读并行）、`space-tools`（受 ACL 门控的 Git 空间读写）、`review-evidence`（跨模型独立审验记录）与 `run-state`（运行状态机与中断收敛）。
- **`runtime/`（运行支撑）**：`runtime-info`（如实暴露传给 Pi 的 flags 与边界）、`board-model-pool`（平台常用模型池过滤）、`workspace-customizations`（工作区与本机 Pi 资源发现）与 `session-insights`（零模型确定性扫描真实 Pi `.jsonl` 会话日志）。
- **`human-decision.ts`**：衔接 `DialogBroker` 的人机澄清/确认生命周期。

## 边界与不变量

- **单轨唯一**：不再维护任何平行编排器或角色专用执行轨；所有会话与 Board 分身均经同一套 `pi-rpc-executor` 驱动。
- **同仓写串行**：多个 Board 分身同时写入同一 Git 工作区时必须经 `workspace-write-queue` 串行化，防止工作树损坏；只读与跨仓任务保持并发。
- **独立审验必须可证**：`ReviewEvidence` 仅记录真实执行产生的目标版本、结论与证据，不伪造未执行或未核实作者的验收通过。
- **严守 Pi 契约**：严禁 `--tools *`、严禁 `before_agent_start` 动态拼接工具列表、严禁拦截用户 `/` 斜杠命令。

## 关键决策与权衡

- **同仓写串行优先于强制 Worktree**：默认通过内存 `WorkspaceWriteQueue`（按 `realpath` 归一化）串行化同仓写型实例，保留轻量单仓体验并兼容非 Git 目录；按需物理 Worktree 隔离延后为独立可选能力（不取代写队列兜底）。
- **`main` 与 `subagent` 分层装配**：`pa-extensions/workflow` 仅注入 `main`（防止子代理被根路由劫持反向提问）；有代码仓的 `subagent` 仅装配 5 个只读 `spec_*` 工具，由 `main` 统一负责 Spec 建改与尾部收口，避免多 worker 并发乱建 Spec。
- **已知限制**：`Session Insights` 刻意采用确定性零模型规则扫描；本地 Pi 子进程共享宿主账号权限，不构成 OS 级沙箱。

三条执行主链路的详细时序见 [运行与协作参考](../../../../docs/reference/runtime-collaboration.md)。
