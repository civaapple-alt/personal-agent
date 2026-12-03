# 部署与管理团队工作台

本指南面向将 Personal Agent 部署给团队共享使用的管理员。本机个人试用见 [安装与首次运行](../tutorials/getting-started.md)，执行权限与网络边界见 [SECURITY.md](../../SECURITY.md)。

## 启动共享服务

监听非回环地址向团队开放时，**必须开启账号认证（`PA_REQUIRE_AUTH=1`）**，并在前置反向代理（Nginx / Caddy 等）启用 HTTPS：

```bash
HOST=0.0.0.0 PORT=4310 PA_REQUIRE_AUTH=1 PA_DATA_DIR=/srv/pa-data node apps/cli/dist/main.js
```

- `PA_LOCAL_PI_RESOURCES=auto` 在团队模式关闭 Pi 自动 Skill、提示模板和上下文文件发现；PA 内置和受信任本地工作区 Skill 显式装配。`always` 会允许继承服务账号的用户级 Skill。共享部署仍应使用专用服务账号并核查其 Pi 资源（见 [配置参考](../reference/configuration.md) 与 [安全说明](../../SECURITY.md)）。
- 首次访问时通过引导页创建首位 **超级管理员（`super_admin`）** 账号。

## 团队账号、超级管理员与组织协作

### 账号审核与角色体系

- **平台级**：`super_admin` 负责审核新注册账号、管理平台全局设置（含常用模型池、网页检索与运行时环境变量）以及查看审计日志（`/api/admin/audit`）。
- **组织级 RBAC**：
  - `org_owner` / `org_admin`：管理组织成员、生成与撤销邀请链接、登记与授权工作区、配置组织级 `AgentProfile` 覆写（启停与模型绑定）。
  - `org_member`：在已授权的组织、工作区与项目中发起 `Chat`、触发 `UnifiedBoard` 协作并读写有权限的资料空间。
  - `org_viewer`：只读查阅已授权项目、对话、资料空间与运行记录。

### 组织、工作区与项目授权

- 在「组织」创建业务组织并生成邀请链接邀请同事加入。
- 在「工作区」登记服务器本地或托管克隆的 Git 仓库；可设为组织内可见，或设为「受限」按成员名单逐一授权。
- 在 `Project` 中绑定所需工作区与项目成员（`owner` / `member` / `viewer`）；空间文档与 AI 空间工具读写均受项目与空间双重 ACL 校验。
- 每位用户的个人空间（`user` Space）在服务端接口层面严格仅本人可读写（含 `super_admin` 亦不可越权读取）。

## 保存与备份运行资料

升级版本或迁移服务器前，请先停止服务进程再备份运行目录（默认 `.data/`）：

- **必选核心业务资产**：
  - `personal-agent.db`（SQLite 27 张表：账号/组织/工作区/Project/Chat/AgentProfile/Board/Run/空间索引与历史数据）
  - `spaces/`（目录式资料正文与工件；旧版 Git 目录和历史也应一并保留）
  - `skills/`（历史 PA 管理的自定义 Skills 与脚本）
  - `uploads/`（对话附件）
- **可按需备份或重建的运行态**：
  - `pi-sessions/`（Pi 会话续接历史，若需保留断点续聊建议一并备份）
  - `team-workspaces/`（托管克隆仓；如有未提交变更或未推送提交，必须备份，不可仅依赖重新 clone）

### 从 0.10.1 / 0.10.2 升级资料空间

0.10.3 沿用数据库版本，但不自动迁移旧 Git Space 或旧 Board 帖子。旧空间文档条目可能仍在，而新版本显示空正文或无法编辑；不能据此断定原文件已删除，也不能假定新版本可自动恢复。

1. 停止旧服务，完整备份实际 `PA_DATA_DIR`，以及单独配置的 `PA_DB_PATH`、`PA_SESSION_DIR` 等外置路径；保留 SQLite 数据库、可能存在的 WAL/SHM、旧 `spaces/` 及其隐藏 `.git` 目录。
2. 如需访问旧资料或版本历史，在备份副本上使用对应旧版本；不要让新旧服务同时写入同一运行目录。
3. 先核对所需内容和权限，再决定是否以新版本支持的方式另行整理；本版本没有自动迁移或恢复功能。
