# 核心业务对象（Domain Model）

本文档是 Personal Agent（PA）`0.10.x` 单轨架构下核心业务对象的单一权威字典。物理表定义见 [SQLite 库表设计参考](database-schema.md)，三条运行主链路见 [运行与协作参考](runtime-collaboration.md)，空间存储细节见 [资料空间模型参考](space-model.md)。

## 实体关系总览

```mermaid
erDiagram
  Organization ||--o{ WorkspaceFolder : "owns"
  Organization ||--o{ Project : "scopes"
  Organization ||--o{ Space : "owns"
  Organization ||--o{ AgentProfile : "defines_org_scope"
  Project ||--o{ ProjectWorkspace : "binds"
  WorkspaceFolder ||--o{ ProjectWorkspace : "linked_by"
  Project ||--o{ Chat : "contains"
  Project ||--o{ UnifiedBoardMember : "spawns"
  Project ||--o{ UnifiedBoardPost : "records"
  AgentProfile ||--o{ UnifiedBoardMember : "instantiates"
  Chat ||--o{ TaskRun : "executes"
  TaskRun ||--o| ReviewEvidence : "verifies"
  Space ||--o{ SpaceDocument : "versions_in_git"
```

## 九大一等业务实体 + 信任策略

| 实体 | 对应存储 | 职责与核心字段 | 权限与生命周期 |
| --- | --- | --- | --- |
| **Organization（组织）** | `organizations`、`organization_members`、`organization_invites` | 多团队协作的顶层隔离边界，承载成员角色（`org_owner` / `org_admin` / `org_member` / `org_viewer`）与邀请链接 | 本机个人模式默认存在默认组织；团队模式下由超管或组织管理员管理成员与默认模型池 |
| **WorkspaceFolder（工作区）** | `workspace_links`、`workspace_folders`、`workspace_members` | 登记在宿主机上的本地或托管 Git 仓库目录，记录可见性（组织共享或受限名单）、挂载子目录与 Pi 项目信任状态 | `workspace` 级 ACL 控制谁可读写；未信任的仓库不会自动启用项目级 `.pi/` 扩展 |
| **Project（项目）** | `projects`、`project_workspaces`、`project_members` | 跨工作区协作容器，可关联多个 `WorkspaceFolder`、默认共享 `Space`（`shared_space_id`）及项目成员（`owner` / `member` / `viewer`） | 状态为 `open` / `archived`；承载一条主对话（`chat_role = 'main'`）与按需派生的子代理会话及 Board |
| **Chat（对话）** | `chats` | 绑定到一条持久 Pi RPC `--session` 的连续会话；分独立主对话（`project_id IS NULL`）、项目主对话（每项目唯一 `main`）与 Board 分身子对话（`subagent` + `instance_name`） | 保留各自独立的 Pi 会话上下文与压缩续接，不跨会话静默搬运历史 |
| **AgentProfile（专家画像）** | `agent_profiles`、`org_agent_profile_overrides` | 可复用的专家能力声明：名称、作用域（`builtin` / `global` / `org` / `personal`）、工具白名单 `tools_json`、可选模型绑定 `model_pin_json`、挂载 `skills_json` 与提示指令。内置 4 个模型无关预设：`scout`、`planner`、`worker`、`reviewer` | 组织管理员可通过 `org_agent_profile_overrides` 覆写启停状态与模型绑定；支持从自定义配置增删改 |
| **UnifiedBoard（协作公告板）** | `unified_board_members`、`unified_board_posts` | 项目级多专家协同面板：`members` 记录已派生分身（`instance_name`、绑定的 `profile_id`、实际工具集、指定模型、已读游标 `last_read_post_no` 与 `pi_session_file`）；`posts` 按 `post_no` 顺序记录成员发言与 `@mentions` | 由主会话按需通过 `board_spawn` / `board_post` 激活，不强加给不需要多专家协作的普通对话 |
| **TaskRun（执行轮次）** | `task_runs` | 每次实际触发 Pi 执行的可观测记录，追踪 `status`（`queued` / `running` / `waiting_human` / `completed` / `failed` / `cancelled` / `interrupted`）、`requested_model_json` 与运行后实测的 `actual_model_json`、父运行 `parent_run_id` 与输出正文 | 运行中展示实测模型与状态，失败或中断保留已产出正文与错误信息供排查 |
| **ReviewEvidence（独立审验记录）** | `review_evidence` | 绑定到验收类 `TaskRun` 的结构化审验证据，记录审验者（`reviewer_instance_name`）、被审运行（`author_run_id`）、独立性判定（`independence_status`: `confirmed` / `unconfirmed`）、新鲜度（`freshness_status`: `fresh` / `stale`）、起止工作区摘要（`start_digest_json` / `end_digest_json`）与非沙箱提示 | 只有真实关联不同执行者与有效工作区摘要时才标记 `confirmed` + `fresh`，避免自审或过期验收被误认通过 |
| **Space & SpaceDocument（Git 资料空间）** | `spaces`、`space_documents`、`space_document_feedback` + `.data/spaces/` Git 仓库 | 正式方案、文档与交付物的版本库；每个空间对应独立 Git 仓库，文档保存自动生成 Commit 与 Unified Diff，支持版本反馈及关联业务仓文件路径 | 分组织空间、工作区空间、个人空间（严格仅本人可读写）与自定义空间，详见 [space-model.md](space-model.md) |
| **SkillTrustPolicy（技能信任策略）** | `skill_trust_policies` | 记录经 `propose_skill` 沉淀或已发现 Skill 脚本的信任级别与运行遥测，供 Pi `tool_call` 门禁按「四步信任」（执行前确认 → 自主执行）控制脚本放行 | 所有脚本升权或停用均需人类显式操作 |
