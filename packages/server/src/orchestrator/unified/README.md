# 统一运行时隔离模块（`orchestrator/unified/`）

本目录为 `P-1004` / [P-1004-B](../../../../../docs/proposed/p-1004-b.md) 阶段 2 的隔离实现（先建后拆，暂不替换 `0.9.x` 默认运行路径），严格受 `npm run check:pi-contract` **0 豁免**约束：

- [run-state.ts](run-state.ts)：`0.10.0` 隔离 SQLite 状态存储（`projects` / `project_members` / `agent_profiles` / `chats` / `unified_board_*` / `task_runs`）、实时项目 ACL 鉴权与重启恢复（置为 `interrupted` 并保留 `piSessionFile`）
- [board-tools.ts](board-tools.ts)：极简 2 工具面（`board_add` / `board_post`）校验、阶段 2/3 工具权限守卫、模型池策略集成与环回 HTTP Bridge
- [review-evidence.ts](review-evidence.ts)：`P-1004-C` 独立审验宿主元数据（目标摘要防漂移 `stale`、独立性 `confirmed` / `unconfirmed` 标注、非 OS 级沙箱明示）与已有实例模型移出池守卫
- [workspace-write-queue.ts](workspace-write-queue.ts)：`P-1004-D` 基于原生 `tools` 的进程内同仓写串行队列（`realpath` 路径规范化、单回合持锁防死锁、响应 `AbortSignal`）
- [board-scheduler.ts](board-scheduler.ts)：统一公告板 `@mention` 调度器（单成员单并发 + 多 `@` 合并唤醒、仅在 `completed` 推进游标、多只读并行与步数/往返熔断）
- [unified-runner.ts](unified-runner.ts)：Main Agent 直做与协作编排入口、字节稳定 Profile/模型池摘要与 Pi 原生 `--tools` 轻量装配构建器
- [index.ts](index.ts)：模块公共出口

对应便携扩展见 [pi-extensions/unified-board](../../../../../pi-extensions/unified-board/README.md)，离线与零费用真机协议验证见 [test/unified/unified-stage2.test.ts](../../../../../test/unified/unified-stage2.test.ts)、[test/unified/unified-stage3.test.ts](../../../../../test/unified/unified-stage3.test.ts)、[test/unified/unified-stage4.test.ts](../../../../../test/unified/unified-stage4.test.ts) 与 [test/unified/unified-pi-rpc-protocol.test.ts](../../../../../test/unified/unified-pi-rpc-protocol.test.ts)。
