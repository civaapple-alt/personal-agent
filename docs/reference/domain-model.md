# 核心业务对象（Domain Model）

本文档是 Personal Agent（PA）`0.10.x` / `0.11.x` 单轨架构下核心业务对象的单一权威字典。物理表定义见 [SQLite 库表设计参考](database-schema.md)，三条运行主链路见 [运行与协作参考](runtime-collaboration.md)，空间存储细节见 [资料空间模型参考](space-model.md)。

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
  Project ||--o{ ProjectEvent : "publishes"
  Project ||--o{ UnifiedBoardMember : "spawns"
  AgentProfile ||--o{ UnifiedBoardMember : "instantiates"
  Chat ||--o{ TaskRun : "executes"
  TaskRun ||--o| ReviewEvidence : "verifies"
  Space ||--o{ SpaceDocument : "stores_in_dirs"
```

## 核心业务实体与信任策略

| 实体 | 对应存储 | 职责与核心字段 | 权限与生命周期 |
| --- | --- | --- | --- |
| **Organization（组织）** | `organizations`、`organization_members`、`organization_invites` | 多团队协作的顶层隔离边界，承载成员角色（`org_owner` / `org_admin` / `org_member` / `org_viewer`）与邀请链接 | 本机个人模式默认存在默认组织；团队模式下由超管或组织管理员管理成员与默认模型池 |
| **WorkspaceFolder（工作区）** | `workspace_links`、`workspace_folders`、`workspace_members` | 登记在宿主机上的本地或托管 Git 仓库目录，记录可见性（组织共享或受限名单）、挂载子目录与 Pi 项目信任状态 | `workspace` 级 ACL 控制谁可读写；未信任的仓库不会自动启用项目级 `.pi/` 扩展 |
| **Project（项目）** | `projects`（含可选 `group_name`）、`project_workspaces`、`project_members` | 跨工作区协作容器，可关联多个 `WorkspaceFolder`、默认共享 `Space`（`shared_space_id`）及项目成员（`owner` / `member` / `viewer`） | 状态为 `open` / `archived`；`viewer` 严格只读，无法发消息、审批、停止命令或续接任务 |
| **Chat（对话）** | `chats` | 绑定到一条持久 Pi RPC `--session` 的连续会话；分独立主对话（`project_id IS NULL`）、项目主对话（每项目唯一 `main`）与具名子代理对话（`subagent` + `instance_name`） | 保留各自独立的 Pi 会话上下文与压缩续接，不跨会话静默搬运历史 |
| **AgentProfile（专家画像）** | `agent_profiles`、`org_agent_profile_overrides` | 可复用的专家能力声明：名称、作用域（`builtin` / `global` / `org` / `personal`）、工具白名单 `tools_json`、可选模型绑定 `model_pin_json`、挂载 `skills_json` 与提示指令。内置 4 个预设：`scout`、`planner`、`worker`、`reviewer` | 组织管理员可通过 `org_agent_profile_overrides` 覆写启停状态与模型绑定；Main 可经 `define_subagent` 按需声明自定义画像 |
| **ProjectEvent & Offset（SQLite 轻总线）** | `project_events`、`project_event_offsets` | 项目级 Append-Only 事件流（`task.dispatched` / `task.steered` / `task.settled` / `command.settled`）与每消费者幂等游标，严格星型拓扑（仅作底层调度管道，不暴露为前端帖子流） | 与 `TaskRun` 状态更新同事务提交；支持单批聚合唤醒 Main、Stop 抑制与重启不自动唤醒 |
| **TaskRun（执行轮次）** | `task_runs` | 每次实际触发 Pi 执行的可观测记录，追踪 7 态状态机（`queued` / `running` / `waiting_human` / `completed` / `failed` / `cancelled` / `interrupted`）、`title`、`trigger_source`（`user_main` / `main_delegation` / `user_direct_subagent`）、自报成果 `artifacts_json`、请求与实测模型及输出正文 | 驱动右栏「任务动态」与中栏成果汇总卡；重启恢复为 `interrupted` 并支持人工显式「带简报续接」 |
| **BackgroundCommand（后台长命令）** | 内存 `BackgroundCommandService`（不落重库） | 会话级非交互后台命令（`start` / `list` / `output` / `stop`），有界截断日志、独立于单回合超时、不持有写队列锁，终结后向总线发布 `command.settled` | 仅对拥有 `bash` 权限的 Agent 开放；服务退出或会话销毁时清理整个进程树，重启自动失效 |
| **ReviewEvidence（独立审验记录）** | `review_evidence` | 绑定到验收类 `TaskRun` 的结构化审验证据，记录审验者、被审运行、独立性（`confirmed` / `unconfirmed`）、新鲜度（`fresh` / `stale`）、起止工作区摘要与非沙箱提示 | 仅在真实关联不同执行者与有效工作区摘要时标记 `confirmed` + `fresh`，不伪造验收通过 |
| **Space & SpaceDocument（无 Git 资料空间）** | `spaces`、`space_documents` + `.data/spaces/` 普通目录 | 按 `ownerDir` 隔离写权限（`main` / `agents/<instanceName>`）、同项目全员可读的 `docs/` + `artifacts/` 极简双目录文件存储 | 分组织、工作区、个人（严格仅本人可读写）与自定义空间，详见 [space-model.md](space-model.md) |
| **SkillTrustPolicy（技能信任策略）** | `skill_trust_policies` | 记录经 `propose_skill` 沉淀或已发现 Skill 脚本的信任级别与运行遥测，供 Pi `tool_call` 门禁按「四步信任」（`confirm` → `autonomous`）控制放行 | 所有脚本升权或停用均需人类显式操作 |
