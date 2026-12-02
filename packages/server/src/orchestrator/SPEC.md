---
id: submodule-server-orchestrator
type: submodule-design
status: active
title: "orchestrator — UnifiedChatRuntime 与单轨执行编排"
parent: module-server
depends-on: [submodule-server-storage, submodule-server-rpc, submodule-server-extensions]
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

三条执行主链路的详细时序见 [运行与协作参考](../../../../docs/reference/runtime-collaboration.md)。
