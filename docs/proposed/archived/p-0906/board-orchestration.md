# P-0906：Board 动态协作与编排

| 字段 | 值 |
| --- | --- |
| 状态 | 已完成 |
| 最近更新 | 2026-11-29 |
| 目标版本 | 0.9.0 |

返回 [P-0906 总览](README.md)。

## 3. 编排引擎与异步唤醒闭环

### 3.1 核心调度与状态流转

```mermaid
stateDiagram-v2
    [*] --> waiting: Coordinator 动态组队并发 #1 assign
    waiting --> working: 公告板出现 @agent 新帖 (读取 > last_read_post_no)
    working --> waiting: 发帖汇报/交接并退出 Pi 进程 (更新 last_read_post_no)
    working --> blocked_human: 调用 request_clarification 或 @user
    blocked_human --> working: 用户回答决定 -> 自动写回板帖并唤醒
    waiting --> retired: Coordinator 确认验收完成并退场
    working --> stopped: 用户中止或宿主异常关闭
    stopped --> waiting: @mention 或用户恢复后按 --session 续接
```

### 3.2 四项核心编排规则

1. **板内原语工具（`pa-extensions/board`）**：
   - `spawn_board_agent({ agentId, displayName, boardRole, sourceMemberId?, brief, skills?, ownedScope, acceptanceCriteria?, modelOverride? })`：**仅 `Coordinator` 可调用**，按当前任务动态创建垂直切片成员或引入 CoE 模板，声明其独占文件边界、装配的 CoE Skills 与任务验收标准。
   - `post_to_board({ kind, mentions, refPostNos?, summary, body, artifacts?, verification? })`：写入 `matter_board_posts` 获取连续 `#N` 帖号；**硬校验**禁止 `@all` 群发（在 PA 桥接 `board-runner.ts`、HTTP `POST /api/matters/:id/board/posts` 与便携扩展 `LocalBoardStore` 三端均拦截拒绝），且 `verifier` 不得与被验收产出作者为同一 `agent_id`。
   - `read_board_post({ postNos })`：当板帖长正文被宿主折叠或经 Pi Compaction 后，成员按帖号按需读取完整 `body`。
2. **基于游标的增量唤醒（零冗余 Token）**：
   - 宿主监听器检测到新帖的 `mentions` 包含目标 `agent_id` 后，将其状态置为 `working`（若当前仍在 `working`，新帖直接排队，等当前轮退出后再消费）。
   - 拉起 `pi --mode rpc --session` 时，宿主**仅注入 `(last_read_post_no, latest_post_no]` 区间内的板帖摘要**（包含 `ref_post_nos` 提示）；长正文默认只给 `summary` + 帖号，需要细节再调 `read_board_post`。跑完一轮立刻释放 Pi 进程并推进 `last_read_post_no`，成员回到 `waiting` 零成本态。
3. **管理者原则：`Observe by default, Intervene by exception`**：
   - **平时休眠、信任授权**：只要 `builder` 与 `verifier` 在板上通过 `@verifier` / `@<builder>` 闭环返工，且 `mentions` 不含 `coordinator`，**`Coordinator` 始终保持 `waiting`**，既不截留沟通带宽，也不消耗任何模型 Token。
   - **三种异常/边界唤醒**：
     1. 成员显式 `@coordinator`（验收全通过请求收尾、需求冲突、连续返工超限需要裁决）；
     2. **`@monitor`（升级版 [turn-monitor.ts](../../../../packages/server/src/orchestrator/execution/turn-monitor.ts)）**：除保留单 Worker 180 秒无活动心跳提醒外，新增板级扫描——当 `matter` 处于 `board` 模式且未闭环、所有成员均为 `waiting` 且无待决用户提问超过阈值（如 30 秒无新 `@mention` 派发）时，自动写入一条 `author_type = 'monitor'` 的板帖点名 `@coordinator`（或唯一卡点成员）解卡；
     3. **用户随时插话**：用户向主对话发消息时，唤醒休眠的 `Coordinator`（读取增量板帖后立即掌握全局并调整指令）。
4. **定制 Verifier、`ownedScope` 写门禁、返工熔断与故障治理（0.9.1 硬化）**：
   - **CoE 底座 + 任务级定制**：`verifier` 可选复用 `qa-manager` 等 CoE 模板或由 `Coordinator` 现场定制，重点在于由 `Coordinator` 注入本次任务专属的 `acceptance_criteria` 与 `owned_scope`（验证命令、核查清单），且宿主对其工具集按只读/测试边界约束，禁止其直接修改业务源码。
   - **Pi 原生 `ownedScope` 写边界门禁**：[pi-extensions/board/scope-guard.ts](../../../../pi-extensions/board/scope-guard.ts) 在 PA 宿主与独立模式共用 `PA_BOARD_OWNED_SCOPE` 注册 Pi `tool_call` Hook，当 `builder` 试图通过 `write`/`edit` 修改超出其 `ownedScope` 的文件（含路径穿越）时直接阻断（不限制只读检查）。
   - **同仓库 Builder 写串行化**：[board-runner.ts](../../../../packages/server/src/orchestrator/execution/board-runner.ts) 在共享同一本地 `repoPath`（无独立 `worktreePath`）时自动将多个 `builder` 的写轮次串行调度，只读 `verifier` 仍可并行运行不互相阻塞，并在 `matter_board_members.worktree_path` 预留字段供后续按需演进 `git worktree` 真并行写入。
   - **`verify_rework` 连续返工熔断**：同一 `builder` 连续收到 `verify_rework` 达到阈值（默认 `3` 次，支持 `PA_BOARD_MAX_REWORK_ROUNDS` / `boardMaxReworkRounds`；便携 `LocalBoardEngine` 同口径支持 `maxReworkRounds`）时自动停止继续派发返工，写入 `monitor_alert`（`rework_limit_exceeded`）并由 `@monitor` 发 `escalate` 帖交由 `@coordinator` 裁决。
   - **总控与成员故障治理**：`builder`/`verifier` 执行抛错时标记为 `stopped`、写入 `monitor_alert`（`worker_execution_failed`）并由 `@monitor` 升级至 `@coordinator`；`coordinator` 首次异常自动重试 1 次（`coordinator_retry`），若仍持续失败则标记 `stopped` 并向主对话写入 `outcome: "failed"` 的显式错误回报，消除静默 `"已完成本轮看板协同。"` 假完成。

### 3.3 能力中心（CoE）× 信任四步 × RSI 统一沉淀闭环

`board` 模式的复盘与沉淀**不另建私有记忆表**，继续顺着 Pi 原生 `SKILL.md`、`roles/*.md`、`skill_trust_policies` 与 `session-insights` 纹理运行，将运行经验统一沉淀为四类可复用资产：

| 沉淀资产类型 | 沉淀入口与载体 | 信任门禁与治理（Four-Step Trust） | 证据来源与复用方式 |
| --- | --- | --- | --- |
| **1. 专业执行技能（Skills & Scripts）** | `builder` 通过 `propose_skill` 沉淀标准 `SKILL.md` + `scripts/*`（按 `global`/`org`/`personal`/`workspace` 落盘） | 经用户审核落盘默认 `autonomous`，未审脚本默认 `confirm` 经 `DialogBroker` 确认，`disabled` 阻断 | 挂载于对应作用域 `--skill`，供后续事项直接发现与执行 |
| **2. 角色模板与 Role–Skill 关联** | 某类动态切片成员在多个 `board` 事项中反复出现且运行稳定时，通过 `propose_role` 沉淀为 CoE 角色模板并固化 `skills` 关联清单 | 需经有权限用户确认卡落盘（`.data/roles/`），按 `roleScope` 隔离 | 后续 `Coordinator` 可通过 `sourceMemberId` 一键引入并继承整套绑定 Skills |
| **3. Coordinator 管理与协作经验** | 将有效的切片划分策略、并发冲突规避、返工收敛阈值与授权规则通过 `propose_skill` 沉淀为**编排管理类 Skill** | 管理类涉及高风险批处理脚本时同样受 `skill_trust_policies` 约束 | 自动挂入 Coordinator 的能力清单，直接提升后续任务的动态组队与授权水平 |
| **4. Verifier 验收经验与检查脚本** | 将可复用的边界反例清单、迁移校验脚本、静态/端到端验收脚本沉淀为**验收类 Skill + `scripts/*`** | 验收脚本执行同样走 `tool_call` Hook 与 `skill_trust_policies`（`confirm` → `autonomous`） | Coordinator 在 `spawn_board_agent` 定制 `verifier` 时按任务类型按需装配 |

**确定性 RSI 证据闭环**：
- `matter_board_posts` 中的 `verify_rework` 返工频次、`escalate` 升级原因与 `matter_events` 中的 `monitor_alert` 停滞告警，配合 Pi JSONL 会话日志，作为零模型成本 `session-insights` 与 `team-health.ts` 的结构化体检证据；
- 在「团队协作体检」中可据此直接识别高频返工模式或缺失的 Role–Skill 关联，并生成 `propose_skill` / `propose_role` 改进建议。
