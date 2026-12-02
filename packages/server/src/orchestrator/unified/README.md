# 统一运行时隔离模块（`orchestrator/unified/`）

本目录为单轨统一运行时与 [P-1010](../../../../../docs/proposed/p-1010.md) S2 轻总线委派的实现，严格受 `npm run check:pi-contract` **0 豁免**约束：

- [run-state.ts](run-state.ts) / [run-state-db.ts](run-state-db.ts)：SQLite 状态存储（`projects` / `project_members` / `agent_profiles` / `chats` / `task_runs` / `review_evidence`）、实时项目 ACL 鉴权与重启恢复（置为 `interrupted`、保留 `piSessionFile` 并抑制未消费事件自动唤醒）
- [project-event-bus.ts](project-event-bus.ts)：SQLite 轻量发布-订阅总线（`project_events` + `project_event_offsets`），强制星型路由、幂等位点推进、Stop 抑制与单批聚合拉取
- [subagent-tools.ts](subagent-tools.ts)：`define_subagent`、纯异步 `invoke_subagent` 与 `report_artifacts` 工具处理器、模型池校验与权限守卫
- [subagent-scheduler.ts](subagent-scheduler.ts)：单实例 FIFO 排队与多实例并发调度器
- [review-evidence.ts](review-evidence.ts)：独立审验宿主元数据（目标摘要防漂移 `stale`、独立性 `confirmed` / `unconfirmed` 标注、非 OS 级沙箱明示）与已有实例模型移出池守卫
- [workspace-write-queue.ts](workspace-write-queue.ts)：基于原生 `tools` 的进程内同仓写串行队列（`realpath` 路径规范化、单回合持锁防死锁、响应 `AbortSignal`）
- [unified-runner.ts](unified-runner.ts) / [unified-runtime.ts](unified-runtime.ts) / [pi-rpc-executor.ts](pi-rpc-executor.ts)：Main Agent 编排、子 Tab 无模式切换 `steer`（含结算竞态降级追问与空闲态 `user_direct_subagent`）、Pi 原生 `--tools` 轻量装配与 SSE 广播
- [index.ts](index.ts)：模块公共出口

对应便携扩展见 [pi-extensions/unified-board](../../../../../pi-extensions/unified-board/README.md)，离线与零费用真机协议验证见 [test/unified/unified-stage2.test.ts](../../../../../test/unified/unified-stage2.test.ts)、[test/unified/unified-stage3.test.ts](../../../../../test/unified/unified-stage3.test.ts)、[test/unified/unified-stage4.test.ts](../../../../../test/unified/unified-stage4.test.ts) 与 [test/unified/unified-pi-rpc-protocol.test.ts](../../../../../test/unified/unified-pi-rpc-protocol.test.ts)。
