---
name: team-queue
description: 按冻结契约拆分有边界任务队列，通过 invoke_subagent 异步组织只读侦察、串行实现与独立审验
disable-model-invocation: true
---

# Team Queue 协作工作流

当任务包含多个清晰边界的模块或需要“主 Agent 控契约 + 子 Agent 分工实现 + 独立审验”时使用：

1. **冻结契约**：由 Main Agent 先确定接口类型、文件边界与验收标准（必要时写入 Space `main/docs/` 或仓库文档）。
2. **并行侦察（可选）**：通过 `invoke_subagent(profile: "scout", instanceName: "scout-1", title: ..., task: ...)` 异步并行拉起只读侦察，收集 `path:line` 与调用链。
3. **切片实现**：按需通过 `invoke_subagent(profile: "worker", instanceName: "worker-1", title: ..., task: ...)` 派发有边界的实现切片（同仓写型实例自动串行，同实例多任务 FIFO 排队）。
4. **独立审验**：通过 `invoke_subagent(profile: "reviewer", instanceName: "reviewer-1", title: ..., task: ...)` 在独立只读+命令会话中核查改动与测试，结果结算后由事件总线自动汇总给 Main。
5. **主 Agent 收口**：由 Main Agent 核对审验报告、自报成果与 Space 产物，决定是否返工并向用户交付最终结论。
