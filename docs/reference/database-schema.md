# 存储边界与核心库表关系

本文档记录 Personal Agent 的**三存储分工、核心实体关系与所有权不变量**（上限 80 行，由 `npm run check:agent-text` 强制执行）。完整建表 DDL、列定义与索引真源见 `packages/server/src/storage/schema.ts` 与 `unified-schema.ts`，不在此逐列复述。

## 1. 三存储分工（绝不双写）

1. **SQLite 元数据（`.data/personal-agent.db`，`node:sqlite`）**：承载账号/组织 RBAC、工作区授权、Project/Chat/Board/Run 状态、事件总线日志与位点、以及 Space 文档索引。
2. **目录式资料空间（`.data/spaces/`）**：以普通文件目录存储文档正文与多文件产物，按 `ownerDir` 隔离写权限（自己写、同项目全员读），彻底放弃早期 Git 资料空间以规避并发写锁与冲突。
3. **Pi 原生会话文件（`.data/pi-sessions/` 或 Pi 默认目录）**：完整对话 transcript 与压缩状态完全归 Pi `--session` 管理，宿主不维护平行聊天历史表。

## 2. 核心实体关系

```text
organizations
  ├── organization_members / organization_invites   (组织级 RBAC)
  ├── workspace_links ──▶ workspace_folders / workspace_members (仓库信任与成员授权)
  └── projects ──▶ spaces ──▶ space_documents       (项目共享空间索引)
        ├── project_workspaces                      (多对多绑定工作区)
        ├── project_members                         (项目级 owner / member / viewer)
        ├── chats (main | subagent)                 (个人对话 project_id 为空；项目单 main 唯一)
        │     └── task_runs                         (每次执行记录、工具卡、流式正文、按次 role_prompt)
        ├── unified_board_members / unified_board_posts
        └── project_events ──▶ project_event_offsets (星型总线：仅 subagent -> main，幂等位点)

agent_profiles ──▶ org_agent_profile_overrides      (内置/全局/组织/个人画像与模型覆写)
```

## 3. 关键设计取舍与不变量

- **事件与状态同事务提交**：`task_runs` 状态更新与 `project_events` 写入在同一事务完成；Stop 与重启仅对消费位点之后的未消费事件标 `wakeup_suppressed`，保留已消费历史原值。
- **插件角色与工作区文件不落库**：工作区 `.pi/agents` / `.pa/agents` 与已添加市场插件的 `agents/*.md` 不写入 `agent_profiles`；按次派发时 `task_runs.profile_id` 可为空，系统提示写入该次 `role_prompt`。
- **历史保留表只读不写**：`skill_trust_policies` 与 `review_evidence` 为兼容旧库保留的表结构，当前运行时不再写入或作为业务依据；新建库与旧库升级均以 `user_version` 幂等迁移。
- **测试隔离红线**：所有迁移与存储测试一律使用 `:memory:` 或临时目录，禁止触碰 `.data/personal-agent.db`。
