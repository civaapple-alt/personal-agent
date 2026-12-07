---
id: module-web
type: module-design
status: active
title: "@pa/web — React 19 网页工作台（UI Client 环）"
parent: architecture
depends-on: [module-contracts, module-extension-api, module-extension-sdk, module-pa-extensions]
tags: [web, react, ui]
---

## 职责

`apps/web` 是三环架构中的 **UI Client 环**，负责渲染单轨统一工作台，包括项目与多对话视图（`UnifiedProjectView`）、右侧协同/空间/只读规格图谱面板（`UnifiedProjectRightPane`、`UnifiedSpacesPane`、`UnifiedSpecsPane`）、定制与信任管理（`CustomizationsView`）、工作区与组织管理（`WorkspacesView`、`OrganizationsView`）、独立资料空间页（`SpacePages`）及认证/管理视图（`AuthGateView`、`AccountView`、`AdminView`、`SettingsView`）。

## 公开面

- 构建产物：`apps/web/dist/`（由 `npm run build:web` 使用 `esbuild` + Tailwind CSS v4 生成，由引擎宿主静态托管）。
- 路由入口：`AppStageRouter`（基于 hash 路由切换工作台主视图）。
- UI 规范与设计令牌：[UI 设计系统与组件规范](../../docs/reference/ui-design-system.md)。

## 边界

- **允许依赖**：`@pa/contracts`、`@pa/extension-api/web`、`@pa/extension-sdk/web`、`pa-extensions/*/web` 及纯前端库（React 19、Zustand、TanStack Query、Tailwind v4）。
- **禁止依赖**：`packages/server`、`packages/pi-rpc`、`pa-extensions/*/server` 或任何 `node:*` 模块（由 `npm run check:boundaries` 强制校验）。

## 不变量

- **Hydrate-then-SSE**：领域状态归服务端，前端通过 `/api/bootstrap` 与领域 API 拉取权威快照并经 `/api/events` 增量收敛；浏览器仅持有本地视图态、未发送草稿与侧栏布局。
- **样式令牌化**：遵循语义 CSS 变量与 Tailwind v4 工具类约束，由 `npm run check:css` 校验。
- **扩展渲染解耦**：宿主扩展的卡片渲染统一通过前端扩展注册表按工具名挂载，核心视图不硬编码具体扩展内部实现。
- **`UnifiedProjectView` 只做容器**：视图持有容器加载（`reload`）、发送/中止/续接与权限判定；展示块拆到 `components/unified/`（`UnifiedProjectHeader` 顶栏与 Agent Tab、`UnifiedTranscript` 消息流、`UnifiedAgentsStrip`、`unified-workspaces` 工作区列表纯函数），SSE 订阅与 Space 文档索引在 `hooks/useUnifiedLiveSync.ts`，邀请弹窗状态在 `hooks/useProjectInvite.ts`。新增展示或订阅逻辑优先放进这些模块，不回堆到视图（文件规模门禁 `<1000` 行）。

- **可选建议与可视化**：运行记录展示 Mermaid、方案对比及可选后续建议；点击建议只填入所属对话输入框，不自动发送。Main 与各子代理的未发送草稿各自保留，切换标签不会混用。

## 关键决策与权衡

- **运行信息与并发提示**：扩展状态说明统一会话的条件装配，不将文件存在视为已启用；任务动态提示后台命令不持工作区写锁。

- **审查结果呈现**：reviewer TaskRun 显示报告及 `bash` 非 OS 级沙箱提示，不展示宿主推断的独立性或新鲜度标签。

- **右侧 `Specs` 面板纯只读 + 复用 SSE 刷新**：层级树按 `parent` 嵌套（单行 chevron + 类型图标 + 标题，非 active 才显示状态，路径/标签进 tooltip），默认展开目标与架构、模块收起，展开状态由面板持有（打开详情再返回保持不变，切换工作区重置）；task-spec 收进上级下默认折叠的「任务 N」组，无上级的归入根级组；搜索只显示命中节点及其祖先并全部展开；通过 `specRefreshToken`（随 `unified_chat_settled` 与 SSE 重连递增）加顶栏手动刷新驱动，不引入常驻后端文件监视器；无 durable Spec 空态直接提供一键发送 `/skill:pa-setting-up-a-project`，强制加载建图分发器而不依赖模型 description 命中。
- **三栏工作台、权限对齐与过程/成果闭环（P-1010）**：左栏默认收窄至 `232px` 并支持折叠，行内操作（`+`、编辑、归档）仅在悬停或聚焦该行时显示（触屏常显），仓库对话行尾常显最近活动的紧凑时间（`40m`/`3d`），归档按钮叠在时间上而不撑高该行；用户气泡悬停显示发送时间，已结束的运行头部显示用时；Project `groupName` 分组与按需展开子 Agent 列表；中栏保留顶栏 `Main | @agent` Tab，流式呈现左右 chat 消息（用户提示右气泡、助手左对齐并以 `MarkdownView` 渲染正文，`TaskRun` Space/汇总芯片嵌在助手侧）及中断「带简报续接」，底部 `WorkspaceFolder`/分支锚点与 Composer；子代理 Tab 支持零模式切换直连（运行中 `steer`、空闲 `user_direct_subagent`）；顶栏提供展开/收起右侧栏（不再用 Spaces 文案按钮）；右栏支持拖拽调宽与开合（`localStorage` 持久化）及多标签审阅流（`任务动态` / 可开关的资料空间与 Specs；`+` 新建空白标签页，页内快捷入口打开对应面板；点击文档或成果芯片新开文件 Tab）；`UnifiedProjectView` 按服务端返回的 `myRole` 与 `canProjectMemberExecute` 禁用 `viewer` 输入、附件、审批、停止命令、续接及 `+ Invite`。
- **Main 运行中不纠偏**：Project 与仓库/个人对话的 Main，在这一轮未结束时发送会被拒绝，并提示「当前对话正在运行中，请等待完成或先中止」。Composer 这时显示「中止」，中止停掉这一整轮。纠偏只出现在 Project 里正在运行的子代理标签（「已投递纠偏」，不新开 run）。仓库/个人对话的轻量子代理标签只读。
- **工作区 Agent 文件**：子智能体列表把正在运行的 Personal Agent 仓库里的 `.pi/agents` 与 `.pa/agents` 归到「PA 随包」，其他工作区的归到工作区名称。这些条目来自文件，页面上不能删除。
- **Composer Main 模型选择**：仅 Main 标签在输入区展示 `MatterModelControl`；选项来自 `/api/models` `choices`（常用模型池非空时收窄）；变更经 `PATCH /api/chats/:chatId` 持久化到 `ChatDto.modelSelection`（未建聊时先草稿，首发 `POST` 带上）；子代理标签不展示，沿用 profile/`modelPin`。
- **侧栏 Project 编辑与仓库层级**：主导航 `Customizations` / `Spaces`；Projects / Repositories 分区 Title Case；创建 Project 仅 `+` 图标按钮；归档为小图标；Repositories 标题悬停 `+` 进入工作区页并打开「登记项目 Git 工作区」；仓行 `+` 打开该仓的落地草稿（首发才 `createChat`）；`ProjectDto.workspaceIds` 与 `project_workspaces` 对齐。
- **侧栏密度**：参考紧凑 IDE 左栏——收紧间距与字号、去掉双语重复文案与行内「Project」徽章，底部设置改为纯图标。
- **表面归属（一处深、一处浅）**：Settings 持有深度配置（技能文件预览、扩展、运行配置、已归档等）。Customizations 是已安装清单：分类芯片下按来源分组显示名称和一行说明，不复制设置页的文件与信任操作。
- **Customizations 分类清单**：搜索只过滤当前分类。芯片为插件、MCP、技能、子智能体、规则、命令、钩子。插件来自 runtime `piUserPackages`（`pi list` 的 User packages；字段缺失时才回退 `sourceKind=pi_package`，空数组不回退）。技能、子智能体、斜杠命令按来源分组（用户、包短名、仓库、内置），一组超过 5 条时先收起并提供「再显示 N 个」。子智能体可新建和删除个人 Profile；命令行「复制」写入 `/` 名。插件详情在名称上方标出所属市场；从个人包打开时标为「个人」。已添加的市场插件可以取消，只删除副本；用 `pi install` 登记的个人包仍显示「已添加」。插件详情里的子智能体不进入可编辑的子智能体列表；后添加插件里与先添加插件同名的角色标明被占用。「浏览市场」、市场管理和插件详情写进地址（`#/customizations/market`、`#/customizations/manage`、`#/customizations/market/<市场>/<插件>`），浏览器后退回到上一层。「浏览市场」列出已登记的本地市场。插件和技能默认未启用，点「添加」才复制进 Pi 用户技能；点名称查看其中的技能、子智能体、MCP、规则和命令。「管理」用绝对路径登记市场（`POST /api/admin/runtime/local-resources`），不批量启用。Pi 包仍走 `pi install`。没有远端安装、GitHub 导入或团队市场。技能文件预览仍在设置·技能。MCP、规则、钩子分类只有说明空态。
- **Composer `/` 菜单来源**：有 `filePath` 时右侧显示与设置同源的来源标签（如 `Pi 包 · pstack`）；无路径时回退 `skill` / `extension` / `prompt`；裸 `/` 展示完整命令列表（可滚动），不再截断为前 12 条；方向键切换高亮时 `scrollIntoView` 跟随选中项。
- **落地 New Chat 选仓**：仅未建聊草稿可在 Composer 锚点选择工作区（含 boot 登记的「临时问答」scratch：`PA_DEFAULT_WORKSPACE_DIR` 或 `~/.pa/workspaces/default`）；`+ New Chat` 默认选中临时问答；已发送的个人对话与 Project 对话锚点只读、不可改绑；侧栏 Repositories 在 `activeUnifiedChatId` 变化时重载个人对话，临时问答置顶且不再截断为前 6 仓。
- **Composer 自动聚焦**：进入落地新对话或打开个人/仓库 Chat 时自动聚焦输入框。
- **问答留痕**：已回答的 `ask_user_question` 以只读「向你提问」记录按 `textOffset` 插入助手正文对应位置，只显示每个问题和你的回答（不列其他候选项；取消 / 转对话讨论显示状态），运行中经 `unified_chat_tool_card` 即时出现，其余工具卡仍在正文之后。
- **用户消息即时气泡**：用户气泡默认来自 TaskRun 的 `title` / `triggerSource`，而 run 在发送请求后才异步创建；因此发送时前端先插入本地待定气泡（完整原文，按目标对话与发送时的 Agent 标签过滤——仓库对话的子代理标签与 Main 共用对话 ID），一旦对话中（不限当前标签）出现发送时不存在的、带用户气泡的新 run 即交给 run 卡片显示（显示 run 的完整 `promptText`，旧记录回退 `title` 的前 80 字；Composer 追加的 Space 引用块解析为文档标签，能在当前 Space 索引中找到的可点击在右栏打开），请求失败则撤掉。`delivery: "steered"` 的纠偏消息不产生 run，作为「已投递纠偏」气泡按发送时间插入并保留到刷新为止；跨刷新持久化需服务端暴露 `task.steered`，当前未做。逻辑见 `components/unified/pending-prompts.ts`。
- **助手回复可复制**：已结束的运行（`completed` / `failed` / `cancelled` / `interrupted`）在整段回复末尾提供复制按钮。剪贴板内容是 `outputText` 原文，并接上同轮 `visualize` 图表的 Mermaid 源码与方案对比（标题、说明、优劣）；问答记录、后续建议和网页检索不写入。成功后按钮短暂显示「已复制」，剪贴板不可用时显示「无法复制」。进行中的运行（`queued` / `running` / `waiting_human`）没有这个按钮。
- **消息流跟随与待确认卡**：打开对话落在最新一轮；用户停留在底部（距底 80px 内）时，新 run 与流式增量保持贴底，上滑后停止跟随。DialogBroker 待确认卡吸附在 Agents 条与 Composer 正上方、与 Composer 同宽，浮在消息流之上（绝对定位，不改变消息流布局，空白处不拦截点击），整体最高约 `45vh` 并内部滚动；每张卡可临时收起为靠左的「问题」胶囊（标题放悬停提示，点击展开）以查看被遮挡的正文，新出现的卡默认展开。`DialogApprovalCard` 以 `MarkdownView` 渲染标题后的预览与说明，超过 24 字的 `select` 选项为卡内可换行的整行按钮，短选项保持胶囊按钮。`ask_user_question` 的选择框只显示模型给的选项、内联「其他」输入（一步提交，见 [pa-ask-card-inline-other](../../pi-compatibility.md)）与「跳过此题」（仅跳过当前题），隐藏 Discuss / Chat 与整组「取消」；识别规则见 `components/chat/ask-dialog-options.ts`。
- **归档与恢复**：侧栏 Projects / 个人对话仅展示 `status=open`；行内归档；设置页「已归档」恢复 Project 与个人对话（`PATCH /api/projects/:id` / `PATCH /api/chats/:chatId` 的 `status`）。
- **设置壳侧栏**：工作台点「设置」进入设置壳（默认 `#/settings/base`），整侧栏替换为设置导航（资料空间 / 工作区 / 组织 / Agent 底座 / 扩展插件 / 运行配置 / 技能 / 运行洞察 / 已归档 / 超管）；去掉底部弹层与 Settings 顶栏 Tabs；`#/settings` 归一到 `base`；「返回工作台」恢复 Projects / Repositories。
- **扩展插件列表**：默认紧凑行（名称 + 状态 + 来源 + 一行描述 + 工具名列表）；路径、作用域与嵌入配置收进行内展开；筛选 Tab 保留计数，不再在标题旁重复汇总。
- **技能浏览左栏按来源分层**：平台托管（仅 `.data/skills/…` 作用域）、工作区仓库（按绑定仓 `.agents/skills` / `.pi/skills`）、PA 随包（`--skill` / `pa-builtin:*`）、本机 Pi 包（`pi list` 短名 + 全称 `title`）、宿主机用户（`~/.agents/skills` / `~/.pi/agent/skills`）；各类不设「全部」汇总行，默认选中第一个非空叶子。
- **非 Project 轻量子代理**：仓库/个人对话的 Main 可按 AgentProfile `invoke_subagent` 派 ephemeral TaskRun（同 chat、无 board / 无续聊）；Tab 只读（「不支持后续消息」）；Space 落 `agents/<instance>/`；右栏 Spaces + 只读 Specs（`GET /api/workspaces/:id/specs`）。Project 分身仍可 steer/直连。仓库对话的 Space 文档索引按 `resolveChatSpaceId`（Project 共享 Space，否则对话工作区 Space）加载，成果 chip 与正文引用可直接在右栏打开。资料空间文档的胶囊分成两段：左侧是所属目录（`Main` 或 `@实例`），右侧是文档标题，后面跟更新时间；悬停可见修订号和路径。模型写在自报名称里的 “Space copy” 不拿来显示。`workspace_file` 另起一行，标成仓库文件，只显示文件名。
- **子代理标签按需打开**（Project 与仓库对话一致）：Main 标签常驻；打开对话时已有运行记录的子代理视为历史，不出标签；此后新开始运行的子代理自动打开标签（不抢焦点）；子代理标签带 × 可关闭（关当前标签回 Main），关闭后只有新的运行才会再次自动打开。Composer 上方 Agents 条在仓库对话（有子代理时）也显示；收起时只是靠左的「Agents N」胶囊，展开后以紧凑胶囊列出子代理（`@名字` + 状态圆点，运行中闪烁并排在最前，派工标题放悬停提示；标题行显示「运行中 N」；超过约两行内部滚动），点击打开并切到该标签；侧栏请求与正文 `@agent` 链接同样会打开标签。打开集合只是视图状态，切换对话或刷新即重置（`components/unified/use-open-agent-tabs.ts`、`agent-strip-items.ts`）。Main 与子代理标签在该名字仍有 `queued` 或 `running` 的 run 时显示与 Agents 条相同的闪烁圆点。子代理标签在回复之上展示这次派工的一行角色简介和完整任务，各自默认收成三行，超出才出现「展开」；Main 卡片仍只显示短标题，不把派工正文当成用户气泡。
- **右栏资料空间列表**：顶部「本对话成果」（Project 为「本项目成果」）列出当前运行记录 `artifacts[].docId` 反查到的文档（纯前端，文档 `matterId` 实际为空），其余按目录分组（Main 在前，其余按最近更新；最近 3 组默认展开，搜索时全部展开），组内按更新时间排序；单行展示标题 + 相对时间，仅成果类带标签；筛选为搜索框（标题 / 目录）+「全部 / 文档 / 成果」（`components/unified/space-doc-groups.ts`）。
- **Space 文档加入对话**：可发送时，右栏 Spaces 列表每行提供「加入对话」（悬停或聚焦时出现的 `+`），在 Composer 显示可移除的 Space 标签；发送时只追加 `pageId` / 路径指针，由 Main 用 `read_space` 阅读最新版本，不内联正文（`components/unified/space-doc-refs.ts`）。
- **运行配置**：硬裁剪为常用项（端口/绑定、库路径、Pi 用户资源策略、访问模式、会话目录）及任意「已覆写」项；去掉 RPC/路径/编排细节与分组筛选。
- **Agent 底座运行边界**：并排对照个人版 / 团队版（按是否强制登录标注「当前」）；白话说明 Main + 子代理（内置 / 自动发现 Agent Profile）、Skills 继承与工具权限，不沿用旧「角色」说法，也不强调 single-track / CLI flag。
