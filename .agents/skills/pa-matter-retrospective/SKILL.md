---
name: pa-matter-retrospective
description: 复盘 Personal Agent（PA）的对话、Project 或 AI 团队执行过程，包括指定对话/项目链接、Main 与子代理的委派与交接、人机确认、提案与分阶段交付、协作异常或能力误判；结合运行证据与当前架构分析原因、进度和系统性改进。
---

# PA 对话与架构复盘

以用户关注的对话或 Project 和预期为起点，解释发生了什么、为什么发生，以及哪些问题属于本次任务、哪些值得在 PA 系统层修复。把可核实的事实、推断、建议与未验证项分开；不要把单个工具或模型的表现直接等同于系统能力。

当前执行模型（单轨引擎，见 [领域模型](../../../docs/reference/domain-model.md) 与 [运行与协作参考](../../../docs/reference/runtime-collaboration.md)）：

- **仓库对话**（`#/repo-chats/<chatId>`，`project_id IS NULL`）：一条 Main 对话；Main 可 `invoke_subagent` 拉起轻量子代理，其 TaskRun 落在同一对话（`trigger_source = main_delegation`），无 Board、无续聊。
- **Project**（`#/projects/<projectId>`）：一个 Main 对话加具名子代理对话（`unified_board_members`），委派、`steer` 纠偏与结算经 `project_events`（`task.dispatched` / `task.steered` / `task.settled` / `command.settled`）聚合唤醒 Main。
- 每次实际执行是一条 **TaskRun**（`task_runs`）：`trigger_source`（`user_main` / `main_delegation` / `user_direct_subagent`）、7 态状态、`prompt_text`、输出、工具卡片、自报成果、请求与实测模型、`pi_session_file`。人机确认走 `DialogBroker`（内存，仅在线可见）；交付物走 Space（`main/`、`agents/<instance>/`）。

## 1. 确定范围并收集证据

- **先用内置脚本建立证据索引**：[scripts/inspect-chat.mjs](scripts/inspect-chat.mjs) 依赖 Node 22.19+ 内置模块，只读，不修改数据或触发 AI 回合；使用邮箱密码时会临时登录并登出。
  - **本机个人版**（如 `PORT=4310 npm run start:web`）：默认查询只读 HTTP 接口（`/api/chats/:id/runs`、`/api/projects/:id/board`、`/api/projects/:id/runs`、`/api/runtime`）。
  - **认证团队版**：`PA_TOKEN` 或 `PA_EMAIL` / `PA_PASSWORD`。`--local-db` 才会补充仅存于数据库的 Project 事件，并只在服务不可达时回退 SQLite；HTTP 返回错误（含 401/403）不回退。`--source db` 直接只读本地数据库——能读库不等于当前账号有权访问该对话，仅在获授权时使用。凭据不要写进命令参数、输出或报告。
  - 常用命令：
    - 指定对话或 Project：`node .agents/skills/pa-matter-retrospective/scripts/inspect-chat.mjs <链接或 chat_*/proj_* ID>`（Project 下的子代理对话会归到所属 Project）
    - 最近活动的对话：`… inspect-chat.mjs --recent 10`
    - 附带 Pi 会话 JSONL（每轮注入上下文、工具调用与结果、压缩次数）：追加 `--sessions`（读本机文件）；需要原文加 `--full`，机器可读加 `--json`
    - 附带确定性会话洞察（反复失败命令、未加载 Skill、返工、重复指令与未跑测试即宣称通过）：追加 `--insights`（等价于逐个对话运行 `node pa-extensions/self-inspect/skills/pa-self-inspection/scripts/session-insights.mjs --chat <chatId>`）
    - 指定来源或数据：`--source auto|api|db`、`--base-url <url>`、`--db <path>`（或 `PA_DATA_DIR` / `PA_DB_PATH`）
- 识别对话/Project ID、用户目标、关键轮次和期望结果。从当前路由实现核实接口，例如 [统一引擎路由](../../../packages/server/src/server/routes/unified.ts)；没有访问权限或证据缺失时说明缺口，不猜测。
- 脚本输出是索引，不是完整执行轨迹：提示词、输出与工具预览默认截断；工具卡片只是每次调用的摘要。报告末尾的「Evidence gaps」列出本次未覆盖的来源（Project 事件仅在数据库、待确认问题仅在线可见、未读会话文件、缺少 `pi_session_file` 的历史运行）。关键结论用 run ID、时间、完整内容及会话原文交叉核对；「没有工具卡片」不能证明没有调用。完整输出可能含私有数据，按需最小读取，不写入仓库。
- 对时间、组织、工作区、角色和触发来源进行关联。报告中的 Repo HEAD 是当前检出版本，不一定是当时运行的版本；追溯历史策略时核对运行时间、`actual_model`、相关 Git 历史，无法确定实际版本时标为未知。不能把对话当前绑定或后一次运行的配置套到历史轮次。
- 从用户输入、Main 回复、委派与结算事件、子代理运行、工具调用和结果、运行错误、Space 交付物重建关键时间线；区分用户要求、角色陈述、工具返回和宿主实际行为。
- 工具清单只能证明当时可用，不能证明调用成功；调用完成不等于内容已被完整阅读或结论正确。日志缺失、截断、失败、`interrupted` 运行及临时会话文件失效都应标明。
- `--insights` 的重复编辑、失败命令等是排查线索，先核对统计范围、轮次、意图和工具结果。长任务中同一提案或 CHANGELOG 的多次阶段性更新不自动构成返工。

## 2. 分析对话本身

- 比较用户预期、实际过程和结果，识别具体偏差与影响；沿触发条件、关键决策、工具调用与结果追溯因果。区分角色判断、信息不足、工具/供应商行为、调用失败、上下文接续（`--session` 与压缩）和交互呈现等可能原因。
- 核实角色当时知道什么、可以做什么、实际做了什么：TaskRun 的 `tools`、子代理画像的工具白名单、Skill 装配与当时的授权。检查是否有其他可行路径及在当时环境下是否可用；不要以现在的权限推断历史。
- 对无法证实的根因给出待验证的假设和最小验证方式，避免用提示词或单一工具改动替代根因定位。
- **按委派链还原**：子代理结算后宿主唤醒的「汇总子代理结果」Main 轮记为 `user_main`，脚本标为 `aggregation wake-up`，不是用户发言。以 `parent_run_id` 和 Project 事件把 Main 的 `invoke_subagent`、子代理运行、`steer` 纠偏、`user_direct_subagent` 直聊与结算唤醒串起来；仓库对话的轻量子代理与 Main 同处一个对话，按 `instance_name` 与 `trigger_source` 区分。`wakeup_suppressed = 1` 表示事件在 Stop 或宿主重启时尚未被消费、因而没有自动唤醒 Main；但 2026-12-07 之前的版本在重启时会把全部事件（含已消费的）都标记为 1，复盘更早的历史时要以结算之后是否出现 Main 的运行及其时间为准。
- **区分实际过程与事后解释**：对派工、超时、重试、中断与续接核对原始运行状态、事件、工具退出状态与已有文件；子代理沉默或未交接本身不能证明进程僵死或没有副作用。将角色当时的判断和后续复现、根因、修复分别标注。
- **提案驱动的长任务按切片归档**：串起用户反馈 → 方案与待决项 → 用户确认范围 → 开工 → 验证/验收 → 提交 → 后续修订。区分提案与独立切片的状态；用户确认方向不等于授权所有后续切片。以 Git、实现和验证记录交叉核对角色汇报，状态冲突时明确指出。

## 3. 从 PA 架构重新审视

沿仓库的 [开发导航](../../../AGENTS.md) 找到相关模块 `SPEC.md` 和实现，再按需追踪调用方、配置、数据流、UI、文档和测试。以当前源码及运行记录核实设计与现状，注意两者可能不一致。根据问题检查：

- **能力与边界**：Pi RPC 实际装配（`--tools` / `--skill` / 扩展，见 `runtime-info` 与 [Pi 兼容性](../../../pi-compatibility.md)）、AgentProfile 工具白名单、Skills、会话与压缩、用户授权；区分可用能力、角色职责与操作系统权限（工具白名单不是沙箱）。
- **协作与状态**：Main 与子代理的委派链、同仓写入串行、结算唤醒与 Stop 抑制、跨轮上下文、Space 交接、DialogBroker、权限与组织隔离。确认问题属于单次执行还是多个路径共享的机制。
- **可观察性**：用户和角色能否知道实际能力、来源、执行结果、失败及限制；检查声明、界面（任务动态、成果汇总、Agents 条）、文档和事实是否一致。证据缺失先指出观测缺口，不当作行为未发生。
- **方案归属与影响**：比较对话内处置、角色/方法指导（Skill、画像）、扩展与工具、编排/runtime、存储/权限和 UI 等改动位置。说明最小有效修复、受益的其他场景、兼容性及可能改变的边界，避免只为某个工具、角色或案例打补丁。

## 4. 给出结论并按授权推进

先回答用户最关心的问题，再列出：关键证据与原因；PA 已有能力、实际限制和证据缺口；按优先级排列的对话级及系统级建议；验证方法和尚未验证的风险。对长任务可按切片给出已确认、已实现、已提交、已验证和待决状态，说明引用的是历史报告还是本次实测。对每条建议说明目标、改动层及为何值得做；有多种方案时交代取舍。仅有复盘或询问思路的请求，给出分析和建议；用户同时要求优化或实现时，在授权范围内落实改动、更新相关文档，并按项目开发导航选择隔离环境和验证。不要把离线 fixture、启动成功或单次模型输出当成真实能力或长期效果的证明。
