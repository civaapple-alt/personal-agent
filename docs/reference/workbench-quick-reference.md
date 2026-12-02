# 工作台功能速查

本页按功能模块速查 Personal Agent（PA）单轨三栏工作台的当前行为。完整步骤见 [工作台使用指南](../guides/user-guide.md)，业务实体定义见 [领域模型](domain-model.md)。

## PA 与 Pi

PA 是跨项目协作工作台，负责组织/项目/工作区 ACL、SQLite 轻总线与纯异步子代理编排、无 Git 目录隔离资料空间、只读 `Specs` 图谱、后台长命令与技能信任门禁；Pi 是唯一执行引擎，负责模型连接、会话历史、`steer` 与工具循环。PA 通过本机 `pi --mode rpc` 子进程驱动每条会话。

## 三栏工作台与权限边界

- **左栏（导航与分组）**：支持折叠收窄；顶部常驻 `+ New Chat` 与 `Customizations` 一级入口；`Projects` 支持 `groupName` 折叠分组与按需展开子 Agent 列表，`Repositories` 承载轻量单仓对话。
- **中栏（对话与过程）**：顶部 Main + 具名子 Agent 多 Tab 带「只读 / 可写」工具边界摘要；Main 正文支持内联 `@agent` 跳转胶囊与 Space 文档活链接；`TaskRun` 卡片底部展示自报成果汇总卡与 `ReviewEvidence` 审验条，中断任务提供显式「带简报续接」；输入框底部展示绑定工作区/分支锚点，`/` 透传 Pi 原生命令与 Skill。
- **右栏（可拖拽多标签审阅面）**：支持拖拽调宽（本地持久化）；默认固定「**任务动态**」（顶部折叠后台长命令日志/停止面板，下方按状态分组展示 `TaskRun` 与右侧直达成果芯片）；`+` 可打开「**资料空间**」与只读「**Specs**」图谱；点击文档或成果芯片新开独立文件 Tab 审阅。
- **只读访客门禁**：项目 `viewer` 仅可查阅对话、资料空间与 Specs，前后端统一禁用输入、附件、审批、停止命令、任务续接与 `+ Invite`。

## 纯异步子代理委派、子 Tab `steer` 与后台长命令

- **委派原语**：Main 按需调用 `define_subagent` / `invoke_subagent`（纯异步立即返回）拉起具名子代理（内置 `scout` / `planner` / `worker` / `reviewer` 及自定义画像），子代理通过 `report_artifacts` 汇报成果；同仓写经 `workspace-write-queue` 串行化，异仓与只读并发执行。
- **子 Tab 零模式切换直连**：在子 Agent Tab 直接输入即可——运行中自动走 Pi RPC `steer` 纠偏并合并回流 Main（结算瞬间自动降级为独立追问不丢消息），空闲时直接追问且不回传 Main。
- **后台长命令**：带 `bash` 权限的 Agent 可通过 `background_command`（`start` / `list` / `output` / `stop`）运行测试/构建等长命令，输出内存有界截断，服务退出自动清理进程树，终结后向总线发布 `command.settled`。

## 待你决定（`DialogBroker`）

当 AI 调用 `request_clarification` 或触发脚本信任确认时，`TaskRun` 进入 `waiting_human` 并在界面显示交互卡片；提交答复（`/api/dialogs/:dialogId/respond`）后立即在原回合继续执行。

## 无 Git 目录隔离资料空间（Spaces）

每个组织、工作区、人类用户（个人空间严格仅本人可读写）及自定义空间均以普通文件目录存储在 `.data/spaces/`，项目空间按 `main` / `agents/<instanceName>` 隔离写权限、同项目全员可读，收敛为 `docs/` + `artifacts/` 极简双目录，不与业务代码仓双写。

## 模型、技能与四步信任

- **模型解析**：支持在对话、`AgentProfile`（含组织覆写）与平台默认值配置模型；平台常用模型池非空时统一过滤可选目录。`TaskRun` 如实记录请求模型与实测运行模型。
- **技能沉淀与门禁**：`propose_skill` 经确认落盘为标准 `SKILL.md` + `scripts/*` 并由 Pi `--skill` 原生发现；脚本执行由 `tool_call` hook 按 `skill_trust_policies` 执行四步信任门禁（`confirm` → `autonomous`）。
- **运行洞察**：`Session Insights` 零模型确定性扫描真实 Pi `.jsonl` 会话日志，汇总命令失败与返工证据。
- **安全提醒**：Pi 及其工具以服务进程所在系统账号权限运行，应用层工具白名单不构成操作系统级沙箱（见 [SECURITY.md](../../SECURITY.md)）。
