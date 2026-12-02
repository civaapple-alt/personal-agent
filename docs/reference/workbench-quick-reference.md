# 工作台功能速查

本页按功能模块速查 Personal Agent（PA）`0.10.x` 单轨工作台的当前行为。完整步骤见 [工作台使用指南](../guides/user-guide.md)，业务实体定义见 [领域模型](domain-model.md)。

## PA 与 Pi

PA 是跨项目协作工作台，负责组织/工作区 ACL、Project/Chat/Board 编排、Git 资料空间与技能信任门禁；Pi 是唯一执行引擎，负责模型连接、会话历史与工具循环。PA 通过本机 `pi --mode rpc` 子进程驱动每条会话。

## 项目、工作区与对话

- **Workspaces**：登记本地或托管 Git 仓库，管理受限成员名单与工作区 Pi 信任。
- **Projects & Chats**：一个 `Project` 可关联多个工作区与默认共享 `Space`；日常对话在主 `Chat` 直接进行，支持附件上传、原生 `/skill:*` 命令透传与运行中随时中止（`abort`）。

## 按需 UnifiedBoard 协作与独立审验

- 需要多专家分工或独立把关时，主会话按需通过 `board_spawn` 基于 `AgentProfile`（内置 `scout` / `planner` / `worker` / `reviewer` 及自定义画像）派生分身，在 `unified_board_posts` 交换信息。
- 同仓写入经 `workspace-write-queue` 串行化，异仓与只读任务并发执行。
- 独立审验写入 `review_evidence`，如实记录 `independence_status`（`confirmed`/`unconfirmed`）、`freshness_status`（`fresh`/`stale`）与起止工作区摘要。

## 待你决定（`DialogBroker`）

当 AI 调用 `request_clarification` 或触发脚本信任确认时，`TaskRun` 进入 `waiting_human` 并在界面显示交互卡片；提交答复（`/api/dialogs/:dialogId/respond`）后立即在原回合继续执行。

## Git 资料空间（Spaces）与版本反馈

每个组织、工作区、人类用户（个人空间严格仅本人可读写）及自定义空间均对应独立 Git 仓库。每次保存生成标准 Commit 与 Unified Diff，支持按 Commit 提交评分与审阅意见（`space_document_feedback`），不与业务代码仓双写。

## 模型、技能与四步信任

- **模型解析**：支持在对话、`AgentProfile`（含组织覆写）与平台默认值配置模型；平台常用模型池非空时统一过滤可选目录。`TaskRun` 如实记录请求模型与实测运行模型。
- **技能沉淀与门禁**：`propose_skill` 经确认落盘为标准 `SKILL.md` + `scripts/*` 并由 Pi `--skill` 原生发现；脚本执行由 `tool_call` hook 按 `skill_trust_policies` 执行四步信任门禁（`confirm` → `autonomous`）。
- **运行洞察**：`Session Insights` 零模型确定性扫描真实 Pi `.jsonl` 会话日志，汇总命令失败与返工证据。
- **安全提醒**：Pi 及其工具以服务进程所在系统账号权限运行，应用层工具白名单不构成操作系统级沙箱（见 [SECURITY.md](../../SECURITY.md)）。
