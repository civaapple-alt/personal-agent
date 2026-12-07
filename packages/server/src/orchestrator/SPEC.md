---
id: submodule-server-orchestrator
type: submodule-design
status: active
title: "orchestrator — UnifiedChatRuntime 与单轨执行编排"
parent: module-server
depends-on: [module-contracts, module-pi-rpc, module-pi-extensions]
tags: [orchestrator, unified-runtime, board]
---

## 职责

`packages/server/src/orchestrator` 是个人与团队协作的唯一运行编排核，由 `unified/` 单轨引擎与 `runtime/` 支撑模块组成：

- **`unified/`（单轨统一引擎）**：管理 `UnifiedChatRuntime`（含中断 `TaskRun` 显式带简报续接；Main 回合将 `chat.modelSelection` 写入 `TaskRun.requestedModel`，空则沿用平台/Pi 默认）、`unified-runner`、`pi-rpc-executor`（按需装配 `--session` / `--skill` / `--tools` / `--offline` / `--approve`，并按 `requestedModel` 传 provider/model/`--thinking`）、`project-event-bus`（SQLite 严格星型 pub-sub 事件流、幂等消费位点、单批聚合唤醒与 Stop/重启抑制）、`subagent-tools`（`define_subagent` / 纯异步 `invoke_subagent` / `report_artifacts`）、`subagent-scheduler`（单实例 FIFO 队列 + 跨实例并发调度）、`background-command-service`（会话级非交互后台长命令、有界输出、退出清理进程树与 `command.settled` 上报，不持有写队列锁）、`workspace-write-queue`（同仓写串行、异仓/只读并行）、`space-tools`（受 ACL 与 `ownerDir` 门控的无 Git 目录空间读写）、`existing-member-model`（已有实例模型池变更守卫）与 `run-state`（运行状态机、事务化派发/收口与中断收敛；记录类型、行映射、成果合并与会话文件查询在 `run-state-rows`）。`UnifiedChatRuntime` 只做入口路由与生命周期：执行器 SSE 广播包装、会话级 `background_command` 与 Space 成果关联在 `runtime-broadcast`，个人/仓库对话 Main 多轮与轻量子代理回合在 `personal-chat-turns`；`unified-runner` 只保留 Project Main 回合与子 Tab 直连回合，system prompt 与 Pi spawn 配置在 `unified-pi-config`，执行器与回合契约在 `unified-turn-types`（两者经 `unified-runner` 重导出，导入路径不变）。
- **`runtime/`（运行支撑）**：`runtime-info`（如实暴露传给 Pi 的 flags 与边界；`piUserPackages` 是同一次 `pi list` 的 User packages，所有者可见全部安装路径，协作者只见不带路径的 `pi-web-access`）、`board-model-pool`（平台常用模型池过滤）、`workspace-customizations`（工作区与本机 Pi 资源发现）、`workspace-agent-files`（工作区 `.pi/agents` 与 `.pa/agents` 的 Profile 文件）与 `session-insights`（零模型确定性扫描真实 Pi `.jsonl` 会话日志；逐文件解析、脱敏与会话发现在 `session-insights-parser`，`session-insights` 负责跨会话聚合、规则发现与 Markdown 输出）。
- **`human-decision.ts`**：衔接 `DialogBroker` 的人机澄清/确认生命周期。

## 边界与不变量

- **单轨唯一**：不再维护任何平行编排器或角色专用执行轨；所有会话与子代理实例均经同一套 `pi-rpc-executor` 驱动。
- **严格星型路由与事件不丢失**：`project_events` 仅由子代理状态事件单向投递给 `main`（禁止子代理互连与递归派生）；事件与状态变更同事务提交，幂等位点（`project_event_offsets`）按批次聚合唤醒 `main`，用户主动 Stop 仅标记抑制位而不丢失事件，服务重启将未完运行标记为 `interrupted` 且绝不自动唤醒；Stop 与重启都只把消费位点之后的未消费事件标记 `wakeup_suppressed`，已消费的历史保持原值（`SUPPRESS_UNCONSUMED_WAKEUPS_SQL`）。
- **同仓写串行**：参与调度的写入型运行在当前 PA 进程内经 `workspace-write-queue` 串行；后台命令不持锁，外部进程也不受该队列约束，可能与同仓任务并发写入。
- **审查结果可核查**：reviewer 通过 TaskRun 和会话交付范围、发现及结论；宿主不自动证明其独立性、目标版本或验收通过。reviewer 可使用 `bash`，不构成 OS 级只读沙箱。
- **严守 Pi 契约**：严禁 `--tools *`、严禁 `before_agent_start` 动态拼接工具列表、严禁拦截用户 `/` 斜杠命令。

- **结构化工具记录**：`visualize`、`suggest_next_steps`（仓库对话轻量子代理不装配，建议只由 Main 给出）及经筛选的网页搜索来源写入 TaskRun；不持久化搜索密钥或原始搜索内容。`ask_user_question` 在工具结束（用户答完）时即刻写入精简问答记录（问题、候选项标签、用户回答；不含预览），每张卡带 `textOffset`（写入时的 `outputText` 长度）供消息流就地插入，并经 `unified_chat_tool_card` SSE（按 chat/project ACL 过滤）实时推送。
- **展示正文与 Main 摘要分离**：TaskRun `outputText` 是给人看的整轮正文，以流式累积的全部 assistant 文本为准（相邻 assistant 消息之间插入空行），无流式文本时才回退 Pi `assistantText`。委派子代理结算时交给 Main 的 `task.settled.summary`（前 1200 字）取执行结果的 `summaryText`，即最后一段非空 assistant 文本（结论），避免开头过程叙述挤占摘要窗口。中断续接简报仍取 `outputText` 末尾。

## 关键决策与权衡

- **工作区 Agent 文件即 Profile**：加载工作区时读取根目录 `.pi/agents` 与 `.pa/agents` 下的 `*.agent.md`（形状同 `.github/agents`：frontmatter 的 `name`、`description`、`user-invocable`，正文是系统提示）。`name` 收成 slug。未写 `tools` 时用只读 `read` / `grep` / `find` / `ls`；含 `*`、`define_subagent` 或 `invoke_subagent` 的文件不采用。`.pi/agents` 先于 `.pa/agents`，同名用先读到的一份。同名已保存 Profile（含停用）优先，不把文件写入数据库。进程所在目录是 Personal Agent 仓库（`package.json` 的 name 为 `personal-agent`）时，这些 Profile 为随包（`source: file`，所有对话可派）。内置四份与这四份随包 Profile 的 `description` 和系统提示都是英文。本仓库随包四份，都是内置四角色没覆盖的窄职责，放在 `.pa/agents`：`flash-worker`（契约已冻结的小块实现，审阅意见越出契约就停）、`test-writer`（只补任务点名的测试）、`doc-writer`（只改点名的文档，不展开成设计文档）、`security-auditor`（只报告能对上代码路径的安全问题，无 `edit` / `write`）。不另附 explore、plan、implementer、reviewer、researcher 或 design-doc：前四类已有内置 `scout` / `planner` / `worker` / `reviewer`，researcher 与 scout 同为只读侦察，设计文档由 planner 出方案、doc-writer 改点名正文。其他工作区的文件只在绑定该工作区的对话里可派。派发工具以文件为准，调用参数不能放宽；`profile_id` 为空，正文写入该次 `role_prompt`。
- **插件角色按次派发**：已添加市场插件的 `agents/*.md` 不写入 `AgentProfile`，也不走 `define_subagent`。没有同名已启用或已停用 Profile 时，`invoke_subagent` 按 frontmatter 名字从已添加副本解析角色，正文作为该次系统提示。调用必须带本次的 Pi 工具白名单；文件里的工具名不是白名单，缺省或含 `*`、`define_subagent`、`invoke_subagent` 则拒绝。已有 Profile 优先，其工具不因调用参数放宽。多个插件同名时用副本目录创建时间更早的一份。仅 Main 可派。`pi install` 只登记路径的包不参与。Project 公告板成员的 `profile_id` 可为空；角色正文存在该次 `task_runs.role_prompt`，运行时作为系统提示。已保存 Profile 的派工不写这一列。主会话提示说明：技能写 spawn / 派发且名字不在已保存 Profile 里时，仍用 `invoke_subagent`，任务原文入 `task`，本次工具入 `tools`，同名并行换 `instanceName`。派工把完整任务写入该次 `promptText`，一行简介写入 `roleDescription`（已保存 Profile 用其 description，插件用 frontmatter）。更早的派工没有任务正文时，列出 runs 时从该次 Pi 会话的第一条用户消息补上，不回写数据库。用户消息以 `/skill:<name>` 开头时，若该技能属于某个已添加插件，这一轮主会话提示（含随后的汇总轮）另列该插件全部 `agents/*.md` 的名字和一行简介，不附正文；同名已保存 Profile 在这段里标为占用。下一条普通消息不再附带。
- **纯异步委派 + 子 Tab 零模式切换 `steer`**：`invoke_subagent` 入队后立即返回 `taskRunId` 而不阻塞主会话。纠偏只接在 Project 子代理自己的对话上：该回合运行中，人在其子 Tab 发送的消息经 Pi RPC `steer` 注入当前任务（不新开 TaskRun、不中止）；若发送瞬间子代理刚结束，则退化为 `user_direct_subagent` 新回合，结束后同样通过 `project_events` 通知 `main`。Project 与个人/仓库的 Main 都不登记 steer。对话这一轮还占着时——Main 自己在写、在等子代理、或在「汇总子代理结果」——再发送返回 409「当前对话正在运行中，请等待完成或先中止」。要改 Main 的方向，等这一轮结束，或点中止；中止停掉这一整轮，包括还在跑的子代理。
- **非 Project 轻量派工**：个人/仓库对话 Main 可 `invoke_subagent` 创建同 chat 的 ephemeral `TaskRun`（无 board / 无 subagent Chat）；UI 只读查看、禁止续聊；Space 解析到工作区/用户 Space 的 `agents/<instance>/`；与 Project 可续聊分身分轨。结果回流与 Project 同语义：派工的 Main 轮结束后对话回合保持运行（再发送同样被 409 拒绝），等本轮全部轻量子代理结算后以同一份单批交接提示（Space 指针优先、摘要取结尾段 ≤1200 字）唤醒一轮「汇总子代理结果」Main，未自写 Space 时采纳子代理 Space 文档；最多 8 轮，Stop / 失败不唤醒。无 `project_events`，交接直接取已结算 TaskRun。
- **Space 优先交接**：实质交付经子代理 `ownerDir` Space + `space_doc` artifacts 回流；`formatSettledBatchPrompt` 优先指针而非长摘要；Main「汇总」回合在自身未写 Space 时提升批次 `space_doc` 到汇总卡（采用），已写则只保留 Main 文档（改写）。不硬门禁结算。
- **同仓写串行优先于强制 Worktree**：默认通过内存 `WorkspaceWriteQueue`（按 `realpath` 归一化）串行化同仓写型实例，保留轻量单仓体验并兼容非 Git 目录；按需物理 Worktree 隔离延后为独立可选能力（不取代写队列兜底）。
- **`main` 与 `subagent` 分层装配**：`pa-extensions/workflow` 仅注入 `main`（防止子代理被根路由劫持反向提问）；有代码仓的 `subagent` 仅装配 5 个只读 `spec_*` 工具，由 `main` 统一负责 Spec 建改与尾部收口，避免多 worker 并发乱建 Spec。
- **已知限制**：`Session Insights` 刻意采用确定性零模型规则扫描；本地 Pi 子进程共享宿主账号权限，不构成 OS 级沙箱。

三条执行主链路的详细时序见 [运行与协作参考](../../../../docs/reference/runtime-collaboration.md)。

- **资源发现不等于运行隔离**：隔离模式传 `--no-skills`、`--no-prompt-templates`、`--no-context-files` 与 `--no-approve`；PA Skills 和受信任本地工作区 Skills 显式传入。命令列表按工作区 ACL 与信任发现资源；受信任的工作区根上下文文件通过 Pi 文件参数装配；`always` 允许用户级资源，Pi 工具不构成 OS 沙箱。
