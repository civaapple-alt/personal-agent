# 运行与协作参考

本文档描述 Personal Agent（PA）单轨引擎 `UnifiedChatRuntime`（`packages/server/src/orchestrator/unified/`）的三条核心执行主链路、并发写串行机制、跨模型独立审验与人机门禁不变量。模块边界见 [orchestrator/SPEC.md](../../packages/server/src/orchestrator/SPEC.md)，业务实体见 [domain-model.md](domain-model.md)。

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
  R->>P: pi-rpc-executor 启动或复用 --session 子进程（精确 --tools / --skill / --offline）
  P-->>R: JSONL 流式事件（text_delta / tool_call / tool_result / session_compact）
  R-->>U: 经 /api/events SSE 实时推送状态与增量
  P-->>R: 回合结束，回填 actual_model_json 与 output_text
  R->>S: TaskRun 标记 completed，按需通过 space-tools 保存至 Git Space
```

### 统一消息路由

- **原样透传原生命令**：用户输入以 `/` 开头的原生斜杠命令（如 `/skill:*`）原样透传给 Pi，宿主严禁拦截或改写。
- **统一输入入口**：提问、方案梳理与代码执行均在同一对话输入流完成，无需手动切换模式。

### 会话范围与接续

- **会话接续**：每条 `Chat` 绑定确切 `pi_session_file`，续聊时按原会话文件与工作区上下文恢复；丢失或损坏的会话文件明确报错，不静默新建空会话冒充接续。
- **中断与失败语义**：调用 `POST /api/chats/:chatId/abort` 向 Pi 子进程发送 `abort` 并标记 `cancelled`；失败或中断均保留已产出正文与错误信息，不保证自动回滚已发生的磁盘或外部命令副作用。

## 链路二：按需多专家 Board 协作与跨模型独立审验

当任务需要分工实现、多视角评审或独立验收时，主会话通过便携扩展 `pi-extensions/unified-board` 按需拉起多专家分身：

```mermaid
flowchart LR
  Main["主会话 (main Chat)"] -->|board_spawn| Sched["board-scheduler"]
  Sched -->|同仓写入| Queue["workspace-write-queue（串行）"]
  Sched -->|异仓 / 只读| Par["并发执行"]
  Queue --> Sub["AgentProfile 分身 (Pi RPC)"]
  Par --> Sub
  Sub -->|board_post| Board["unified_board_posts"]
  Board -->|@reviewer| Rev["独立审验分身（可选跨模型）"]
  Rev --> Ev["review_evidence (confirmed/fresh)"]
  Ev --> Main
```

- **专家派生（`board_spawn`）**：从 `agent_profiles`（含内置 `scout` / `planner` / `worker` / `reviewer` 及自定义画像）实例化 `unified_board_members`，应用组织级覆写与平台常用模型池（`board-model-pool`），按各自精确 `--tools` 白名单启动独立 Pi RPC 子进程。
- **同仓写串行、异仓/只读并行（`workspace-write-queue`）**：当多个带写权限的 Board 分身指向同一本地 Git 工作区时，写执行经 `workspace-write-queue` 串行排队，避免并发改写破坏工作树；只读分身与不同仓库的分身并行执行。
- **独立审验与证据（`review-evidence`）**：验收类 `TaskRun` 记录审验者与作者运行 ID、开始与结束时的工作区摘要（`start_digest_json` / `end_digest_json`），并由宿主计算 `independence_status`（`confirmed` / `unconfirmed`）与 `freshness_status`（`fresh` / `stale`）。如果被审代码在审验期间发生变化或无法确认作者与审验者分离，状态会如实标出，不伪造通过结论。

## 链路三：人机确认（`DialogBroker`）与四步技能信任

高风险操作、关键方案分叉与脚本复用均通过 Pi 原生扩展钩子与宿主门禁闭环完成：

### 等待人类决定

1. **人机澄清与确认（`DialogBroker`）**：
   - Pi 扩展（如 `human-question` 的 `request_clarification` 或脚本执行门禁）通过 `ctx.ui` 发起结构化请求；
   - `@pa/pi-rpc` 将其挂起为等待中的 Dialog，`TaskRun` 状态切换为 `waiting_human`，前端渲染交互卡片；
   - 有权限的用户调用 `POST /api/dialogs/:dialogId/respond` 提交答复后，Pi 子进程立即收到结果继续原回合。
2. **四步技能信任（`skill-capture` + `skill_trust_policies`）**：
   - 步骤 1–2（沉淀）：对话中跑通的流程或脚本通过 `propose_skill` 生成提案，经人类确认后原子落盘为标准 `SKILL.md` + `scripts/*`，下一轮由 Pi `--skill` 原生发现；
   - 步骤 3–4（门禁与升权）：脚本执行由 Pi `tool_call` hook 拦截核查 `skill_trust_policies`，默认需人工确认（`confirm`），运行稳定后可在「设置 → 技能与信任」由人类显式升级为自主执行（`autonomous`）或随时停用。
3. **确定性运行洞察（`session-insights`）**：
   - `GET /api/runtime/insights` 以零模型成本确定性扫描可见作用域的真实 Pi `.jsonl` 会话日志，汇总高频失败命令、返工与工具使用证据，供持续改进 Skill 与工作流。

## 模型配置与运行透明性

- `TaskRun` 同时保存 `requested_model_json` 与子进程实际启动后的 `actual_model_json`；历史无运行证据的记录不会按当前配置补写。
- 平台超级管理员可在平台设置中维护常用模型池；非空时统一过滤可选模型目录，空池回退完整 Pi 目录。
- 所有工具白名单与组织 ACL 属于应用层边界，不构成操作系统级沙箱（详见 [SECURITY.md](../../SECURITY.md)）。
