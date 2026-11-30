# P-0906：事项存储拆分与 Board 协作

| 字段 | 值 |
| --- | --- |
| 状态 | 已完成 |
| 最近更新 | 2026-11-29 |
| 目标版本 | 0.9.0 |

本提案覆盖事项存储拆分和 Board 协作底座。存储迁移、Board M1–M5 与 P-0906 收尾均已完成。详细设计按主题拆分，见[存储拆分](storage.md)、[Board 编排](board-orchestration.md)和[可观测性与人机介入](observability.md)。

## 1. 设计目标与组织拓扑演进

### 1.1 解决当前 `0.8.x` 的两类结构性问题

1. **存储过载（`P-0906`）**：当前 [schema.ts](../../../../packages/server/src/storage/schema.ts) 中 `matter_messages` 同时承载 `user` 主对话、`internal_collab` 委托/大段回报正文、`notice` 高频工具日志，以及藏在 `metadata_json` 中的审批/澄清状态机，导致首屏读放大、缺少显式外键关系与生命周期清理边界。
2. **职能烟囱化与认知过载**：按固定工种预置业务角色（如 PM / EM / QA / Marketing）并强制主责兼任协调员（`## Matter lead coordination`），容易复刻传统软件组织中的**烟囱式架构**：
   - 业务主责既要承担深度专业产出，又要充当多方传话筒，上下文与注意力被碎片化（超出单会话的认知负荷上限）；
   - 固定角色各自守着职责领地与 `antiJobs` 边界，迫使任务迁就预设岗位，且协作者之间的返工必须经主责同步中转，拉长端到端交付路径。

### 1.2 组织拓扑演进：打破职能烟囱，转向「用户—交付总控—能力中心（CoE）」

基于康威定律与「逆康威定律」（先定义高内聚的端到端交付拓扑，再按任务组织团队），`0.9.0` 在保留轻量主责模式的同时，将复杂协作重构为三层职责：

```text
[用户（发起方/决策人）] ──(提目标/定约束/关键拍板/验收)──▶ [交付总控：Coordinator]
                                                                │
                              (从能力中心按任务切分垂直切片、装配 Skills 与信任授权)
                                                                ▼
                                       [事项公告板：按任务动态组建的扁平特性团队]
                                    Builder A ◀──(@交接/返工)──▶ Task Verifier
                                                                ▲
[能力中心 CoE：角色模板 + 专业/管理/验收 Skills + Role–Skill 关联 + 四步信任与 RSI]
```

1. **用户 = 人类发起方与决策人**（在不同场景中可以是内部管理岗、项目中的具体成员，或对外委托视角的需求方，系统不做单一身份假设）：只对目标、约束边界、关键分歧拍板和最终验收负责，无需手动替 AI 团队拆工单、盯排期或协调中间交接。
2. **Coordinator = 面向用户的交付总控**：
   - **对外沟通**：代表团队对接用户，澄清目标边界、同步阶段里程碑、在必要时发起 `@user` 拍板，并汇总最终经验证的交付成果。
   - **对内统筹与授权**：不被固化的 4 个职能部门框死，而是根据当前事项的自然结构，按**垂直切片**动态组建扁平团队、明确各成员的独占范围（`owned_scope`）与信任授权，随后退居 `waiting` 观察位，信任团队在公告板上自主推进，仅在异常或收口时介入（`Observe by default, Intervene by exception`）。
3. **能力中心（CoE）= 专业技能 + 角色关联 + 管理/验收经验**：
   - 原有 `roles/*.md` 与行业模板退位为**可复用的能力模板**，而非每个事项必须经过盖章的“固定职能部门”；
   - 能力中心同时沉淀**专业执行 Skills**、**Role–Skill 关联模板**、**Coordinator 组队与授权管理经验**以及 **Verifier 验收经验**，四者全部沿着四步信任与 RSI 闭环在真实运行证据中持续演化。

### 1.3 双模式共存与设计铁律

| 协作模式 | 适用场景 | 核心角色与通信方式 | 生命周期与成本 |
| --- | --- | --- | --- |
| **`lead`（轻量主责模式，保留）** | 咨询、单兵（`pi-default`）、轻量单轮委托 | 业务主责直接响应；`delegate_to_member` 同步工具返回 | 零调度税，向后兼容现有 `0.8.x` 全部事项 |
| **`board`（公告板模式，0.9.0 新增）** | 多切片并行交付、需要任务级定制团队与多轮返工闭环 | 专职 `Coordinator` + 动态切片 `Builder` + 定制 `Verifier` 共用公告板，通过 `@mention` 异步唤醒 | 成员跑完即退回 `waiting`（**零常驻 Token 成本**） |

坚持「顺着 Pi 纹理生长」原则：
- **利用 Pi 原语实现零成本挂起**：`pi --mode rpc --session` 跑完即退进程天然等于 `waiting`，无需维护常驻内存对话池；再次被 `@` 时按确切 `--session` 唤醒并仅喂入未读板帖，同时支持在 `waiting` 态原地切换模型并保留完整对话历史。

---

## 5. `0.8.x → 0.9.0` 兼容性与迁移策略

1. **库格式升级与无损迁移**：
   - 将 `database.ts` 中的数据库标识从 `0x50413730`（`PA70`）升级为 `0.9.0` 标识（或配合 `PRAGMA user_version` 版本号递进），打开存量 `0.8.x` 数据库时在 `BEGIN IMMEDIATE` 事务内执行幂等迁移：
     - 建新表 `matter_events`、`matter_board_posts`、`matter_board_members`；
     - 为 `matters`、`matter_messages` 补充新列；
     - 将历史 `matter_messages` 中 `channel = 'notice'` 迁移至 `matter_events`，`channel = 'internal_collab'` 迁移为 `matter_board_posts`（按事项时间顺序生成连续 `post_no`，保留原消息 ID 引用）；
     - 清理或归档 `matter_messages` 已迁出的非 `user` 行。
2. **契约与 API 渐进切换**：
   - 保留 `GET /api/matters/:id` 返回核心事项与 `user` 对话消息；
   - 新增 `GET /api/matters/:id/board`（动态成员状态 + 板帖摘要列表）、`GET /api/matters/:id/board/posts/:postNo`（单帖完整正文懒加载）、`POST /api/matters/:id/board/posts`（用户发帖/纠偏）与 `GET /api/matters/:id/events`（过程事件分页）。
3. **文档与变更记录同步**：
   - 实施时同步更新 [SQLite 库表设计参考](../../../reference/database-schema.md#6-维护流程与变更记录)、[运行与协作参考](../../../reference/runtime-collaboration.md) 与 [架构说明](../../../concepts/architecture.md)。

---

## 6. 分阶段落地里程碑

| 里程碑 | 范围与核心交付 | 验收标准 |
| --- | --- | --- |
| **M1：Board 存储底座与 Lead 冷热分离（主要收尾完成）** | 新表、`0.8.x` 迁移和懒加载接口已完成；详情不返回全量 `internal_collab` 与 `notice`，委托视图按条读取正文、事件按需分页；新过程写入直达分表，生产运行时与 demo 读者已迁移，决策流转使用结构化状态与版本字段 | 首屏不带过程日志或委托正文；旧消息行保留兼容，`listMessages` 非用户通道投影标记为弃用并只留测试用途；见[未来提案](../../README.md)中的 P-0906 |
| **M2：Board 动态组队闭环与 `@monitor`（已完成）** | 上线 `collaboration_mode = 'board'`、专职 `Coordinator`、[board-runner.ts](../../../../packages/server/src/orchestrator/execution/board-runner.ts)、[pa-extensions/board](../../../../pa-extensions/board/server/index.ts)（`spawn_board_agent`/`post_to_board`/`read_board_post`）、`last_read_post_no` 增量游标唤醒、`@monitor` 停滞检测、`waiting` 原地热切模型及 `POST /board/posts` / `PATCH /board/members/:agentId` 控制接口 | 实现「目标下达 → Coordinator 动态组队并发 `#1` → Builder ↔ Verifier 返工闭环 → Coordinator 汇总交付」全自动运转，中间静默待命且 `@monitor` 可兜底升级；[board-orchestration-m2.test.ts](../../../../test/board/board-orchestration-m2.test.ts) 5 类场景离线通过（真机 Pi 联调随 M3 一并收口） |
| **M3：看板 UI、HITL 与 CoE 沉淀闭环（已完成）** | 上线前端 3 层可观测看板（[MatterBoardPane.tsx](../../../../apps/web/src/components/chat/MatterBoardPane.tsx)、成员状态分组/`ownedScope` 芯片/暂停恢复/`waiting` 热切模型、公告板搜索筛选/懒加载正文/`@mention` 发帖、游标分页事件轨迹与 `monitor_alert` 高亮）、SSE 增量同步（[useMatterBoard.ts](../../../../apps/web/src/hooks/useMatterBoard.ts)），将 `verify_rework` / `escalate` / `monitor_alert` 接入 [team-health.ts](../../../../packages/server/src/orchestrator/rsi/team-health.ts) / [session-insights.ts](../../../../packages/server/src/orchestrator/runtime/session-insights.ts) 驱动四类 CoE 资产证据，并新增 `npm run demo:board`（[board-smoke.ts](../../../../packages/server/src/demo/board-smoke.ts)） | [board-ui-utils.test.ts](../../../../test/board-ui-utils.test.ts) 与 [board-coe-rsi-m3.test.ts](../../../../test/board-coe-rsi-m3.test.ts) 全量通过（259/259 离线测试与 `demo:board --dry-run` PASS）；真机 Pi `npm run demo:board` 与 `start:team:sandbox` 可按需实机验证 |
| **M4：多轮生命周期治理、视图去噪、关系图与共享 SSE 收口（已完成）** | 将 `useMatterBoard` 合并到 [useMatterEventSync.ts](../../../../apps/web/src/hooks/useMatterEventSync.ts) 单一 `/api/events` SSE 通道，为 `board_post_created` 补齐真实 `authorType`/`hasBody` 字段；成员区默认折叠 `已退场` 并支持 `隐藏非活跃` 过滤、成员级一键退场（禁止退场常驻 Coordinator）、活跃成员 `@mention` 候选筛选；新增纯 SVG 交互式 `@mention` 关系图页签（[BoardMentionGraph.tsx](../../../../apps/web/src/components/chat/BoardMentionGraph.tsx)，静默巡检默认隐藏、点击节点直达过滤板帖） | Coordinator 退场返回 `400`，SSE 零额外长连接，图谱/多轮筛选单测全通过 |
| **M5：统一业务主链路、模式隔离与单事项 `Lead ↔ Board` 双向交接（已完成）** | 新增 [mode-handoff.ts](../../../../packages/server/src/orchestrator/execution/mode-handoff.ts) 并在 [board-runner.ts](../../../../packages/server/src/orchestrator/execution/board-runner.ts) / [matter-dispatch.ts](../../../../packages/server/src/orchestrator/execution/matter-dispatch.ts) 打通同事项 `Lead ↔ Board` 双向无缝交接（`Lead → Board` 继承最近 `user` 对话与 Space 锚点；`Board → Lead` 继承成员名册、关键板帖与 Space 交付锚点，要求 `members.length > 0` 并过滤 Lead `internal_collab` 镜像帖 `bpost_msg_*`；不涉及 `solo` 跨轨切换）；Coordinator 收口 `user` 消息保留 `spaceDocuments` 与 `skillProposals` 元数据；`spawn_board_agent`（[pi-extensions/board](../../../../pi-extensions/board/index.ts) → [team-tool-bridge.ts](../../../../packages/server/src/rpc/team-tool-bridge.ts) → [board-runner.ts](../../../../packages/server/src/orchestrator/execution/board-runner.ts)）支持可选 `modelOverride` 并持久化到 Board 成员，支持 Verifier 异构模型校验；[MatterInitiationPanel.tsx](../../../../apps/web/src/components/chat/MatterInitiationPanel.tsx) 在 Board 模式隐藏 Lead 专属的 AI 阵型推荐与静态可委托开关并收口角色选择为「交付总控」，[ChatStage.tsx](../../../../apps/web/src/views/ChatStage.tsx) 明确 L1 切换文案为「升级为 Board 团队交付」/「切回轻量主责」 | [board-mode-handoff-m5.test.ts](../../../../test/board-mode-handoff-m5.test.ts)（3/3）与 [workbench-personal.spec.ts](../../../../e2e/workbench-personal.spec.ts) 通过；全量离线单测（269/269）、无模型浏览器 E2E（3/3）、`check`、`check:startup` 与 `check:docs` 全部通过 |
