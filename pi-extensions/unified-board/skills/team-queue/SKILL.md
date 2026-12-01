---
name: team-queue
description: 按冻结契约拆分有边界任务队列，通过 board_add 与 board_post 组织只读侦察、串行实现与独立审验
disable-model-invocation: true
---

# Team Queue 协作工作流

当任务包含多个清晰边界的模块或需要“主 Agent 控契约 + 子 Agent 分工实现 + 独立审验”时使用：

1. **冻结契约**：由 Main Agent 先确定接口类型、文件边界与验收标准（必要时落盘到仓库文档）。
2. **并行侦察（可选）**：通过 `board_add(profile: "scout", ...)` 并行拉起只读侦察，快速收集 `path:line` 与调用链。
3. **切片实现**：按需通过 `board_add(profile: "worker", ...)` 派发有边界的实现切片（同仓写型实例自动串行，避免文件踩踏）；大段上下文写入仓库文档并在 `brief` 中附路径。
4. **独立审验**：通过 `board_add(profile: "reviewer", ...)` 在独立只读+命令会话中核查改动与测试，审验结论通过 `board_post(mentions: ["main"], ...)` 汇报。
5. **主 Agent 收口**：由 Main Agent 核对审验报告、决定是否返工并向用户交付最终结论。
