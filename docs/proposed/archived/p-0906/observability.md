# P-0906：可观测性与人机介入

| 字段 | 值 |
| --- | --- |
| 状态 | 已完成 |
| 最近更新 | 2026-11-29 |
| 目标版本 | 0.9.0 |

返回 [P-0906 总览](README.md)。

## 4. Human-in-the-Loop 与用户可观测性设计

### 4.1 用户如何观察协作过程（三层渐进式视图）

借鉴高信息密度并行看板的收敛体验，同时保留 PA 对话工作台的清爽主视线：

| 信息层级 | 展示位置 | 用户看到什么 | 设计目的 |
| --- | --- | --- | --- |
| **L1：主对话与顶栏态势条** | 左侧/主聊天流 + 顶栏 | 仅渲染 `matter_messages`（用户输入、Coordinator 对外沟通与汇报、待决策卡片）+ 顶栏紧凑状态胶囊（如 `Board · 3 working / 1 waiting`） | 主对话干净不刷屏，一眼知道整体在跑还是卡住 |
| **L2：并行看板（Board Drawer / Split Pane）** | 右侧或顶部可展开看板视图 | 1. **成员卡片网格**：每人一张卡，顶部显示 `board_role` 徽章、`display_name` 与 `owned_scope` 文件芯片（如 `src/player.js`），右侧显示状态灯（`Working` / `Waiting 休眠` / `Blocked` / `Done`），底部显示收敛指标（`+231 lines` / `3/3 unit tests PASS`）<br>2. **底部紧凑 `SHARED BOARD` 交接条**：固定展示最新 2–3 条带帖号的交接摘要（如 `#2 physics @verifier · 提交 player.js (+231)`） | 不用点开长日志，1 秒看清「团队拆了哪些切片、谁负责哪几个文件、进展到哪、谁卡住了」 |
| **L3：板帖正文与过程事件详情** | 点击某帖号 `#N` 或成员卡片 | 按需异步请求 `GET /api/matters/:id/board/posts/:postNo` 或 `GET /api/matters/:id/events` 分页查看完整评审正文、diff 与工具命令行轨迹 | 把冷数据与大文本留在按需请求，兼顾深度排障与首屏性能 |

### 4.2 Human-in-the-Loop 四种介入方式

1. **显式阻塞拍板（`@user` / `request_clarification`）**：
   - 任何成员或 `Coordinator` 需要人类决策时，发 `kind = 'clarification'` 且 `@user` 的板帖，该成员进入 `blocked_human`；
   - 宿主同步在 `matter_messages` 生成 `kind = 'human_decision'`（复用现有 [human-decision.ts](../../../../packages/contracts/src/human-decision.ts) 与前端 `FloatingClarificationDock`），用户选好选项或输入答复后，**写回为一条 `author_type = 'user'` 的板帖并自动唤醒原请求成员**。
2. **随时插话纠偏（唤醒休眠 Coordinator）**：
   - 因为专职 `Coordinator` 不亲自埋头写代码，用户任何时候在主输入框发消息，都直接唤醒 `Coordinator` 消费增量板帖并下达新指令（如“先停掉测试，改用方案 B”），无需等待底层所有 `builder` 跑完。
3. **成员级精细控制（看板卡片直接操作）**：
   - **暂停/恢复单成员**：在卡片上把某成员置为 `stopped` 或重新唤醒；
   - **原地热切换模型**：当某成员遇到模型额度不足或需提升推理深度时，在成员处于 `waiting` 时直接切换 `model_override_json`，下一轮唤醒继续沿用原 `--session` 历史；
   - **直达某成员发帖**：支持用户在看板底部直接发送带 `@<agentId>` 的板帖，定向唤醒特定成员而无需经过全体重跑。
4. **高风险操作与脚本信任门禁**：
   - 所有成员在执行沉淀脚本或敏感工具时，依然统一经过 Pi 原生 `tool_call` Hook 与 `skill_trust_policies` + `DialogBroker` 弹窗确认（信任四步），不因进入 `board` 模式或动态组队而绕过安全门禁。

### 4.3 SSE 增量推送契约扩展

在 [sse-events.ts](../../../../packages/contracts/src/sse-events.ts) 中新增 3 个轻量事件，避免每产生一条板帖或状态变化就整量重刷 `GET /api/matters/:id`：

- `board_post_created`: `{ matterId, postNo, kind, authorId, mentions, summary, createdAt }`（仅推摘要与元信息，不推大 `body`）
- `board_member_updated`: `{ matterId, agentId, status, activePostNo, metrics, updatedAt }`
- `matter_event_appended`: `{ matterId, runId, agentId, eventType, createdAt }`（仅提示过程面板增量刷新）
