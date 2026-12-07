# 运行与协作参考

本文档描述 Personal Agent（PA）单轨引擎 `UnifiedChatRuntime`（`packages/server/src/orchestrator/unified/`）的三条核心执行主链路、SQLite 轻总线委派、子 Tab `steer` 纠偏、后台长命令与人机门禁不变量。模块边界见 [orchestrator/SPEC.md](../../packages/server/src/orchestrator/SPEC.md)，业务实体见 [domain-model.md](domain-model.md)。

## 链路一：单会话直做流

普通提问、探索、编码与方案梳理默认走最轻路径，无任何多余编排层：

```mermaid
sequenceDiagram
  participant U as User / Web UI
  participant S as Hono API (/api/chats/:id/messages)
  participant R as UnifiedChatRuntime
  participant P as Pi RPC Subprocess
  U->>S: 发送消息（可选图片/文本附件或 /skill:* 命令）
  S->>R: 鉴权与 ACL 校验，创建 TaskRun (queued → running)
  R->>P: pi-rpc-executor 启动或复用 --session 子进程（精确 --tools / --skill / --no-extensions）
  P-->>R: JSONL 流式事件（text_delta / tool_call / tool_result / session_compact）
  R-->>U: 经 /api/events SSE 实时推送状态与增量
  P-->>R: 回合结束，回填 actual_model_json 与 output_text
  R->>S: TaskRun 标记 completed，按需通过 space-tools 保存至目录隔离 Space
```

### 统一消息路由与中断续接

- **原样透传原生命令**：用户输入以 `/` 开头的原生斜杠命令（如 `/skill:*`）原样透传给 Pi，宿主严禁拦截或改写。
- **会话接续与中断续接**：每条 `Chat` 绑定确切 `pi_session_file`；调用 `POST /api/chats/:chatId/abort` 发送 `abort` 并抑制挂起事件的误唤醒；服务崩溃/重启后未终结 `TaskRun` 自动标记 `interrupted` 且绝不盲目重放外部副作用，用户可经 `POST /api/projects/:id/runs/:runId/resume` 显式「带简报续接」。

## 链路二：SQLite 轻总线、纯异步子代理委派与 `steer` 闭环

当任务需要分工实现、多视角调研或独立审验时，主会话通过便携扩展 `pi-extensions/unified-board`（`define_subagent` / `invoke_subagent` / `report_artifacts` / `background_command`）按需拉起具名子代理：

```mermaid
flowchart LR
  Main["主会话 (main Chat)"] -->|invoke_subagent| Bus["SQLite project_events"]
  Bus -->|task.dispatched| Sched["SubagentScheduler (单实例 FIFO)"]
  Sched -->|同仓写入| Queue["workspace-write-queue（串行）"]
  Sched -->|异仓 / 只读| Par["并发执行"]
  Queue --> Sub["具名子代理 (Pi RPC)"]
  Par --> Sub
  User["人类在子 Tab 发言"] -->|运行中 steer / 空闲直聊| Sub
  Sub -->|task.settled + artifacts| Bus
  Bg["background_command"] -->|command.settled| Bus
  Bus -->|单批聚合唤醒| Main
```

- **纯异步零死锁**：`invoke_subagent` 在同一 SQLite 事务内落库 `TaskRun` 与 `task.dispatched` 并立即返回 `{ runId, instanceName, status: "running" | "queued" }`，不阻塞 Main，杜绝 Main 持写锁等待写仓子代理的死锁。
- **严格星型路由与幂等聚合**：禁止子代理互连与递归派生；多个 `task.settled` / `command.settled` 在 `main` 订阅流中排队，空闲边界单批聚合唤醒一次 Main 并推进 `project_event_offsets`；Stop 后抑制唤醒，重启后保留未消费事件但绝不自动唤醒。
- **Space 优先交接（软约定 + 硬展示）**：有实质交付（侦察报告、方案、审验、交接稿）的子代理应在自身 `ownerDir` 写入 Space 并 `report_artifacts`；结算唤醒优先给出 `space_doc` 指针并要求 Main `read_space`——无问题则短收口采用（汇总卡挂上该 Space），有问题或需合并则在 `main/` 写新文档后再短收口（汇总卡只挂 Main 新文档）。无 Space 的短任务仍用截断聊天摘要收口；宿主不因缺少 Space 拦截结算。
- **子 Tab 零模式切换 `steer`**：人类在运行中的 Project 子代理 Tab 发言直接经 Pi RPC `steer` 纠偏当前任务，完成后合并回流 Main；若发送瞬间原回合刚结算则原子降级为 `user_direct_subagent` 追问并提示用户；空闲态直接追问不回传 Main。
- **Main 不接受纠偏**：Project Main 与个人/仓库 Main 的这一轮还在进行时（Main 自己在写、在等子代理、或在「汇总子代理结果」），再发送被拒绝（409）。要改方向，等这一轮结束，或中止；中止停掉这一整轮，包括还在跑的子代理。个人/仓库对话的轻量子代理标签只读，不能纠偏，也不能续聊。
- **后台长命令（`background_command`）**：绑定项目且带 `bash` 权限的 Main 或子代理可运行非交互长命令（`start` / `list` / `output` / `stop`），有界截断日志、独立于单回合超时、不持有 `workspace-write-queue` 写锁；服务退出时 `dispose` 清理整个进程树；终结后发布 `command.settled`。
- **Reviewer 审查**：明确目标和预期行为，审查报告保存在 TaskRun 和 Pi 会话中，供 Main 与用户判断；宿主不自动证明独立性或版本有效性。reviewer 可使用 `bash`，不具备 OS 级只读隔离。

## 链路三：人机确认（`DialogBroker`）与技能沉淀

1. **人机澄清与确认（`DialogBroker`）**：Main 会话的 `ask_user_question` 经 Pi `ctx.ui` 发起逐题请求，前端渲染交互卡片；有执行权限的用户调用 `POST /api/dialogs/:dialogId/respond` 后原回合继续。子代理不装配该工具；取消操作不等同于批准。
2. **技能沉淀**：`pa-capturing-skills` 指导 Agent 根据工作证据提出创建或更新方案，得到用户确认后使用 Pi 原生文件工具保存；PA 不提供逐 Skill 脚本授权。
3. **确定性运行洞察（`session-insights`）**：`GET /api/runtime/insights` 零模型成本确定性扫描可见作用域的真实 Pi `.jsonl` 会话日志。

## 模型配置与运行透明性

- `TaskRun` 同时保存 `requested_model_json` 与子进程实际启动后的 `actual_model_json`；历史无运行证据的记录不补写。
- 平台超级管理员可在平台设置中维护常用模型池；非空时统一过滤可选模型目录，空池回退完整 Pi 目录。
- 所有工具白名单与组织 ACL 属于应用层边界，不构成操作系统级沙箱（详见 [SECURITY.md](../../SECURITY.md)）。
