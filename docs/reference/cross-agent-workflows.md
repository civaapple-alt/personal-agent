# 跨 Agent 工作流与能力矩阵

PA 仓库使用 [工作流路由](../../pa-extensions/workflow/skills/pa-choosing-a-workflow/SKILL.md)。先判断是否有代码工作区，再判断是否有 Pi `spec_*` 工具。行为变更进入头脑风暴；纯问答、只读检查和不改变行为的编辑直接处理。

本仓库的编号提案（[提案目录](../proposed/README.md)）是仓库内的持久计划层，由仓库本地的 [proposal-design](../../.agents/skills/proposal-design/SKILL.md) 与 [proposal-scoped-execution](../../.agents/skills/proposal-scoped-execution/SKILL.md) 维护，不随 `pa-extensions/workflow` 分发，分发的路由与头脑风暴也不引用它们；入口写在 [开发导航](../../AGENTS.md#跨-agent-工作流)。头脑风暴只保留通用规则：分阶段的大事项交给工作区自身的计划约定，实现已批准计划的一部分时视其决策为已批准设计。阶段内每次代码改动仍建 task-spec，完成后回写 `SPEC.md`，提案只记录阶段状态和验证证据。遵循用户的明确指令、当前 Agent 权限以及宿主已有边界。

## 发现与运行

Codex 在本项目的 `.agents/skills/` 目录可发现工作流目录链接，链接指向 `pa-extensions/workflow/skills/` 的唯一正文；`spec-graph` 和 `grill-me` 分别指向 `pi-extensions/` 的正文。新会话从仓库根启动。若文件系统或 Git 配置未还原符号链接，按 [开发导航](../../AGENTS.md) 直接读取正文；不要把失效链接当作已发现。

PA 宿主继续按原有方式装配 Skills。原生 Pi 1.7.0 在项目资源获信任时也可从 `.agents/skills/` 发现这些链接；其他项目或发现不可用时，可在目标工作区启动时显式传入 PA 源码路径，不修改用户配置：

```sh
pi --skill /path/to/personal-agent/pa-extensions/workflow/skills --skill /path/to/personal-agent/pi-extensions/spec-graph/skills --skill /path/to/personal-agent/pi-extensions/skills/grill-me
```

也可在允许的项目级 Pi 配置中自行登记这些路径；移除时删除对应项目配置项。显式参数仅影响当前进程。加载项目资源仍受 Pi 信任设置约束；自动发现或 `get_commands` 可见不保证模型会选择或执行 Skill。

在 Codex 或未加载 `spec-graph` 扩展的 Pi 中，用 [Spec Graph 退路](../../pi-extensions/spec-graph/skills/spec-graph/SKILL.md#non-pi-fallback)。CLI 路径指向 PA 源码，用 `--root` 指定目标工作区。普通文件工具创建 task-spec 前运行 `prepare-context.mjs`；它与 Pi `spec_create` 共用 `.pa/.gitignore` 准备逻辑，保留已有规则，不修改 Git 元数据。默认会准备忽略自身与 `context/` 的规则；若工作区已跟踪 `.pa/context/`（如本仓库），则进入 tracking mode，不再追加 `/context/`。非 Git 目录也会准备规则。旧的 `.git/info/exclude` 规则不会自动删除。排除只影响未跟踪文件，不是权限沙箱。

## 逐项能力与退路

表中 Pi 指原生 Pi 或 PA 中对应 Skill；Codex 指具备文件和命令工具的 Codex。每行的正文是共同来源，外部 Agent 不继承 PA 宿主能力。项目级发现与一次路由观察见 [P-1013 验证记录](../proposed/p-1013.md)。除单独列出的验证外，表内步骤是可执行路径，不代表逐项实机通过。

| Skill | 类别与关键步骤 | Pi 与 Codex 路径、限制 | 已观察证据 |
| --- | --- | --- | --- |
| [pa-choosing-a-workflow](../../pa-extensions/workflow/skills/pa-choosing-a-workflow/SKILL.md) | 路由：判断工作区、任务类型并读取对应 Skill；UI 抛光仍进 brainstorming（缩放而非绕过） | 两者读取同一正文；无 `spec_*` 不等于无代码工作区。普通只读问题不进入完整工作流。 | Codex 行为变更路由；Pi 自然任务路由 |
| [pa-setting-up-a-project](../../pa-extensions/workflow/skills/pa-setting-up-a-project/SKILL.md) | 初始化路由：查 durable Spec、判断空项目或已有代码 | Pi 用 `spec_graph`，无工具时两者使用 CLI 或文件检查；task-spec 不算 durable Spec。 | Codex 与 Pi 初始化样本 |
| [pa-starting-a-new-project](../../pa-extensions/workflow/skills/pa-starting-a-new-project/SKILL.md) | 产品访谈、可选架构、创建根 Spec、校验 | Pi 原生提问与 `spec_create`，或当前 Agent 的提问和文件工具；CLI 校验，缺少 CLI 时明确未校验。 | 仅发现及静态盘点；空项目流程未实测 |
| [pa-importing-a-codebase](../../pa-extensions/workflow/skills/pa-importing-a-codebase/SKILL.md) | 核对已有 Spec、调查代码、确认意图、原位采纳或创建规范、校验 | Pi 原生工具或文件与 CLI；需保留原文并标记未确认推断。 | Codex 与 Pi 导入样本 |
| [pa-brainstorming](../../pa-extensions/workflow/skills/pa-brainstorming/SKILL.md) | 查约束、建立 task-spec、产品与技术决策、实施、回写和完成状态；验收已清的 UI/chrome 抛光走 Light polish（短 task-spec，跳过访谈，仍须回写） | Pi 原生工具或 Spec Graph 退路；文件创建前准备排除规则。bug 分支和回写步骤分别在 sibling 文档中。 | Codex 与 Pi 行为变更样本 |
| [pa-writing-specs](../../pa-extensions/workflow/skills/pa-writing-specs/SKILL.md) | 通用规范写作：职责、边界、决策与真实状态 | 两者均可用文件工具；图谱操作由 Spec Graph 提供。 | Codex 与 Pi 初始化及规范维护样本 |
| [pa-asking-clarifications](../../pa-extensions/workflow/skills/pa-asking-clarifications/SKILL.md) | 先查事实，再分轮问决策；按用户信号匹配节奏（高带宽少问快做 / 疲惫或入门则一次一事） | Pi 可用 `ask_user_question`；Codex 使用当前原生提问工具，不可用时用文本并等待。 | 仅发现与静态盘点；提问工具未实测 |
| [pa-capturing-skills](../../pa-extensions/workflow/skills/pa-capturing-skills/SKILL.md) | 以实际证据选择目标、提出变更、获得所需授权、写标准 Skill 并检查发现 | 两者均可用文件工具；目标 Agent 的发现机制和用户授权仍须核对，不虚构可用工具。 | 仅发现与静态盘点；创建流程未实测 |
| [pa-team-collaboration](../../pa-extensions/workflow/skills/pa-team-collaboration/SKILL.md) | PA Board 派工、异步聚合、Spec 收口 | PA 用 `define_subagent` / `invoke_subagent`；外部 Agent 可依自身权限协调或人工审阅，但无 PA 队列、ACL 或自动聚合保证。 | 仅发现与静态盘点；PA Board 未实测 |
| [pa-space-deliverables](../../pa-extensions/workflow/skills/pa-space-deliverables/SKILL.md) | PA Space 读取版本、校验、保存交付物 | PA 用 `read_space` / `save_space_page`；外部 Agent 请用户提供页面和版本、准备本地草稿并由用户保存。不能声称具有 Space ACL 或并发版本检查。 | 仅发现与静态盘点；Space 保存未实测 |
| [pa-external-repo-evidence](../../pa-extensions/workflow/skills/pa-external-repo-evidence/SKILL.md) | 区分配置、实际工具及调用；记录外仓来源、文件、版本和截断 | 两者使用本机文件、Git 或授权的网络工具；无法访问时报告限制，不虚构证据。 | 仅发现与静态盘点；外仓取证未实测 |
| [spec-graph](../../pi-extensions/spec-graph/skills/spec-graph/SKILL.md) | 检索、图关系、结构校验、Spec 与 task-spec 创建和状态维护 | Pi 可用 `spec_*`；其他情况用 CLI、排除辅助及文件工具。CLI 不执行正文写入。 | Codex CLI 与 Pi spec 工具实际调用 |
| [grill-me](../../pi-extensions/skills/grill-me/SKILL.md) | 先查事实，逐次只问一个问题并推荐选项，汇总决策 | Pi 用提问工具或文本；Codex 用自身提问工具或文本。最终确认与用户既有授权按当前环境的指令执行。 | Codex 与 Pi 各一次文本提问样本 |
