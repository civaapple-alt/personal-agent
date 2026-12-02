# 部署与管理团队工作台

本指南面向将 Personal Agent 部署给团队共享使用的管理员。本机个人试用见 [安装与首次运行](../tutorials/getting-started.md)，执行权限与网络边界见 [SECURITY.md](../../SECURITY.md)。

## 启动共享服务

监听非回环地址向团队开放时，**必须开启账号认证（`PA_REQUIRE_AUTH=1`）**，并在前置反向代理（Nginx / Caddy 等）启用 HTTPS：

```bash
HOST=0.0.0.0 PORT=4310 PA_REQUIRE_AUTH=1 PA_DATA_DIR=/srv/pa-data node apps/cli/dist/main.js
```

- 在 `PA_REQUIRE_AUTH=1` 模式下，`PA_LOCAL_PI_RESOURCES=auto` 会自动隔离宿主机个人 `~/.pi` 资源，防止个人配置泄漏给多租户用户（需要统一共享时再按需调整，见 [配置参考](../reference/configuration.md)）。
- 首次访问时通过引导页创建首位 **超级管理员（`super_admin`）** 账号。

## 团队账号、超级管理员与组织协作

### 账号审核与角色体系

- **平台级**：`super_admin` 负责审核新注册账号、管理平台全局设置（含常用模型池、网页检索与运行时环境变量）以及查看审计日志（`/api/admin/audit`）。
- **组织级 RBAC**：
  - `org_owner` / `org_admin`：管理组织成员、生成与撤销邀请链接、登记与授权工作区、配置组织级 `AgentProfile` 覆写（启停与模型绑定）。
  - `org_member`：在已授权的组织、工作区与项目中发起 `Chat`、触发 `UnifiedBoard` 协作并读写有权限的 Git 资料空间。
  - `org_viewer`：只读查阅已授权项目、对话、资料空间与运行记录。

### 组织、工作区与项目授权

- 在「组织」创建业务组织并生成邀请链接邀请同事加入。
- 在「工作区」登记服务器本地或托管克隆的 Git 仓库；可设为组织内可见，或设为「受限」按成员名单逐一授权。
- 在 `Project` 中绑定所需工作区与项目成员（`owner` / `member` / `viewer`）；空间文档与 AI 空间工具读写均受项目与空间双重 ACL 校验。
- 每位用户的个人空间（`user` Space）在物理 Git 仓库与接口层面严格仅本人可读写（含 `super_admin` 亦不可越权读取）。

## 保存与备份运行资料

升级版本或迁移服务器前，请先停止服务进程再备份运行目录（默认 `.data/`）：

- **必选核心业务资产**：
  - `personal-agent.db`（SQLite 26 张表：账号/组织/工作区/Project/Chat/AgentProfile/Board/Run/ReviewEvidence/空间索引/信任策略）
  - `spaces/`（全部独立 Git 资料空间仓库与 Commit 历史）
  - `skills/`（经 `propose_skill` 确认落盘的自定义 Skills 与脚本）
  - `uploads/`（对话附件）
- **可按需备份或重建的运行态**：
  - `pi-sessions/`（Pi 会话续接历史，若需保留断点续聊建议一并备份）
  - `team-workspaces/`（托管克隆仓，可重新 clone 恢复）
