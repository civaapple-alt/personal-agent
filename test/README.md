# 按行为选择验证

本目录使用 `node:test`。受控 Worker、模型回复 fixture、本地子进程与 HTTP 都是离线验证；它们不调用真实模型，也不能证明岗位长期能力。所有命令在仓库根运行。

测试先按验证方式区分：本目录为离线测试，浏览器与真实模型场景分别见 [E2E 说明](../e2e/README.md)和 [demo 说明](../packages/server/src/demo/README.md)。离线测试再按主要模块逐步归目录；`board/` 收纳 Board 编排测试，`runtime/` 收纳会话与协作测试，`security/` 收纳多租户权限测试，`storage/` 收纳 Board 存储测试及其专用夹具。其余根目录文件在后续变更涉及相应模块时再评估整理。一个测试涉及多个模块时仍在推荐目录中关联多个分组，不复制文件。运行器递归发现全部 `.test.ts` 文件，显式选择使用完整路径，例如 `npm test -- --file test/board/board-orchestration-m2.test.ts`。

推荐器的分组与文件清单以 [verification-catalog.mjs](../scripts/verification-catalog.mjs) 为准；下表列出当前分组。一个测试可以属于多个分组。每次新增测试时更新清单，自动测试会检查遗漏。路径映射不能代替调用链分析。重叠覆盖及保留决定见[测试套件审计](../docs/validation/test-suite-audit.md)。

Board、运行时、多租户及 Board 存储的专用夹具发生改动时，推荐器提示运行相应模块的测试；测试文件移动或删除后，旧路径不可执行，推荐器会建议核对覆盖并运行完整测试。

| 模块或行为 | 离线测试文件（省略 .test.ts） |
| --- | --- |
| Board 协作、恢复与交接 | [board-coe-rsi-m3](board-coe-rsi-m3.test.ts)、[board-governance-hardening](board-governance-hardening.test.ts)、[board-mode-handoff-m5](board-mode-handoff-m5.test.ts)、[board-model-pool](board-model-pool.test.ts)、[board-orchestration-m2](board/board-orchestration-m2.test.ts)、[board-orchestration-interruptions](board/board-orchestration-interruptions.test.ts)、[board-orchestration-delivery](board/board-orchestration-delivery.test.ts)、[board-orchestration-recovery](board/board-orchestration-recovery.test.ts)、[board-rounds](board-rounds.test.ts)、[board-ui-utils](board-ui-utils.test.ts)、[pi-extension-board](pi-extension-board.test.ts)、[storage-board-m1](storage/storage-board-m1.test.ts)、[storage-board-transactions](storage/storage-board-transactions.test.ts)、[storage-board-recovery](storage/storage-board-recovery.test.ts) |
| 执行、会话、委托与 Pi RPC | [compaction-carryover](compaction-carryover.test.ts)、[continuity-collaboration](runtime/continuity-collaboration.test.ts)、[continuity-routing](runtime/continuity-routing.test.ts)、[continuity-delegation](runtime/continuity-delegation.test.ts)、[continuity-review](runtime/continuity-review.test.ts)、[continuity-observers](runtime/continuity-observers.test.ts)、[human-decisions](human-decisions.test.ts)、[matter-initiation-and-architect](matter-initiation-and-architect.test.ts)、[board-model-pool](board-model-pool.test.ts)、[model-next-config](model-next-config.test.ts)、[model-runs](model-runs.test.ts)、[model-selection](model-selection.test.ts)、[organization-context](organization-context.test.ts)、[phase2-orchestrator](phase2-orchestrator.test.ts)、[pi-decision](pi-decision.test.ts)、[pi-extension-delegation-and-roles](pi-extension-delegation-and-roles.test.ts)、[pi-rpc-worker](pi-rpc-worker.test.ts)、[prompt-usage](prompt-usage.test.ts)、[team-tool-bridge](team-tool-bridge.test.ts)、[turn-monitor](turn-monitor.test.ts)、[unified-contracts](unified-contracts.test.ts)、[unified-stage2](unified/unified-stage2.test.ts)、[unified-stage3](unified/unified-stage3.test.ts)、[unified-stage4](unified/unified-stage4.test.ts)、[stage5-step1-db-and-routes](unified/stage5-step1-db-and-routes.test.ts)、[unified-pi-rpc-protocol](unified/unified-pi-rpc-protocol.test.ts) |
| 存储、迁移、空间与工作区 | [database-baseline](database-baseline.test.ts)、[document-publication](document-publication.test.ts)、[space-folder-import](space-folder-import.test.ts)、[space-git-store](space-git-store.test.ts)、[storage-board-m1](storage/storage-board-m1.test.ts)、[storage-board-transactions](storage/storage-board-transactions.test.ts)、[storage-board-recovery](storage/storage-board-recovery.test.ts)、[workspace-folders](workspace-folders.test.ts) |
| HTTP、鉴权与多租户 | [ai-request-lifecycle](ai-request-lifecycle.test.ts)、[human-decisions](human-decisions.test.ts)、[multi-tenant-auth-admin](security/multi-tenant-auth-admin.test.ts)、[multi-tenant-sessions](security/multi-tenant-sessions.test.ts)、[multi-tenant-access](security/multi-tenant-access.test.ts)、[phase3-server](phase3-server.test.ts)、[server-collaboration](server-collaboration.test.ts)、[server-router-schemas](server-router-schemas.test.ts)、[server-rsi-and-uploads](server-rsi-and-uploads.test.ts) |
| 工作台与浏览器交互 | [board-rounds](board-rounds.test.ts)、[board-ui-utils](board-ui-utils.test.ts)、[matter-participants](matter-participants.test.ts)、[model-next-config](model-next-config.test.ts)、[model-runs](model-runs.test.ts)、[web-pane-consolidation](web-pane-consolidation.test.ts)、[web-queries](web-queries.test.ts)、[web-stores](web-stores.test.ts)、[web-utils](web-utils.test.ts) |
| 角色、Skill、扩展与 RSI | [decision-contracts](decision-contracts.test.ts)、[extension-registries](extension-registries.test.ts)、[extension-sdk](extension-sdk.test.ts)、[human-question-extension](human-question-extension.test.ts)、[member-management](member-management.test.ts)、[next-steps-extension](next-steps-extension.test.ts)、[observer-demo](observer-demo.test.ts)、[pi-extension-delegation-and-roles](pi-extension-delegation-and-roles.test.ts)、[pstack-runtime](pstack-runtime.test.ts)、[pstack-selection](pstack-selection.test.ts)、[publication-review](publication-review.test.ts)、[publication-review-evaluation](publication-review-evaluation.test.ts)、[role-capabilities](role-capabilities.test.ts)、[role-design-demo](role-design-demo.test.ts)、[role-management-tools](role-management-tools.test.ts)、[rsi-boundaries](rsi-boundaries.test.ts)、[rsi-lifecycle](rsi-lifecycle.test.ts)、[rsi-team-health-insights](rsi-team-health-insights.test.ts)、[runtime-settings](runtime-settings.test.ts)、[scoped-roles-and-skills](scoped-roles-and-skills.test.ts)、[session-insights](session-insights.test.ts)、[skill-catalog](skill-catalog.test.ts)、[skill-proposal](skill-proposal.test.ts)、[skill-trust](skill-trust.test.ts)、[visualize-extension](visualize-extension.test.ts)、[web-fetch-evidence](web-fetch-evidence.test.ts) |
| 测试、构建、启动与项目门禁 | [boot-banner](boot-banner.test.ts)、[e2e-live-config](e2e-live-config.test.ts)、[module-boundaries](module-boundaries.test.ts)、[matter-retrospective](matter-retrospective.test.ts)、[open-source](open-source.test.ts)、[pi-contract-gate](pi-contract-gate.test.ts)、[subprocess-and-log](subprocess-and-log.test.ts)、[test-runner](test-runner.test.ts)、[verification-recommend](verification-recommend.test.ts)、[web-pane-consolidation](web-pane-consolidation.test.ts) |

## 按具体行为查找

| 你改了什么 | 主要覆盖 |
| --- | --- |
| Pi RPC、JSONL、超时或退出 | [pi-rpc-worker.test.ts](pi-rpc-worker.test.ts) |
| 存储拆表（`matter_events` / `matter_board_*`）、`0.8.x` 迁移、租约进程身份、Board 澄清答复事务原子性和看板懒加载 ACL 接口 | [storage-board-m1.test.ts](storage/storage-board-m1.test.ts)、[事务](storage/storage-board-transactions.test.ts)、[恢复与 ACL](storage/storage-board-recovery.test.ts) |
| Board 动态组队、`@mention`、安全边界、`@monitor`、模型切换与人工澄清 | [board-orchestration-m2.test.ts](board/board-orchestration-m2.test.ts) |
| Board 运行入口、取消、超时、正常关闭、步数上限与 Coordinator 重试抑制 | [board-orchestration-interruptions.test.ts](board/board-orchestration-interruptions.test.ts) |
| Board 活动运行唤醒、答复与取消的先后顺序 | [board-orchestration-delivery.test.ts](board/board-orchestration-delivery.test.ts) |
| Board 会话接续及宿主关闭期间的 HTTP 请求与答复 | [board-orchestration-recovery.test.ts](board/board-orchestration-recovery.test.ts) |
| `0.9.0` 前端看板投影、状态分组、`waiting` 热切守卫、SSE 增量归并（含真实 `authorType`/`hasBody`）、多轮隐藏非活跃筛选与 `@mention` 关系图 | [board-ui-utils.test.ts](board-ui-utils.test.ts) |
| `0.9.0` CoE Board 摩擦信号收集（ACL 隔离、`verify_rework`/`escalate`/`monitor_alert`）与 `demo:board` 离线参数/dry-run 验证 | [board-coe-rsi-m3.test.ts](board-coe-rsi-m3.test.ts) |
| 常用模型池：存储往返与脏数据修复、精确配对去重、选择器投影（非空池只列池内组合、显式等级 vs 允许未指定、旧值缺等级的「未指定（当前组合不在常用池）」占位、池外旧值标记）、四个写入点的池外拒绝与 manage-pool 旁路、spawn 六种情形、执行期不可用模型不回退 | [board-model-pool.test.ts](board-model-pool.test.ts)、[model-selection.test.ts](model-selection.test.ts)；浏览器侧 [model-pool-filter.spec.ts](../e2e/model-pool-filter.spec.ts) 覆盖空池完整目录、非空池过滤、显式-only 不提供「由 Pi 决定」、旧值占位显示，[board-model-pool-admin.spec.ts](../e2e/board-model-pool-admin.spec.ts) 覆盖超管按需添加与不可用条目 |
| 下一次执行的模型配置来源（Board 覆盖 / 事项覆盖 / 组织覆盖 / 平台默认 / Pi 默认）、思考等级回退与「下次执行」去重 | [model-next-config.test.ts](model-next-config.test.ts) |
| 按回合的实际模型投影：`runtime_ready` 解析（含 `payload.metadata` 回合 id、缺省思考等级）、`boardAgentId` 归属与同源 Agent 分离、最新/「本轮实际」判定、历史裁剪，以及同回合 SSE 刷新的事件相关性与事项过滤 | [model-runs.test.ts](model-runs.test.ts) |
| `0.9.0` M5 单事项 `Lead ↔ Board` 双向交接、`spawn_board_agent` 模型覆盖透传与看板收口文档/Skill 提案收敛 | [board-mode-handoff-m5.test.ts](board-mode-handoff-m5.test.ts) |
| `0.9.x` 便携 `pi-extensions/board` 双后端路由（PA Bridge 与独立本地 Pi RPC 异步闭环、只读 Verifier、防自验证、`@user` HITL 与 `/board`） | [pi-extension-board.test.ts](pi-extension-board.test.ts) |
| `0.9.x` 便携 `pi-extensions/delegation` 与 `pi-extensions/roles`（4 岗位一致性、自动喂养、Lead 只读验收与双后端路由） | [pi-extension-delegation-and-roles.test.ts](pi-extension-delegation-and-roles.test.ts) |
| Live E2E 成本防线白名单（`allowedProviders`）、`live.config.json` 配置优先级与成对模型/Verifier 参数校验 | [e2e-live-config.test.ts](e2e-live-config.test.ts) |
| GitHub 抓取来源、临时克隆失效、事件脱敏与展示 | [web-fetch-evidence.test.ts](web-fetch-evidence.test.ts) 和 [continuity-observers.test.ts](runtime/continuity-observers.test.ts) |
| 扩展/bridge 鉴权、重试与能力清单 | [team-tool-bridge.test.ts](team-tool-bridge.test.ts) |
| 会话接续、委托、取消与成果语义 | [continuity-delegation.test.ts](runtime/continuity-delegation.test.ts)、[continuity-review.test.ts](runtime/continuity-review.test.ts) |
| 运行巡检、等待豁免与恢复 | [turn-monitor.test.ts](turn-monitor.test.ts) |
| 文档文件来源、精确正文、越界/编码/大小、变更拒绝及重复登记 | [document-publication.test.ts](document-publication.test.ts) |
| 角色 Markdown、私有记忆与基本编排 | [phase2-orchestrator.test.ts](phase2-orchestrator.test.ts) |
| 立项适配诊断、单兵/定向旁听边界与引导式角色设计（Role Architect） | [matter-initiation-and-architect.test.ts](matter-initiation-and-architect.test.ts) |
| 类型化 Pi 决策引擎、模型态立项接口、Schema/Roster 强校验与取消 | [pi-decision.test.ts](pi-decision.test.ts) |
| 模型草案保留用户要求、缺失依赖可见、真实读取证据及抛异常校验器 | [decision-contracts.test.ts](decision-contracts.test.ts) |
| 角色路径与 ID 冲突、批量提案校验、并发应用、符号链接和删除后重新打开数据库 | [member-management.test.ts](member-management.test.ts) |
| 多租户作用域角色/Skill 目录、角色包落盘、确认后生成新 Skill 草案、个人配额与严格用户隔离 | [scoped-roles-and-skills.test.ts](scoped-roles-and-skills.test.ts) |
| 五个角色方法装载、能力组合、体检来源、设计到导出一致性与缺失依赖提前失败 | [role-capabilities.test.ts](role-capabilities.test.ts) |
| Pi Skill 目录、仅手动调用的 Skill 和重名处理 | [skill-catalog.test.ts](skill-catalog.test.ts) |
| pstack 演示的隔离方法资源读取、路径与大小边界 | [pstack-runtime.test.ts](pstack-runtime.test.ts) |
| 自然任务不泄露方法名称、临时读取范围、完整正文证据、质量分层及无模型汇总 | [pstack-selection.test.ts](pstack-selection.test.ts) |
| 开源元数据、私有路径、历史凭据脱敏、素材归档排除与原型保留 | [open-source.test.ts](open-source.test.ts) |
| 角色真实演示的待审阅/失败区分、输入哈希、原文引用、离线帮助和目录保护 | [role-design-demo.test.ts](role-design-demo.test.ts) |
| Phase 4 RSI 经验提案、提炼、替代与评估 | [rsi-lifecycle.test.ts](rsi-lifecycle.test.ts) |
| RSI 工作区证据、失败分支、替代关系、版本评价与退出清理 | [rsi-boundaries.test.ts](rsi-boundaries.test.ts) |
| HTTP/SSE、用户对话、工作区、预览与路由 | [phase3-server.test.ts](phase3-server.test.ts) |
| 设置子页运行底座、Pi 探测与扩展清单接口 | [runtime-settings.test.ts](runtime-settings.test.ts) |
| 旁听广播、Phase 4 RSI 与文件/图片上传接口 | [server-rsi-and-uploads.test.ts](server-rsi-and-uploads.test.ts) |
| 组织/身份、受限协同门禁与花名册边界 | [server-collaboration.test.ts](server-collaboration.test.ts) |
| 多用户注册/审核/超管配额、组织成员与 AI 角色隔离、Git 克隆主目录边界、成员直接派发、交付成果库按组织筛选/私密/受限/只读、RSI 权限边界与团队版一键沙盒脚本（[start-team-sandbox.mjs](../scripts/start-team-sandbox.mjs)） | [multi-tenant-auth-admin.test.ts](security/multi-tenant-auth-admin.test.ts)、[会话](security/multi-tenant-sessions.test.ts)、[访问与沙盒](security/multi-tenant-access.test.ts) |
| 组织会话切换、旁听背景、复盘失效与旧范围保留 | [organization-context.test.ts](organization-context.test.ts) |
| 提请状态、并发批准、附件缺失与并发图片派发 | [ai-request-lifecycle.test.ts](ai-request-lifecycle.test.ts) |
| 复核对照的工具证据判定，排除失败、未完成及发布后的咨询 | [publication-review.test.ts](publication-review.test.ts) |
| 场景要求、重复顺序、独立审阅来源/行号/缺项校验、三层汇总与离线模式 | [publication-review-evaluation.test.ts](publication-review-evaluation.test.ts) |
| 旁听演示的后加入前情、受限桥接、反馈接续、会话、静默与失败区分 | [observer-demo.test.ts](observer-demo.test.ts) |
| 前端纯函数（委托气泡、进度、摘要与附件） | [web-utils.test.ts](web-utils.test.ts) |
| `0.10.0` 新契约与纯函数（`projects`/`chats`、`AgentProfile`、`TaskRun` 状态机与模型池解析） | [unified-contracts.test.ts](unified-contracts.test.ts) |
| `0.10.0` 阶段 2–4 隔离运行时（直做、只读并行、互 `@` 合并唤醒、熔断、取消留正文、重启恢复、桥接 ACL、轻量预算、独立审验元数据、模型池规则、同仓写串行队列与示例 Skill）与零费用真实 Pi RPC 协议/Skill 发现校验 | [unified-stage2.test.ts](unified/unified-stage2.test.ts)、[unified-stage3.test.ts](unified/unified-stage3.test.ts)、[unified-stage4.test.ts](unified/unified-stage4.test.ts)、[unified-pi-rpc-protocol.test.ts](unified/unified-pi-rpc-protocol.test.ts) |
| Pi 原生契约静态门禁（5 条规则与 `unified/` 0 豁免校验） | [pi-contract-gate.test.ts](pi-contract-gate.test.ts) |
| 测试 Worker 的能力握手/工具请求 | [worker-helpers.ts](worker-helpers.ts)，供上述测试复用 |


例如只验证连续上下文：

```bash
npm test -- --file test/runtime/continuity-delegation.test.ts
```

- 完整离线验证先运行 `npm run build:web` 生成服务测试所需静态资源，再运行 `npm test`。测试脚本使用临时 Pi 配置目录，并从子进程移除继承的 `PA_*` 变量；需要配置的测试应自行设置。直接运行 `node --test` 不经过此隔离。
- 代码交付还需相应的 `npm run check` 与 `npm run build`。
- 验证源码和构建入口使用 `npm run check:startup`，前提是后端和网页均已构建。

数据与会话使用内存或临时目录；服务绑定临时端口，并在结束/失败时清理。新增取消、失败或恢复用例时验证实际状态与成果记录，不能只检查“方法被调用”。不要缩短调度余量来制造不稳定的空闲超时测试。

真实浏览器端到端验证见 [e2e](../e2e/README.md)（`npm run e2e`）；真实模型只在需要验证集成时显式选用 [demo](../packages/server/src/demo/README.md) 或 `npm run e2e:live`；纯文档改动使用 [check:docs](../scripts/README.md)，不重跑整套应用测试。
