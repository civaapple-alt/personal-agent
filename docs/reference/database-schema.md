# SQLite 库表设计参考

Personal Agent 使用 Node.js 内置 `node:sqlite`（`DatabaseSync`）管理结构化元数据，数据库文件默认位于 `.data/personal-agent.db`，当前 Schema 版本为 **`user_version = 1001`**，新建库共计 **27 张表**（15 张基础设施表 + 12 张统一引擎表）。

- 业务对象语义与关系图见 [domain-model.md](domain-model.md)
- 存储模块边界见 [packages/server/src/storage/SPEC.md](../../packages/server/src/storage/SPEC.md)
- 资料空间文件布局见 [space-model.md](space-model.md)

## 存储边界原则

1. **SQLite 存结构化索引与状态**：认证会话、组织 RBAC、工作区授权、Project/Chat/Board/Run 元数据、空间文档索引、上传索引、审计日志与历史 Skill 策略数据。
2. **普通目录存资料正文与工件**：`.data/spaces/` 保存文件，不提供 Git 提交历史或版本反馈；SQLite 维护索引。
3. **Pi 原生文件存对话历史**：会话 transcript 留在 `.data/pi-sessions/`（或 Pi 原生目录），由 Pi `--session` 与 `session_compact` 管理。

## 基础设施表（`packages/server/src/storage/schema.ts`，15 张）

| 分类 | 表名 | 职责 |
| --- | --- | --- |
| **用户与认证（3）** | `users`、`user_sessions`、`user_access_tokens` | 账号资料、审核状态与平台角色（`super_admin` 等）、浏览器 Cookie 会话、个人访问令牌（PAT） |
| **组织与协作（3）** | `organizations`、`organization_members`、`organization_invites` | 组织基础信息、成员 RBAC 角色（`org_owner` / `org_admin` / `org_member` / `org_viewer`）与邀请码生命周期 |
| **工作区管理（3）** | `workspace_links`、`workspace_folders`、`workspace_members` | 登记的本地/托管 Git 仓库路径与信任状态、挂载附加目录、受限仓库的逐成员授权名单 |
| **资料空间索引（2）** | `spaces`、`space_documents` | 空间元信息、文档标题、修订号与可选业务仓关联路径 |
| **平台治理与信任（4）** | `platform_settings`、`audit_logs`、`uploads_index`、`skill_trust_policies` | 平台级配置（含常用模型池、网页检索等）、关键操作审计日志、聊天图片/文本附件索引、保留但不再使用的历史 Skill 策略数据 |

## 统一引擎表（`packages/server/src/storage/unified-schema.ts`，12 张）

| 表名 | 主键 / 关键唯一约束 | 核心字段与职责 |
| --- | --- | --- |
| `projects` | `id` | 跨工作区协作容器：`name`、`summary`、`status`（`open`/`archived`）、`org_id`、`shared_space_id`、`created_by_user_id` |
| `project_workspaces` | `(project_id, workspace_id)` | 项目与 `workspace_links` 的多对多绑定 |
| `project_members` | `(project_id, user_id)` | 项目级人类协作成员与角色（`owner` / `member` / `viewer`） |
| `agent_profiles` | `id`；按 `scope` 唯一索引名称 | 专家画像：`scope`（`builtin`/`global`/`org`/`personal`）、`tools_json`、`model_pin_json`、`skills_json`、`user_invocable`、`inherit_project_context`、`system_prompt`、`enabled`、`source`；启动时幂等写入 4 个内置预设（`scout`、`planner`、`worker`、`reviewer`）；重开时把内置预设的 `description` 与 `system_prompt` 刷新为当前英文预设，不改工具配置 |
| `org_agent_profile_overrides` | `(org_id, profile_id)` | 组织级覆写专家画像的启停开关与模型绑定（`model_pin_override_json`） |
| `chats` | `id`；项目单 `main` 唯一索引 + `(project_id, instance_name)` 唯一索引 | 对话会话：`project_id`（可空，独立主对话）、`workspace_id`、`owner_user_id`、`chat_role`（`main`/`subagent`）、`instance_name`、`profile_id`、`title`、`status` |
| `unified_board_members` | `(project_id, instance_name)` | 项目公告板上已派生的专家分身：`profile_id`、`tools_json`、`assigned_model_json`、`last_read_post_no`、`pi_session_file` |
| `unified_board_posts` | `id`；`UNIQUE(project_id, post_no)` | 公告板顺序板帖：`post_no`、`author_name`、`mentions_json`、`message` |
| `task_runs` | `id` | 每次执行的运行记录：`chat_id`、`project_id`、`parent_run_id`、`instance_name`、`profile_id`、`tools_json`、`status`（`queued`/`running`/`waiting_human`/`completed`/`failed`/`cancelled`/`interrupted`）、`requested_model_json`、`actual_model_json`、`pi_session_file`、`output_text`、`tool_cards_json`（图表、建议和筛选后的搜索来源）、`error_message` |
| `review_evidence` | `id`；`UNIQUE(task_run_id)` | 历史数据，运行时不再写入或展示；旧字段包括 `reviewer_instance_name`、`reviewer_session_file`、`author_run_id`、`author_instance_name`、`independence_status`（`confirmed`/`unconfirmed`）、`freshness_status`（`fresh`/`stale`）、`start_digest_json`、`end_digest_json`、`non_sandbox_notice` |
| `project_events` | `seq`；`UNIQUE(id)` | 项目事件总线事件及投递状态 |
| `project_event_offsets` | `(project_id, consumer)` | 各消费者的事件消费位点 |

## 维护流程与变更记录

- 改动表结构时同步更新 `schema.ts` / `unified-schema.ts`、对应仓储与本参考文档。
- 使用临时数据库验证迁移与读写行为，禁止直接改动生产或个人 `.data/personal-agent.db`。
- 历史 `0.9.x` 阶段的表结构记录已随对应发布说明与归档提案封存，当前版本（`user_version = 1001`）新建库包含上述 27 张表；同版本升级保留原有历史表，因此旧库实际表数可能更多。
