# P-0906：事项存储拆分

| 字段 | 值 |
| --- | --- |
| 状态 | 已完成 |
| 最近更新 | 2026-11-29 |
| 目标版本 | 0.9.0 |

返回 [P-0906 总览](README.md)。

## 2. SQLite 存储拆表设计

### 2.1 四表协同结构总览

将原本臃肿的 `matter_messages` 按职责与冷热属性拆分为四张边界清晰的表（并在 `matters` 补充模式字段）；同时将 `matter_board_members` 从 `team_members` 强绑定中解耦，支持按任务动态组队：

```mermaid
erDiagram
    matters ||--o{ matter_messages : "user_channel"
    matters ||--o{ matter_events : "high_freq_logs"
    matters ||--o{ matter_board_posts : "board_timeline"
    matters ||--o{ matter_board_members : "dynamic_roster"

    team_members |o--o{ matter_board_members : "optional_template"
    matter_board_members ||--o{ matter_board_posts : "authors"
    matter_board_posts ||--o{ matter_board_posts : "references"
```

### 2.2 逐表结构设计

#### (1) `matters`（扩展协作模式与专职调度员）

在现有 [matters](../../../reference/database-schema.md#matters) 基础上新增 2 列：

| 新增列 | SQLite 类型与约束 | 说明 |
| --- | --- | --- |
| `collaboration_mode` | `TEXT NOT NULL DEFAULT 'lead' CHECK (collaboration_mode IN ('lead', 'board'))` | 事项协作模式：`lead`（传统主责）\| `board`（公告板异步协同） |
| `coordinator_member_id` | `TEXT REFERENCES team_members(id)` | `board` 模式下的专职调度员 ID（可选，对接用户的交付总控角色） |

#### (2) `matter_messages`（瘦身为主对话与决策载体）

- **职责收敛**：仅保留用户与调度员/主责/旁听之间的正式对话（相当于原 `channel = 'user'`），不再写入 `notice` 工具事件与 `internal_collab` 内部委托正文。
- **结构化状态机增强**：新增显式索引/状态字段替代部分 `json_extract`：
  - `kind TEXT NOT NULL DEFAULT 'chat'`（`chat` \| `ai_request` \| `human_decision` \| `observer` \| `system_summary`）
  - `decision_status TEXT`（`pending` \| `approved` \| `dismissed` \| `answered` \| `NULL`，配合部分索引加速待决查询）
  - `board_post_no INTEGER`（可选，当调度员把某项板帖升级给用户拍板或引用最终板帖交付时建立精确锚点）

#### (3) `matter_events`（拆出高频 `notice` 过程日志）

独立承接高写入频率的工具执行摘要、能力握手清单与 `@monitor` 巡检记录，彻底消除主对话读放大。

| 字段名 | 类型与约束 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 事件 ID（`mevt_<uuid>`） |
| `matter_id` | `TEXT NOT NULL REFERENCES matters(id) ON DELETE CASCADE` | 所属事项 ID |
| `run_id` | `TEXT NOT NULL` | 所属执行轮次 ID |
| `agent_id` | `TEXT` | 触发该事件的执行体 ID（`lead` 模式为 `member_id`，`board` 模式为板内 `agent_id`） |
| `board_post_no` | `INTEGER` | `board` 模式下关联触发本轮执行的板帖号（`NULL` 表示 `lead` 模式） |
| `event_type` | `TEXT NOT NULL` | `tool_start` \| `tool_end` \| `capability_ready` \| `monitor_alert` \| `turn_summary` |
| `payload_json` | `TEXT NOT NULL` | 截断安全的紧凑 JSON 摘要（含脱敏/长度上限） |
| `created_at` | `TEXT NOT NULL` | ISO-8601 创建时间 |

- **索引**：`idx_matter_events_matter (matter_id, created_at DESC)`、`idx_matter_events_post (matter_id, board_post_no, created_at ASC)`。
- **读取策略**：事项首屏加载**默认不查 `matter_events`**；用户展开「过程事件」或点击某位成员进度条时按 `(matter_id, cursor, limit)` 分页拉取。

#### (4) `matter_board_posts`（统一承接 `internal_collab` 与共享公告板）

以严格单调递增的事项内帖号 `post_no`（`#1`, `#2`, ...）串联分工、汇报、返工与验收，支持**列表摘要 + 正文懒加载**。

| 字段名 | 类型与约束 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 板帖全局 ID（`bpost_<uuid>`） |
| `matter_id` | `TEXT NOT NULL REFERENCES matters(id) ON DELETE CASCADE` | 所属事项 ID |
| `post_no` | `INTEGER NOT NULL` | 事项内连续自增帖号（`#1`, `#2`, ...），同 `(matter_id, post_no)` 唯一 |
| `author_type` | `TEXT NOT NULL CHECK (author_type IN ('agent', 'user', 'monitor'))` | 发帖主体：`agent`（板内成员）\| `user`（人类用户）\| `monitor`（巡检） |
| `author_id` | `TEXT NOT NULL` | 板内 `agent_id`、用户 ID 或 `system_monitor` |
| `kind` | `TEXT NOT NULL CHECK (kind IN ('assign', 'progress', 'handoff', 'verify_pass', 'verify_rework', 'escalate', 'clarification', 'summary'))` | 帖子语义类型（分派 / 进展 / 交接 / 验收通过 / 验收打回 / 升级调度 / 请求用户决定 / 收尾总结） |
| `mentions_json` | `TEXT NOT NULL DEFAULT '[]'` | 定向唤醒目标列表（如 `["verifier"]`、`["coordinator"]`、`["@user"]`），禁止无约束 `@all` |
| `ref_post_nos_json` | `TEXT NOT NULL DEFAULT '[]'` | 引用的历史帖号数组（如 `[1, 4]`），避免重复粘贴前文消耗 Token |
| `summary` | `TEXT NOT NULL` | 单行紧凑摘要（≤ 240 字，看板底栏与增量提示直接展示） |
| `body` | `TEXT NOT NULL DEFAULT ''` | 完整正文（大段方案/代码差异/测试输出；列表接口可不返回，点开详情懒加载） |
| `artifacts_json` | `TEXT` | 产出物结构化清单（变更文件与行数、Git commit、`spaceDocumentId` 等） |
| `verification_json` | `TEXT` | 验收绑定信息（`target`、`criteria`、`verdict`: `pass`/`rework`/`pending`、`authorAgentId`） |
| `org_id` | `TEXT` | 写入时的有效组织快照 |
| `workspace_id` | `TEXT` | 写入时的工作区快照 |
| `created_at` | `TEXT NOT NULL` | ISO-8601 发帖时间 |

- **唯一与索引**：`UNIQUE (matter_id, post_no)`、`idx_board_posts_matter (matter_id, post_no DESC)`。

#### (5) `matter_board_members`（解绑固定岗位、支持按任务动态切片组队）

**关键解耦**：以 `(matter_id, agent_id)` 为主键，将 `source_member_id`（关联 `team_members(id)`）改为**可选模板引用**。Coordinator 既可直接引入能力中心的固定成员模板，也可按本次任务切片**动态生成临时执行者与定制 `verifier`**，任务完成后随板 `retired`，不污染全局常驻名册。

| 字段名 | 类型与约束 | 说明 |
| --- | --- | --- |
| `matter_id` | `TEXT NOT NULL REFERENCES matters(id) ON DELETE CASCADE` | 事项 ID |
| `agent_id` | `TEXT NOT NULL` | 事项内唯一成员标识（如 `coordinator`、`storage-slice`、`web-slice`、`verifier`） |
| `source_member_id` | `TEXT REFERENCES team_members(id) ON DELETE SET NULL` | 可选来源角色模板（`NULL` 表示由 Coordinator 按本次任务动态定制，非固定岗位） |
| `display_name` | `TEXT NOT NULL` | 看板展示名称（如 `Storage Slice Builder`、`Task Verifier`） |
| `board_role` | `TEXT NOT NULL CHECK (board_role IN ('coordinator', 'builder', 'verifier'))` | 板内职能：`coordinator`（总控不写代码）\| `builder`（垂直切片交付）\| `verifier`（只读/只测验收） |
| `brief` | `TEXT NOT NULL DEFAULT ''` | 任务简报（范围、目标与约束；动态成员启动时注入系统上下文） |
| `skills_json` | `TEXT NOT NULL DEFAULT '[]'` | 从能力中心（CoE）为该成员按需装配的 Skill 名称列表 |
| `status` | `TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('working', 'waiting', 'blocked_human', 'stopped', 'retired'))` | 成员状态：`working` / `waiting`（零成本休眠）/ `blocked_human`（等用户决定）/ `stopped` / `retired`（退场留痕） |
| `owned_scope_json` | `TEXT NOT NULL DEFAULT '[]'` | 独占文件/目录芯片（如 `["src/terrain_math.js", "src/world.js"]`）与验收命令（`["node --test"]`） |
| `acceptance_criteria` | `TEXT NOT NULL DEFAULT ''` | 由 Coordinator 为当前任务定制的验收标准（重点注入给 `verifier`） |
| `last_read_post_no` | `INTEGER NOT NULL DEFAULT 0` | 已消费的最大板帖号，用于增量补读与抗 Pi Compaction 断层恢复 |
| `active_post_no` | `INTEGER` | 当前正在处理的触发帖号 |
| `model_override_json` | `TEXT` | 事项板内单成员临时/原地切换的模型配置（仅 `waiting` 时可热切换，保留原 Pi 会话） |
| `worktree_path` | `TEXT` | 预留字段：后续支持 `share` 独立工作副本时的路径指针（`0.9.0` 初期为 `NULL`） |
| `metrics_json` | `TEXT` | 看板实时收敛指标（`linesAdded`, `linesDeleted`, `testsPassed`, `testsTotal`, `lastAction`, `progressPct`） |
| `updated_at` | `TEXT NOT NULL` | ISO-8601 状态更新时间 |

- **主键**：`PRIMARY KEY (matter_id, agent_id)`。
