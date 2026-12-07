---
id: goal-and-requirements
type: goal-and-requirements
status: active
title: Personal Agent — 产品目标、核心原则与能力边界
covers: [product-goal, product-audience, product-principles, product-capabilities, product-non-goals, engine-decision]
tags: [product, scope]
---

## 目标

Personal Agent（PA）是一套可自部署的**跨项目 AI 协作工作台**。它以本机 **Pi RPC 子进程** 为唯一执行引擎，把个人单会话直做、按需拉起的跨模型专家协作、目录隔离资料空间沉淀与原生 Pi 技能治理整合到同一网页工作台，让个人和小团队在可控边界内持续复用知识与方法。

本文档描述产品的当前定位、原则与边界，随真实能力演进同步更新，**不记录版本号、发布流水或未实现路线图**（提案与推进状态见 [提案目录](docs/proposed/README.md)）。

## 要解决的问题

- **多场景协作难以兼顾轻重**：探索与编码需要干净、零流程摩擦的单会话直连；复杂需求、跨领域评审或独立验收又需要多专家视角与不同模型交叉校验。
- **成果与过程混在一起**：纯聊天流容易淹没关键方案、版本差异和评审结论，跨项目积累的经验与脚本难以沉淀复用。
- **团队共享缺少可控边界**：本机终端 Agent 面向个人，缺少组织 RBAC、工作区授权、人工确认门禁与可审阅的交付空间。

## 面向人群

- **个人开发者与独立创作者**：希望在浏览器中直接使用本机 Pi 能力，保留原生生态与单会话直连手感，同时把方案、文档和可复用脚本沉淀为结构化工作区与资料空间资产。
- **可信小团队**：需要一台自部署的共享工作台，按组织与工作区授权，让人与 AI 专家在统一项目中协作、交叉审验并留存可回溯的交付版本。

## Why Personal Agent

- **单会话起手，按需异步派工与全员直连**：日常对话直接走一条持久 Pi 会话；遇到复杂任务时，主会话按需通过 `define_subagent` / 纯异步 `invoke_subagent` 派生多个 `AgentProfile` 分身并行协作，经 SQLite 轻总线单批汇总回流 Main，并可按需委派 reviewer 交叉审查；用户可在 Project 子 Tab 直接纠偏（`steer`）或空闲追问。
- **目录隔离 Spaces + Skills 让经验跨项目复利**：正式方案与工件保存在按 Agent 目录隔离的无 Git 资料空间（`docs/` + `artifacts/`，自己写、同项目全员读）；可复用的方法与脚本经用户确认后可整理为标准 Pi `SKILL.md` + `scripts/*`；零模型成本的 `Session Insights` 直接扫描真实 Pi 会话日志暴露摩擦。
- **薄宿主、真 Pi 引擎 + 团队可控边界**：宿主不另造 Agent 运行时，也不在背后拼装私有提示词或平行记忆表，而是通过本机 Pi RPC 子进程驱动并直接继承原生 Pi 生态；同时提供组织 RBAC、工作区授权与 `DialogBroker` 审批门禁。

## 核心原则

所有功能设计与实现均服从以下原则（结构性约束见 [architecture.md](architecture.md)）：

- **`pi` 是唯一执行引擎**：所有模型调用、工具循环、上下文压缩、Skills/扩展装载与会话历史均由 `pi` 负责；PA 只通过本机 Pi RPC 子进程桥接，不维护第二套运行时。
- **喂养而不自造（Influence by feeding, never by assembling）**：通过标准 Skills、便携 Pi 扩展、Space 上下文与精确 CLI flags 影响运行行为，不重造平行经验数据库、不动态拼接破坏 Prompt Cache 的工具清单、不拦截或改写用户输入开头的原生 `/` 命令。
- **能力约束由结构落实**：工具白名单（`--tools`）、人工确认（`DialogBroker`）与组织/工作区 ACL 由服务端与运行层强制执行，不靠提示词声明替代。
- **显式信任与透明证据**：宿主与 Pi 会话按 `PA_LOCAL_PI_RESOURCES` 配置用户 Skill 发现；工作区命令发现受 ACL 与信任约束；模型配置、实际执行工具与独立验收结论必须有运行期事实支撑，不把声明当作已验证结果。
- **Spec-first 活文档纪律**：与代码并置的分形 `SPEC.md` 记录模块职责、公开面、边界与不变量；改变边界或行为时同步更新所属规范。

## 当前能力

产品级能力摘要（具体领域对象与契约见 [领域模型](docs/reference/domain-model.md) 与对应模块 `SPEC.md`）：

- **个人本机与团队共享双部署模式**：本机回环默认免登录启动（数据落 `.data/`），默认允许发现用户级 Pi Skills（统一会话不自动装配扩展）；开启 `PA_REQUIRE_AUTH=1` 后支持账号注册审核、登录/访问令牌、多组织 RBAC（`org_owner` / `org_admin` / `org_member` / `org_viewer` / `super_admin`）、邀请链接与审计日志。
- **项目与多工作区（Projects & Workspaces）**：在组织下登记本地或托管 Git 仓库（`WorkspaceFolder`），一个 `Project` 可关联多个工作区与协作成员，承载多条连续 `Chat` 会话；另有独立「临时问答」工作区（默认 `~/.pa/workspaces/default`）供落地 New Chat 短问答，不强制代入业务仓库上下文。
- **单会话直做与按需异步子代理协作（`UnifiedChatRuntime`）**：每条 `Chat` 绑定持久 Pi RPC 会话（`--session` + `session_compact`）；主会话可按需基于 `AgentProfile` 通过 `define_subagent` / `invoke_subagent` 异步派工，经 `ProjectEventBus`（严格星型路由）、单实例 FIFO `SubagentScheduler` 与 `workspace-write-queue` 实现异仓/只读并行、同仓写串行，支持运行中的 Project 子 Tab `steer` 纠偏与空闲直聊；Main 这一轮未结束时不接受纠偏，只能等待或中止；实质交付优先经 Space 回流并由 Main 短收口采用或改写，并保留 reviewer 的运行记录和报告。
- **分形 Spec 图谱与纯 Skill 工作流**：通过便携 `pi-extensions/spec-graph` 为绑定代码工作区的项目提供 8 个 `spec_*` 工具（按读写权限分层装配）与 `.pa/context/` 临时任务规格管理；通过 `pa-extensions/workflow` 的 3 行命名段路由与三角色 Skill 家族驱动冷启动建图、需求澄清与 Spec 回写；右侧纯只读 `Specs` 面板实时可视化图谱并提供一键 `/skill:pa-setting-up-a-project` 冷启动入口。
- **无 Git 目录隔离资料空间（Spaces）**：以普通文件目录存储 `docs/` 与 `artifacts/`（支持多文件目录条目与沙盒 HTML 预览），项目空间按 `spaces/<projectId>/<owner>/{docs,artifacts}/` 隔离写权限（自己写、同项目全员读），彻底消除 Git 写锁与冲突。
- **人机确认与富交互卡片**：内置双半边宿主扩展（`ask-user-question`、`next-steps`、`visualize`、`space`、`self-inspect`、`web-access`、`workflow`），支持 `DialogBroker` 结构化提问/确认、内联图表与可交互预览。
- **原生定制与运行洞察（Customizations & Insights）**：Customizations 按分类列出本机已安装项（`pi list` 的 User packages、技能名称与一行说明、子 Agent Profile、全量 `/` 斜杠命令），按来源分组，浏览市场列出已登记的本地市场；插件需要逐个添加后才复制进 Pi 用户技能，个人模式启动时由 Pi 扫描该目录发现；其中 `agents/*.md` 可按名字按次派发，不成为 AgentProfile，工具和任务范围由当次派发决定；用户以 `/skill:` 选中该插件里的技能时，这一轮只列出这些角色的名字和简介；取消只删除这份副本，并可查看其中的技能、子智能体、MCP 和规则（真正的 Pi 包仍用 `pi install` 登记原路径）；工作区根目录的 `.pi/agents` 与 `.pa/agents` 在加载时成为 Profile，正在运行的本仓库归入随包，其他工作区只在绑定该工作区的对话里可派；Settings 仍持有技能文件、扩展配置与运行配置等深度面。可根据运行证据提出 Skill 创建或更新建议；通过确定性 `Session Insights` 扫描真实 `.jsonl` 会话定位失败命令与返工热点。

## 明确非目标（Non-goals）

以下方向明确不在当前产品边界内：

- **第二套 Agent 运行时或宿主侧提示词拼装循环**：一切执行归 `pi`，PA 保持薄宿主。
- **内置代码编辑器或 PTY 终端**：PA 专注协作、审阅、交付空间与多专家编排，不取代用户偏好的 IDE 或终端。
- **操作系统级强沙箱**：`pi` 及其调用的工具以服务进程所在系统账号权限运行；应用层工具白名单与组织 ACL 不构成 OS 级隔离（详见 [SECURITY.md](SECURITY.md)）。
- **无人工界面的后台常驻自治循环**：PA 以人在回路（Human-in-the-Loop）的协作与显式审批为前提，不在脱离人工监督的后台无限自驱执行高风险变更。
