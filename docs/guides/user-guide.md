# 工作台使用指南

本指南面向个人用户与团队成员日常使用 Personal Agent（PA）。首次安装与启动见 [安装与首次运行](../tutorials/getting-started.md)，功能速查见 [工作台功能速查](../reference/workbench-quick-reference.md)，服务端部署与账号权限见 [团队管理指南](team-administration.md)。

## 加入组织

使用团队部署的工作台时，打开组织管理员发来的邀请链接，按页面提示注册或使用已有账号加入。若账号显示待审核，请待超级管理员审批通过后刷新状态。

## 组织、工作区与项目

1. **登记工作区（Workspaces）**：在左侧「工作区」登记服务器/本机上的 Git 仓库目录（可通过目录浏览器选择或输入绝对路径），按需管理组织可见性、受限成员名单与 Pi 项目信任状态。
2. **创建项目（Projects）**：新建一个 `Project`，关联一个或多个工作区、协作成员与默认共享资料空间（`shared_space_id`）。
3. **发起对话（Chats）**：在项目内直接进入主对话（`main` Chat），也可以发起不绑定项目的独立主对话用于快速探索。

## 在同一条对话里讨论和交办

提问、方案讨论、代码改动与资料保存都在同一个输入框完成，无需手动切换模式：

- **单会话直做（默认）**：直接发送消息，主会话通过持久 Pi RPC 会话（`--session`）连续响应；支持原样发送 `/skill:*` 等 Pi 原生斜杠命令。
- **附加资料**：通过输入框 `+`、拖拽或粘贴附加图片（PNG/JPEG/WebP/GIF，最多 6 张）与 UTF-8 文本/代码文件（最多 6 个，单文件上限 512 KB）；长纯文本粘贴自动折叠为可预览附件。
- **中断与续接**：运行中点击「停止」调用 `POST /api/chats/:chatId/abort` 中止当前 `TaskRun`，已产出正文与错误信息会保留；再次发送消息按原 Pi 会话精确续接。
- **待你决定（`DialogBroker`）**：当需求存在关键分叉或脚本执行需要审批时，AI 会发出结构化交互卡片（`TaskRun` 进入 `waiting_human`），提交答复后立即在原回合继续执行。

## 查看每轮团队委托

需要分工实现、多视角评审或独立验收时，可在项目中启用协作公告板（`UnifiedBoard`）：

- **按需派生专家分身**：主会话通过 `board_spawn` 基于 `AgentProfile`（内置 `scout`、`planner`、`worker`、`reviewer` 及组织/个人自定义画像）派生分身，并按各自精确 `--tools` 白名单运行独立 Pi 子进程。
- **并发与写保护**：异仓与只读分身并发执行；多个写入型分身指向同一本地 Git 工作区时，经 `workspace-write-queue` 串行排队防止工作树冲突。
- **公告板与跨模型独立审验**：在右侧 `UnifiedProjectRightPane` 查看 `unified_board_posts` 协作记录、每轮 `TaskRun` 的实测模型（`actual_model_json`）与 `ReviewEvidence`（独立性 `confirmed`/`unconfirmed`、新鲜度 `fresh`/`stale` 与工作区摘要）。

## 审阅 Git Spaces 资料与版本反馈

- **在项目中查看与保存**：打开右侧「资料空间（`UnifiedSpacesPane`）」查阅当前项目关联空间中的文档；主会话也可通过 `space-tools`（`read_space` / `save_space_page`）读写有权限的文档。
- **只读规格图谱（Specs）**：在项目右侧切换到「Specs（`UnifiedSpecsPane`）」实时查看已绑定代码工作区的分形 `SPEC.md` 层级树、按关键词过滤与点击阅读 Markdown 正文（纯只读，由 Agent 通过 `spec_*` 工具维护）。若已绑定代码仓尚无持久 Spec，可直接点击「初始化项目规格（`/skill:pa-setting-up-a-project`）」一键启动建图工作流。
- **独立空间页（Spaces）**：在左侧进入全部有权限的空间（组织空间、工作区空间、仅本人可读写的个人空间与自定义空间），新建或编辑 Markdown 文档、管理文档目录附件。
- **Git 历史、Diff 与版本反馈**：每次保存均生成独立 Git Commit；在文档底部展开任意 Commit 查看 Unified Diff，并填写评分与审阅意见（`space_document_feedback`）。多人并发保存时按修订号校验避免静默覆盖。

## 调整岗位模型

在「定制（Customizations）」与「设置（Settings）」中统一管理专家画像、模型、技能与洞察：

- **专家画像与模型（`AgentProfile`）**：查看内置 4 个预设（`scout`、`planner`、`worker`、`reviewer`）或新建自定义画像，配置工具白名单、挂载 Skills 与模型绑定；组织管理员可在组织层通过 `org_agent_profile_overrides` 覆写启停与模型。
- **常用模型池**：超级管理员在平台设置中维护常用模型池；非空时统一过滤可选模型列表，空池回退本机 Pi 完整目录。
- **技能与四步信任（Skills & Trust）**：查看工作区与本机 Pi 发现的 Skills；对话中经 `propose_skill` 确认落盘的脚本默认需人工确认（`confirm`），运行稳定后可在「设置 → 技能与信任」显式升级为自主执行（`autonomous`）或停用。
- **运行洞察（Session Insights）**：在「设置 → 运行洞察」零模型成本扫描可见作用域的真实 Pi `.jsonl` 会话日志，发现高频失败命令与返工热点。
