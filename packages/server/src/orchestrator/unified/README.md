# 统一运行时隔离模块（`orchestrator/unified/`）

本目录为单轨统一运行时与 [P-1010](../../../../../docs/proposed/p-1010.md) S2 轻总线委派的实现，严格受 `npm run check:pi-contract` **0 豁免**约束：

- [run-state.ts](run-state.ts) / [run-state-db.ts](run-state-db.ts)：SQLite 状态存储（`projects` / `project_members` / `agent_profiles` / `chats` / `task_runs`）、实时项目 ACL 鉴权与重启恢复（置为 `interrupted`、保留 `piSessionFile` 并抑制未消费事件自动唤醒）；记录类型、行映射、成果合并与 Session Insights 会话文件查询在 [run-state-rows.ts](run-state-rows.ts)
- [project-event-bus.ts](project-event-bus.ts)：SQLite 轻量发布-订阅总线（`project_events` + `project_event_offsets`），强制星型路由、幂等位点推进、Stop 抑制与单批聚合拉取
- [subagent-tools.ts](subagent-tools.ts)：`define_subagent`、纯异步 `invoke_subagent` 与 `report_artifacts` 工具处理器、模型池校验与权限守卫
- [subagent-scheduler.ts](subagent-scheduler.ts)：单实例 FIFO 排队与多实例并发调度器
- [existing-member-model.ts](existing-member-model.ts)：已有实例模型移出池守卫；reviewer 审查报告保存在 TaskRun 与会话中，`bash` 不受 OS 级只读沙箱约束。
- [workspace-write-queue.ts](workspace-write-queue.ts)：基于原生 `tools` 的进程内同仓写串行队列（`realpath` 路径规范化、单回合持锁防死锁、响应 `AbortSignal`）
- [unified-runner.ts](unified-runner.ts) / [unified-runtime.ts](unified-runtime.ts) / [pi-rpc-executor.ts](pi-rpc-executor.ts)：Main Agent 编排、Project 子 Tab 无模式切换 `steer`（Main 不登记 steer；含结算竞态降级追问与空闲态 `user_direct_subagent`）、Pi 原生 `--tools` 轻量装配与 SSE 广播
  - [unified-pi-config.ts](unified-pi-config.ts)：缓存稳定的 system prompt 与 Pi spawn 配置（精确 `--tools`、紧凑 `PA_*` 环境变量）；[unified-turn-types.ts](unified-turn-types.ts)：执行器请求/结果与回合输入输出契约（均经 `unified-runner.ts` 重导出）
  - [runtime-broadcast.ts](runtime-broadcast.ts)：SSE 广播执行器包装、会话级 `background_command` 与 Space 成果关联；[personal-chat-turns.ts](personal-chat-turns.ts)：个人/仓库对话 Main 多轮与轻量子代理回合
- [index.ts](index.ts)：模块公共出口

对应便携扩展见 [pi-extensions/unified-board](../../../../../pi-extensions/unified-board/README.md)，离线与零费用真机协议验证见 [test/unified/unified-stage2.test.ts](../../../../../test/unified/unified-stage2.test.ts)、[test/unified/unified-stage3.test.ts](../../../../../test/unified/unified-stage3.test.ts)、[test/unified/unified-stage4.test.ts](../../../../../test/unified/unified-stage4.test.ts) 与 [test/unified/unified-pi-rpc-protocol.test.ts](../../../../../test/unified/unified-pi-rpc-protocol.test.ts)。
