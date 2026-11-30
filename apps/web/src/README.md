# 前端状态与组件

事项右侧由 [MatterRightPane](components/chat/MatterRightPane.tsx) 统一承载 Board、资料空间、文档和新标签页；[useMatterSideDocs](hooks/useMatterSideDocs.ts) 管理当前事项的标签与选择。空间列表和文档继续通过现有 ACL 接口读取；文档标签切换或收起面板时保留编辑状态，关闭编辑中的标签及离开到完整空间前提示确认，浏览器刷新时触发未保存提示。切换事项前仍需保存或取消编辑；标签不跨事项或刷新持久化。[MatterPaneDivider](components/chat/MatterPaneDivider.tsx) 在空间足够时允许鼠标、触摸和键盘调整分栏，宽度保存在浏览器本地；空间不足时右侧面板覆盖聊天区。

非 Solo 事项切回 Lead 后仍保留看板入口，包括刷新和重新进入事项；打开面板时按需获取已有板帖与事件。Lead 模式的看板状态显示为协作记录，不将历史成员状态呈现为当前 Board 运行状态。可见数据及成员控制、发帖权限仍由现有接口与事项权限决定。

Lead 与 Board 成员页顶部展示协作概览：请求、可确认的执行中成员和待人工决定；任务与成员入口分别跳至板帖和成员卡片。Board 人工澄清基于阻塞成员和已保存的消息与板帖关联展示；关联不唯一或缺失时只显示阻塞状态。成员模型、工作范围、阶段回复与 Board 控制按需展开。Lead 受托成员的已保存阶段回复可在参与者卡片按需查看；最多读取最近 50 条，单段截断和历史缺失会提示，生成中的片段在分段或委托结束后显示。Lead 参与者的执行中状态来自当前发言者和活动委托；最近日志只作为历史活动，无活动回合不推断本轮未执行。Lead 参与者与 Board 成员卡片将模型与配置默认折叠，优先展示身份、当前状态和最近活动；通过 [ModelRunCard](components/chat/ModelRunCard.tsx) 展示按回合记录的实际供应商、模型与思考等级，并在配置变化时显示带来源的下一次执行选择；[useMatterModelRuns](hooks/useMatterModelRuns.ts) 读取有界模型运行证据并复用共享 SSE 在同回合刷新，卡片不从当前配置推断历史。Board 记录按 `boardAgentId` 归属，旧记录缺少身份时不猜给动态 Agent。

模型选择器共用 `/api/models` 的 `choices` 投影：超管配置的常用模型池非空时，全局默认、组织岗位、事项主责与 Board 换模只显示池内组合；空池回退完整 Pi 目录。旧的池外组合保留警告，不静默改写；显式-only 模型不提供未指定等级，旧无等级值显示无效组合占位。超管编辑页通过同一选择器按需添加模型，不再平铺完整目录。

Board 关系图从当前成员和板帖投影参与者，历史板帖中不属于当前成员的对象单独标记；Lead 模式以真实主责为顶部根节点，其余参与者按最多 4 列分行，不再生成虚拟 Coordinator，Board 模式保留原有总控/Builder/Verifier 分层；节点支持鼠标、Enter 和空格跳转到相关板帖。纯图类型、布局和边聚合位于 [board-mention-graph.ts](hooks/board-mention-graph.ts)，只复用可见成员筛选且不依赖 React 或网络；[useMatterBoard.ts](hooks/useMatterBoard.ts) 保留兼容重导出，不承载该纯投影实现。隐藏非活跃及历史成员与成员页共用筛选状态；关系图超宽时可横向滚动。成员卡优先显示当前处理的帖子和已有最近活动，工作范围可展开；有正文的长板帖提供正文展开入口；Lead 委托打开正文时隐藏重复预览，无正文的长摘要可单独展开。成员状态、活动和板帖以服务端数据为准，界面不推断执行耗时。

Board 验收帖缺少结构化验收记录时显示“验收信息不完整”；实时事件先获取对应帖子再判断，避免把尚未加载误认为记录缺失。该提示只描述帖子字段，不判断检查是否执行。验收对象展示兼容 Board 字符串 target 与 Lead 镜像派工的 `{ kind, reference, digest }`；冲突判断同时识别 Lead 的 `passed` / `changes_requested` / `inconclusive` 和 Board 的 `pass` / `rework` / `pending`，避免把合法历史结论误报为冲突。

同一回合的流式正文按 Pi assistant `message_start` 分段。[useMatterEventSync](hooks/useMatterEventSync.ts) 接收 `text_segment_start` 后由 [matterRuntimeStore](stores/matterRuntimeStore.ts) 将当前 `streamingDelta` 归入 `streamingSegments`，下一段继续单独流式追加；[MessageFeed](components/chat/MessageFeed.tsx) 分别渲染已完成阶段和当前回复。事项详情的 `activeRun.streamingSegments` 支持刷新恢复，回合结束后阶段消息以 `turnSegment=intermediate` / `segmentIndex` 标记继续显示，最终回复仍承接成果与进度元数据。

[main.tsx](main.tsx) 挂载应用、注册 `QueryClientProvider` 并排列样式加载顺序。[App.tsx](App.tsx) 专注顶层壳装配、Hash 路由分发与核心数据刷新。[MessageFeed](components/chat/MessageFeed.tsx) 的用户附件、人工确认卡片、单条消息分类视图、复制反馈和资料空间保存分别收口在 [UserAttachments](components/chat/UserAttachments.tsx)、[DialogApprovalCard](components/chat/DialogApprovalCard.tsx)、[messageClassification](components/chat/messageClassification.ts)、[useCopyFeedback](hooks/useCopyFeedback.ts) 与 [useSaveMessageToSpace](hooks/useSaveMessageToSpace.ts)，拆分保持原渲染与交互。前端遵循 **`3 + 1` 状态分层约定**（设计决策见 [0.10.x 规模演进方案](../../../docs/proposed/p-0908/stage-a-frontend.md#221-前端-3--1-状态分层决策与选型依据)）：URL 路由由轻量 [hashRouter.ts](hashRouter.ts) 维护（暂不引入 TanStack Router）；全局 UI 交互态与高频 SSE 流式运行态由 [stores/](stores/index.ts) 中的三个分域 Zustand Store 承载；`spaces` / `workspaces` / `team` / `organizations` / `admin` / `settings` 等请求-响应型服务端缓存由 [queries/](queries/index.ts)（`@tanstack/react-query`）统一管理，认证同步、草稿与局部交互留在对应 hooks 与组件。

[WorkbenchBanners](components/WorkbenchBanners.tsx) 直接订阅 Store（无 props），以悬浮层显示工作台操作错误与通知，不挤压页面内容（管理员操作反馈也使用同一入口），支持手动关闭、辅助技术播报，并在顶部轻量通知空闲 4.5 秒后自动隐藏（鼠标悬停或聚焦时暂停倒计时）；团队、资料及成果页不必跳回聊天查看结果。[TeamView](views/TeamView.tsx) 捕获主联系人设置及导出失败并上报；[MemberCard](components/team/MemberCard.tsx) 菜单打开后聚焦首项，支持方向键、Home/End、Escape 返回触发按钮及 Tab 离开。无经验时「详情与经验」先展示职责和身份，组织的编辑/设为默认入口仅供所有者显示，服务端权限校验仍是实际约束。

| 修改目标 | 入口 |
| --- | --- |
| 查询缓存与 SSE 失效（TanStack Query） | [queries/index.ts](queries/index.ts) 聚合导出 [queryClient.ts](queries/queryClient.ts)（`createWorkbenchQueryClient`、`workbenchQueryClient`）与 [queryKeys.ts](queries/queryKeys.ts)（分层 `queryKeys`）；接入 [useWorkbenchPanels](hooks/useWorkbenchPanels.ts)（`admin`/`settings`）、[SpacePages](views/SpacePages.tsx)、[WorkspaceDetailPanel](components/WorkspaceDetailPanel.tsx)、[MemberInspectorModal](components/team/MemberInspectorModal.tsx) 与 [OrganizationDetailPanel](components/OrganizationDetailPanel.tsx)；由全局唯一 SSE 通道 [useMatterEventSync](hooks/useMatterEventSync.ts) 按事件域触发 `invalidateQueries`，登出时由 `clearPanels` 清空缓存；单向边界同受 `check:boundaries` 强制校验（`queries/` 禁止反向依赖组件/视图/hooks/stores） |
| 分域状态 Store（UI / 会话组织 / 事项运行态） | [stores/index.ts](stores/index.ts) 聚合导出 [workbenchStore.ts](stores/workbenchStore.ts)（`useWorkbenchStore`：路由、侧栏折叠/搜索、横幅通知、归档/移除确认弹窗等）、[sessionStore.ts](stores/sessionStore.ts)（`useSessionStore`：bootstrap、认证态、组织列表与当前选中组织/工作区）与 [matterRuntimeStore.ts](stores/matterRuntimeStore.ts)（`useMatterRuntimeStore`：事项列表/详情、`progressByMatter`、`progressStartedAt`、`streamingDelta`、`streamingSegments` 与活跃 run 快照）；SSE 与异步 actions 直接调用 `.getState()` 更新 Store，各视图经细粒度 selector 订阅（`streamingDelta` 仅由 [AppStageRouter](views/AppStageRouter.tsx) / [ChatStage](views/ChatStage.tsx) 消费，不触发 `App` 或 `Sidebar` 重渲染）；单向依赖边界由 `check:boundaries` 强制校验（`stores/` 禁止反向依赖组件/视图/hooks/queries，`api/`、`utils/`、`primitives/` 禁止依赖 `stores/` 或 `queries/`） |
| HTTP DTO 和请求 | [api.ts](api.ts) 集中导出。[client.ts](api/client.ts) 处理请求错误和会话吊销。[matters.ts](api/matters.ts)、[team.ts](api/team.ts)、[organizations.ts](api/organizations.ts)、[deliverables.ts](api/deliverables.ts) 按业务维护契约，与各自服务响应一起核对 |
| 会话、注册和邀请 | [useAuthSession](hooks/useAuthSession.ts)、[OrgInviteModal](components/OrgInviteModal.tsx) |
| 当前事项有效工作区、组织与成员 | [useMatterScope](hooks/useMatterScope.ts) |
| 设置及超管页面加载与刷新 | [useWorkbenchPanels](hooks/useWorkbenchPanels.ts) |
| Hash 路由、浏览器前进后退和视图切换 | [hashRouter.ts](hashRouter.ts)、[useHashRouteNav](hooks/useHashRouteNav.ts)、[ViewFade](primitives/ViewTransitions.tsx) |
| Markdown 展示 | [MarkdownView.tsx](MarkdownView.tsx)；保持无 `dangerouslySetInnerHTML` 的渲染边界 |
| 布局与共用样式/格式 | [app.css](styles/app.css)（Tailwind v4 `@layer theme, base, components, utilities;`）、[tokens.css](styles/tokens.css)（Geist 亮色与 Linear 紧凑密度 `@theme inline` 语义变量及 `[data-theme="dark"]` 预留）、[markdown.css](styles/markdown.css)、[extensions.css](styles/extensions.css)、[bot-avatar.css](styles/bot-avatar.css)、[primitives/](primitives/index.ts)（`Button`、`IconButton`、`Badge`、`Card`、`Tabs`、`PageShell`、`PaneHeader`、`SplitPane`、`FieldGroup`、`Input`、`Select`、`Textarea`、`EmptyState`、`Banner`、`Drawer`、`Popover`、`ModalDialog`、`SettingsKit`）及 [utils.ts](utils.ts)（聚合导出 [cn.ts](utils/cn.ts)、[storage.ts](utils/storage.ts)、[formatters.ts](utils/formatters.ts)、[matterStream.ts](utils/matterStream.ts)、[orgRoster.ts](utils/orgRoster.ts)） |
| 输入和附件草稿、附件预处理与粘贴折叠 | [useComposerDraft](hooks/useComposerDraft.ts) 管理草稿和数量限制。[imageAttachments.ts](imageAttachments.ts)（图片缩放压缩与 DOM 文件读取）与 [textAttachments.ts](textAttachments.ts)（UTF-8 文本/代码文件校验与长粘贴折叠判断）；附件灯箱与可取消远程预览位于 [AttachmentPreviewModals](components/chat/AttachmentPreviewModals.tsx) |
| 事项导航、会话、运行状态 | [Sidebar](components/Sidebar.tsx)（`memo` 包裹，传入的回调须保持引用稳定，用 [useStableCallback](hooks/useStableCallback.ts)）、[ElapsedTimer](primitives/ElapsedTimer.tsx)（运行耗时由该叶子组件自行每秒计时，根组件不再随计时器整树重渲染）、[ChatStage](views/ChatStage.tsx)（滚动吸底由 [useChatScroll](hooks/useChatScroll.ts) 维护，参与者/组织/名册投影由 [useChatStageParticipants](hooks/useChatStageParticipants.ts) 维护，右侧分屏文档由 [useMatterSideDocs](hooks/useMatterSideDocs.ts) 与 [MatterDocSidePane](components/chat/MatterDocSidePane.tsx) 维护，右侧 3 层协作看板由 [useMatterBoard](hooks/useMatterBoard.ts)、纯 Board 状态/筛选/mention view-model 位于 [board-view-model.ts](hooks/board-view-model.ts)、SSE snapshot patch 与事件 payload 格式化位于 [board-event-projection.ts](hooks/board-event-projection.ts)、关系图布局与边聚合位于 [board-mention-graph.ts](hooks/board-mention-graph.ts)、[MatterBoardPane](components/chat/MatterBoardPane.tsx)、[BoardMentionGraph](components/chat/BoardMentionGraph.tsx) 与 [board API](api/board.ts) 维护，复用 [useMatterEventSync](hooks/useMatterEventSync.ts) 单一 `/api/events` SSE 通道接收 `board_*` / `matter_event_appended` 增量更新；Lead 模式下首页改为 [BoardParticipantsTab](components/chat/BoardParticipantsTab.tsx) 的「参与者」视图，由 [matterParticipants](utils/matterParticipants.ts) 从事项名册、活跃 run 快照与镜像委托记录投影，镜像记录与 Board 板帖的帖种文案和来源标记由 [boardPostLabels](utils/boardPostLabels.ts) 按协作方式切换；事件轨迹将 Coordinator 重试和成员失败格式化为可读错误说明，对失败成员提示核实可能未记录的外部操作，不显示内部原因码；支持成员退场折叠/去噪与 `@mention` 关系图联动筛选，底部吸附澄清由 [useActiveClarification](hooks/useActiveClarification.ts) 与 [FloatingClarificationDock](components/chat/FloatingClarificationDock.tsx) 维护，对话空间文档卡位于 [SpaceDocumentCard](components/chat/SpaceDocumentCard.tsx)）、[ExploringStatus](components/ExploringStatus.tsx) |
| 资料空间（五类 Git 空间、五类内容类型筛选、单文件/目录条目与静态预览、跨空间最近修改、关联仓库路径与 Diff） | [DeliverablesView](views/DeliverablesView.tsx)、[SpacePages](views/SpacePages.tsx)、[SpaceFolderFilesPanel](components/SpaceFolderFilesPanel.tsx)、[space API](api/space.ts) |
| AI 团队、组织、工作区及头像 | [TeamView](views/TeamView.tsx)（左右分栏 AI 角色名录与内联 [MemberInspectorModal](components/team/MemberInspectorModal.tsx) 详情面板，保留彩色 [BotFaceIcon](primitives/BotFaceIcon.tsx) 头像与表情并包含 `Role Architect`）、[OrganizationsView](views/OrganizationsView.tsx) + [OrganizationDetailPanel](components/OrganizationDetailPanel.tsx)（独立「组织」两栏页，管理人类成员与邀请、组织启用的 AI 角色与主联系人、关联工作区）、[MaterialsView](views/MaterialsView.tsx)（左侧按组织分组的工作区导航 + 右侧内联 [WorkspaceDetailPanel](components/WorkspaceDetailPanel.tsx) 展示多目录、Rules/Skills 预算明细与事项/资料动态，接口位于 [workspaceFolders API](api/workspaceFolders.ts)）、[BotFaceIcon](primitives/BotFaceIcon.tsx) |
| 设置、Agent 底座、技能与洞察视图 | [SettingsView](views/SettingsView.tsx) 展示 Pi 底座、扩展及运行配置；[WebAccessSettings](components/WebAccessSettings.tsx) 与 [SystemOneSettings](components/SystemOneSettings.tsx) 管理各自扩展；[SkillsTrustPanel](components/SkillsTrustPanel.tsx)（`#/settings/skills`）管理信任四步策略并在左右分栏浮层中只读预览 PA 托管与 Pi 原生发现技能的完整目录文件（`SKILL.md`、`scripts/*`、`references/*` 等安全 UTF-8 文件，支持 Markdown 渲染/源码切换）；[SessionInsightsPanel](components/SessionInsightsPanel.tsx)（`#/settings/insights`）与设置页字号/卡片原语对齐（4 列指标卡 + 3 列单行截断会话表 + 重新扫描二次确认与耗时显示），展示本地零模型运行洞察并支持一键「去沉淀为 Skill / 发起排查」与跳转事项；[Sidebar](components/Sidebar.tsx) 底部设置菜单提供直达快捷入口 |
| 账号门禁与超级管理员控制台 | [AuthGateView](views/AuthGateView.tsx)（超管首次初始化、邮箱密码登录/开放注册、待审核提示及 `?invite=` / `orginv_` 加入组织）、[AdminView](views/AdminView.tsx)（对应 `#/admin`，管理用户审核/配额含 `maxPersonalRoles`/`defaultMaxPersonalRoles`、注册策略、克隆主目录、运行任务紧急中止与审计日志） |

视图与组件样式已全面收敛为 Tailwind v4 语义工具类与 [primitives/](primitives/index.ts) 原语，完整 Token 速查、排版阶梯、原语选用指南与门禁约束见 [UI 设计系统与组件规范](../../../docs/reference/ui-design-system.md)；全局 Markdown 排版位于 [markdown.css](styles/markdown.css)，扩展卡片位于 [extensions.css](styles/extensions.css)，拟人头像动画位于 [bot-avatar.css](styles/bot-avatar.css)。
[RoleDesignDetails](components/team/RoleDesignDetails.tsx) 在角色候选卡片显示 Skills、依赖状态与验证约定，并在体检卡片展示经过宿主核对的来源。创建路径保留能力声明，未关联来源或尚待运行核查时不显示为能力已验证。

[useHashRouteNav](hooks/useHashRouteNav.ts) 将页签和路由选项一起更新。跨页、成果详情与协作浮层分别使用 [ViewFade](primitives/ViewTransitions.tsx) 淡入淡出。资料空间根路由显示资料，旧成果链接仍可打开对应版本，`#/space/:id` 打开资料。减少动态效果或浏览器缺少 View Transitions 时即时切换。

[ChatStage](views/ChatStage.tsx) 使用 `composerDraft` 和 `initiation` 接收草稿、附件与立项操作；跨组件属性面收口在 [chatStageTypes](views/chatStageTypes.ts)，Board/Lead 状态条与底部归档/下一步区域分别由 [ChatBoardStrip](components/chat/ChatBoardStrip.tsx) 和 [ChatStageFooter](components/chat/ChatStageFooter.tsx) 展示，名册与 Board 浮层状态由 [useChatStageOverlays](hooks/useChatStageOverlays.ts) 维护。输入区和立项面板定义各自的属性类型，状态仍由上层对应的 hooks 持有。`pi-default` 等 `roleKind=solo` 主责事项不渲染 Lead/Board 状态栏或模式升级按钮；服务端同时拒绝 Solo 进入 Board，异常 Board 元数据不会改变单兵执行路径。

输入草稿保存在当前页面内存中，以事项 ID、新事项或新建角色架构师对话为键。附件预处理和发送成功后的清理使用操作发起时的草稿范围。

## 运行状态与事件同步

- 运行耗时只向下传递开始时间 `progressStartedAt`，不要在 `App` 或 `ChatStage` 重新引入每秒更新的状态。
- `matter_settled` 可没有成果，仍须结束运行状态并刷新对话；不能把事件或“修改”前缀当作自动发布信号。
- `fetchBootstrap` 与 `fetchMatterDetail` 消费服务端返回的 `organizations` 与 `activeRuns` / `activeRun`，并直接同步到 [sessionStore](stores/sessionStore.ts) 与 [matterRuntimeStore](stores/matterRuntimeStore.ts)，保证页面刷新（F5）后立即恢复进行中进度、计时与停止按钮。
- [useMatterEventSync](hooks/useMatterEventSync.ts) 订阅 `organization_updated`、`workspace_updated`、`team_updated`、`matter_message`、
  `collaborator_updated` 等 SSE 事件后直接调用 Store actions 完成局部增量同步，不经 `App.tsx` 整包回调中转。
- `matter_progress` 附带 `collabUpdated` 时刷新事项详情（主负责人回复或旁听同事主动插话后即时同步）；`matter_updated` 同步旁听成员列表。
- 工作区或旁听变更失败/409 需呈现错误，不能只乐观改变选项而忽略后端状态；取消、错误和等待用户状态都要有对应刷新路径。

## 对话、旁听、图片与运行快照

- 团队页的组织主联系人切换只发送目标成员 ID。名册启用状态、模型和署名仍由组织角色设置管理。
- [ComposerDock](components/chat/ComposerDock.tsx) 使用一个「发送」动作和在组角色 `@` 菜单。服务端判断交流、正式执行或澄清，并在消息流显示相应进度。
- 新建事项时，[ComposerDock](components/chat/ComposerDock.tsx) 将输入区与 [MatterInitiationPanel](components/chat/MatterInitiationPanel.tsx)、[useMatterInitiationState](hooks/useMatterInitiationState.ts) 收口在居中新建卡片内（隐藏冗余英雄上下文栏），优先明确展示**当前实际参与安排**和始终可见的「请 AI 决策阵型」入口；输入需求后可显式触发 Pi 类型化决策，绑定仓库时先选择是否只读参考入口文件，建议需用户应用，来源与依据可展开；细粒度阵型、旁听及人类同事微调位于「调整参与方式」抽屉；已建事项可在 [MatterRosterPopover](components/chat/MatterRosterPopover.tsx) 内对单个非主责 AI 切换定向旁听。
- 新事项的主责模型和思考等级选择即时更新输入区，并随事项创建提交；已有事项的模型修改仍需点击「应用」保存。
- `Role Architect` 现已提取为标准内置角色 [roles/role-architect.md](../../../roles/role-architect.md) 并与其他 AI 角色并列呈现于侧边栏名录网格（移除侧边栏独立「角色架构师」横条与团队页「对话规划角色」专用按钮；发起角色设计只需像其他角色一样发起普通事项，沿用统一的组织/仓库选择、主责模型与 [ComposerDock](components/chat/ComposerDock.tsx)，角色提案的归属范围保留 [RoleProposalCard](components/chat/RoleProposalCard.tsx) 的默认范围与手动切换）；「团队协作体检」保留在 [TeamView](views/TeamView.tsx) 顶部入口，点击直接发起带体检上下文的普通事项；任何非讨论主责角色（含导入的领域角色设计师）均可通过 Pi 原生工具 `read_team_roles` / `propose_role` 复用同一 [RoleProposalCard](components/chat/RoleProposalCard.tsx) 确认流；[ModalDialog](primitives/ModalDialog.tsx) 统一承接「新建/编辑组织身份」「导入/导出角色能力包」「登记项目 Git 工作区」以及「文本/折叠粘贴附件预览」（[OrganizationsView](views/OrganizationsView.tsx)、[MemberPackageForms](components/team/MemberPackageForms.tsx)、[MaterialsView](views/MaterialsView.tsx)、[AttachmentPreviewModals](components/chat/AttachmentPreviewModals.tsx)），避免管理页内联展开或大段文本撑乱布局；[MemberInspectorModal](components/team/MemberInspectorModal.tsx) 承接团队卡片完整职责/Skills/Anti-Jobs 边界、Git 署名编辑与技能只读预览（[MemberCard](components/team/MemberCard.tsx) 正面保持轻量化展示作用范围标签 `平台通用`/`组织共享`/`仅我可用` 与 `···` 菜单，[TeamView](views/TeamView.tsx) 提供动态作用域筛选标签及个人私有配额计数，专注于 AI 角色管理）；业务事项进行中支持经 [MatterRosterPopover](components/chat/MatterRosterPopover.tsx) 中途请入架构师诊断并一键将新建角色加入当前事项；[MemberPackageForms](components/team/MemberPackageForms.tsx) 与 [RoleProposalCard](components/chat/RoleProposalCard.tsx) 均集成 [NewSkillsDraftSection](components/team/NewSkillsDraftSection.tsx) 与 `buildRoleScopeChoices`：按用户身份限制角色作用范围与允许的 Skill 存储位置，并在最终提交确认后才把勾选项写入磁盘；[Sidebar](components/Sidebar.tsx) 与各组织名册过滤始终保留创建者自身的 `personal` 角色。

- [BotFaceIcon](primitives/BotFaceIcon.tsx) 支持按运行阶段/心情呈现拟人化眼神与小动作。
- [ExploringStatus](components/ExploringStatus.tsx) 与 [Sidebar](components/Sidebar.tsx) 分别展示主成员及协同/旁听同事的动态头像、5 阶段标签进度及 `recentLogs`；
  点击左上角 AI 头像仅用于按该角色发起新事项，已有事项顶栏始终显示该事项真实负责人且不随左上角选择切换。
- [ExploringStatus](components/ExploringStatus.tsx)（`ProgressSnapshotCard`）消费已完成、失败与中止消息的 `metadata.progressSnapshot`：
  - 运行中的 `.exploring-feed` 保持有界高度（最多 220px）并支持向上滚动查看本轮最多 60 条完整活动轨迹（新日志自动滚底）；长命令摘要与工具详情最多展开 4 行并优雅截断；
  - [MessageFeed](components/chat/MessageFeed.tsx) 在每条含正文的用户消息下方提供「复制」、在每条 AI 回复下方提供「复制 Markdown」（通过 [clipboard.ts](clipboard.ts) 兼容非 HTTPS 局域网降级复制）；
  - 正常完成回复下方默认折叠展示「执行过程 · 角色 · 耗时 · 活动条数」，点击可就地展开回看；执行过程按来源轮次、组织及工作区关联工具事件，展示工具名、实际 Skill 读取及完成状态；警告或中止气泡下默认展开停滞阶段、耗时、协同岗位与步骤摘要。
- [ChatStage](views/ChatStage.tsx) 顶栏显示当前组织徽标、欢迎区展示 `组织` / `仓库` / `Git 真实提交者` 上下文栏，
  输入栏支持先选「所属组织」再选「仓库」（未绑仓库也可按组织发起）；每条 AI 回复显示角色头像与「旁听补充」徽章。
- 「协作成员」面板列出主责和在组成员。「AI 旁听」开关只控制协作 AI 的主动补充。点开 AI 成员可以分别设置「允许主责委托」和「旁听补充」。统一输入框用「@成员」点名同事或 AI。
- [Sidebar](components/Sidebar.tsx) 用事项关联的组织和仓库标注最近事项。右侧面板的「资料空间」展示当前事项默认空间中的文档（含修订号、提交、更新人与时间，可选关联仓库路径），不再重复平铺旧成果列表；协作内容只有右侧面板一个入口（「侧栏」开关），公告板标签支持按对话轮次筛选，并以板帖号为主编号、以「本轮第 N 次委托」为镜像记录副标签，「事件轨迹」由 [BoardEventsTab](components/chat/BoardEventsTab.tsx) 承担原抽屉的全部事件能力（含只看关键事件开关与游标翻页）；对话流中直接依据消息 `metadata.spaceDocuments` 渲染文档卡片（带 `方案`/`规格`/`决策`/`规范`/`资料` 类型徽章，「查看全文」在 [MatterDocSidePane](components/chat/MatterDocSidePane.tsx) 打开正文视图，「查看变更」直接切至顶部「变更对比」Git Diff 视图，仅 `plan` 类型最新一轮显示「确认并推进」，支持多 Tab、SSE 热更新与就地编辑提交）；待回答的人类澄清/决定在 [FloatingClarificationDock](components/chat/FloatingClarificationDock.tsx) 中吸附于输入框正上方，支持多题分页（`1/N`）、编号选项、自定义输入与跳过/提交。
- 公告板与关系图的轮次选择只列出有已归属板帖的用户轮次，并保留正在定位的轮次和归属未确认项；实时委托通过共享进度事件刷新镜像记录；运行卡片并列提供当前轮次的「查看公告板」与「查看关系图」，历史轮次保留「查看交接」。聊天流「查看交接」摘要卡根据 [轮次投影](utils/matterDelegations.ts) 汇总各轮次委派与回报，点击后在公告板中按对话轮次查看并定位对应板帖。[关系图](components/chat/DelegationGraph.tsx) 用于进行中的实时协作路径。「事项事件」保留事项级工具记录与关键事件筛选，截断的历史工具 JSON 由 [matterStream.ts](utils/matterStream.ts) 解析。
- [ComposerDock](components/chat/ComposerDock.tsx) 的组织与仓库 Select 组成左侧作用域控件组，「+ 新事项」独立靠右；Select 使用 `!w-auto` 覆盖原语默认 `w-full`，桌面端保持同一行，窄屏允许自然换行且不产生横向溢出。

[ComposerDock](components/chat/ComposerDock.tsx) 在「开始新事项 / 已有事项空闲 / 角色架构师 / 执行中」统一使用同一 `.composer-card` 结构：运行中在卡片顶部显示含阶段徽标、实时耗时和「停止执行」的 `.composer-run-banner`；顶部栏保留组织、仓库与新事项操作；工具栏仅保留单一 `+` 按钮用于同时上传图片（最多 6 张，支持缩放与灯箱预览）和 UTF-8 文本/代码文件（最多 6 个、单文件 `<= 512KB`），并支持拖拽与 `Ctrl/Cmd+V` 粘贴截图；粘贴超过 600 字符或 10 行的大段纯文本自动折叠为附件胶囊，发送前后均可经 [ModalDialog](primitives/ModalDialog.tsx) 弹层查看完整内容（草稿状态支持「放回输入框」展开编辑），输入区随单行紧凑默认与多行自动增高平滑过渡（显示行数与发送快捷键提示）；[MarkdownView](MarkdownView.tsx) 配合 [markdown.css](styles/markdown.css) 支持单元格与行内代码自然换行与两列表格首列保底宽度，避免窄列单字竖排挤压。

## 组织身份、团队记忆与成果阅读

- [TeamView](views/TeamView.tsx)、[OrganizationsView](views/OrganizationsView.tsx) 与 [MaterialsView](views/MaterialsView.tsx) 覆盖多组织团队协同与项目接入边界：
  - 任何已启用账号可在配额内自建组织，在组织卡片内管理人类成员角色（`org_owner` / `org_admin` / `org_member` / `org_viewer`）、生成 `orginv_` 邀请链接、通过邀请码加入其他组织，以及在「AI 角色」与「编辑组织身份」中切换本组织是否启用 AI 角色独立 Git Author 署名（默认关闭，提交直接沿用目标仓库目录自身的 Git `user.name` / `user.email`）、勾选启用的 AI 角色、指定组织主联系人并为已启用角色单独覆写本组织的 `gitNameOverride` / `gitEmailOverride`（[Sidebar](components/Sidebar.tsx)、[ChatStage](views/ChatStage.tsx) 与 [MatterInitiationPanel](components/chat/MatterInitiationPanel.tsx) 同步按当前组织有效 AI 名册及组织主联系人过滤/预设，[TeamView](views/TeamView.tsx) 顶部另提供按组织或全局直达的主联系人切换栏并投影组织级名称与 Git 覆盖，[MemberInspectorModal](components/team/MemberInspectorModal.tsx) 如实提示当前默认仓库提交或角色署名启用状态）。
  - [useAuthSession](hooks/useAuthSession.ts)、[AuthGateView](views/AuthGateView.tsx) 与 [Sidebar](components/Sidebar.tsx) 区分 `loopback`（本机免密态显示「切换账号」）与 `session`（账号会话显示「退出登录」）；携带 `?invite=orginv_...` 访问时若当前浏览器尚未登录则默认展开含邀请组织提示的「注册账号」表单，若已登录则弹出确认弹窗由用户选择以当前账号加入或「退出并注册新成员」（不静默自动消耗同浏览器旧会话的邀请次数）。
  - [MaterialsView](views/MaterialsView.tsx) 登记仓库支持切换「从 Git 地址克隆到组织主目录（`cloned`）」与受平台策略控制的「指定服务器本地目录（`local`）」，并可配置仓库可见范围（`org` / `restricted` 授权成员）。登记及添加挂载目录时可通过 [ServerDirectoryPicker](components/ServerDirectoryPicker.tsx) 浏览服务端目录，也可手动输入路径。
  - [MatterInitiationPanel](components/chat/MatterInitiationPanel.tsx) 支持设置新建事项范围（`org` 组织可见 / `private` 仅发起人与指定人类成员）与选择组织人类同事；已授权的 `org_member` 可直接向 AI 派发任务。
  - [ComposerDock](components/chat/ComposerDock.tsx) 对团队版非超管账号隐藏「不归属组织」。[useMatterActions](hooks/useMatterActions.ts) 在普通新建事项和 Role Architect 对话中提交用户所选或默认可用组织。Role Architect 对话隐藏仓库选择，组织归属由服务端复核。
  - 支持默认组织徽标与「设为默认」切换、组织创建/编辑、新仓库默认选定默认组织（可选独立无组织）、
    仓库 `Git Committer` 真实用户展示、成员 `Git Author（角色）` vs `Git Committer（真实用户）` 与三层记忆筛选；
    经验表单与卡片亦优先预选默认组织。
- [DeliverablesView](views/DeliverablesView.tsx) 在 `#/deliverables` 显示资料空间。文档可编辑、查看 Git 版本与提交差异，并对具体提交记录反馈。

从仓库根运行 `npm run check`、`npm run build:web`。
路由和 HTTP/SSE 行为覆盖在 [服务测试](../../../test/phase3-server.test.ts)，该文件依赖已构建网页；视觉与交互效果仍需查看运行页面。更多构建和启动说明见[上层入口](../README.md)。

设置页的调用隔离策略收敛为三项：业务岗位执行（覆盖主责/委托/旁听/独立验收/事项内角色架构师，如实反映本机个人继承与团队 `--no-extensions` + 租户 `--skill` 边界及信任四步 `tool_call` 门禁）、无状态结构化决策（`decision`）和仅只读工具的独立角色架构师弹窗（`architect-aux`，`read, grep, find, ls`）；其中「团队协作体检」使用独立角色架构师调用，由宿主汇总可见团队证据供模型分析。Pi 以服务账号运行，不是操作系统沙箱。
