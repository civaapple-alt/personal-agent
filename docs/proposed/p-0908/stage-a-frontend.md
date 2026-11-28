# P-0908 阶段 A：前端状态与数据层解耦

| 字段 | 值 |
| --- | --- |
| 状态 | 已完成 |
| 最近更新 | 2026-11-29 |
| 目标版本 | 0.10.x |

返回 [P-0908 总览](README.md)。

## 2. 阶段 A（P1）：前端状态与数据层解耦

### 2.1 当前问题与示例

1. **状态过载与透传深**：[App.tsx](../../../apps/web/src/App.tsx) 作为根壳同时管理会话、侧栏筛选、草稿、弹窗、SSE 进度与各面板刷新（26 个 `useState`），并通过 [AppStageRouter.tsx](../../../apps/web/src/views/AppStageRouter.tsx) 向 [ChatStage.tsx](../../../apps/web/src/views/ChatStage.tsx) 透传 95 条 props。新增跨页面动作往往要连续修改 4–5 个组件签名。
2. **数据请求与缓存散落**：`bootstrap`、事项详情、工作区、空间文档、看板状态由多个 hooks 各自维护 `loading`/`error`/本地状态，SSE 事件回流时容易出现局部状态分叉或整树重渲染。

### 2.2 落地与演进方案（`3 + 1` 分层：URL + TanStack Query + Zustand UI/实时态）

- **阶段 A-1 · UI 与实时域 Zustand Stores（已落地）**（置于 [apps/web/src/stores/index.ts](../../../apps/web/src/stores/index.ts)，单向依赖约束由 [check-module-boundaries.mjs](../../../scripts/check-module-boundaries.mjs) 强制校验，`stores/` 禁止反向依赖组件/视图/hooks/queries，`api/`、`utils/`、`primitives/` 禁止依赖 `stores/`）：
  - `useWorkbenchStore`（[workbenchStore.ts](../../../apps/web/src/stores/workbenchStore.ts)）：当前路由与子页签、侧栏搜索/折叠、全局通知横幅、删除/归档确认弹窗开关及本地偏好持久化（[storage.ts](../../../apps/web/src/utils/storage.ts)）；
  - `useSessionStore`（[sessionStore.ts](../../../apps/web/src/stores/sessionStore.ts)）：bootstrap、认证态、组织列表、当前选中组织/工作区与视图加载开关；
  - `useMatterRuntimeStore`（[matterRuntimeStore.ts](../../../apps/web/src/stores/matterRuntimeStore.ts)）：事项列表/详情、`progressByMatter`、`progressStartedAt`、`streamingDelta` 与活跃 run 快照；
  - 保留 `ElapsedTimer` 叶子组件独立每秒计时的性能边界，并通过细粒度 selector 隔离订阅范围（`streamingDelta` 仅由 `AppStageRouter` / `ChatStage` 消费，不回灌 `App.tsx` 或 `Sidebar.tsx`）。
- **阶段 A-2 · 查询型页面收口 TanStack Query（已落地）**（置于 [apps/web/src/queries/index.ts](../../../apps/web/src/queries/index.ts)，由 [queryClient.ts](../../../apps/web/src/queries/queryClient.ts) 与分层 [queryKeys.ts](../../../apps/web/src/queries/queryKeys.ts) 统一管理，`queries/` 同受单向依赖门禁保护）：
  - 覆盖外围与面板类请求-响应接口：管理台与运行底座（[useWorkbenchPanels.ts](../../../apps/web/src/hooks/useWorkbenchPanels.ts)）、资料空间列表/文档/Git 提交详情（[SpacePages.tsx](../../../apps/web/src/views/SpacePages.tsx)）、工作区目录规则与关联文档（[WorkspaceDetailPanel.tsx](../../../apps/web/src/components/WorkspaceDetailPanel.tsx)）、团队成员 Skill 详情预览（[MemberInspectorModal.tsx](../../../apps/web/src/components/team/MemberInspectorModal.tsx)）、组织邀请列表（[OrganizationDetailPanel.tsx](../../../apps/web/src/components/OrganizationDetailPanel.tsx)）；
  - 同步拆除 [SpacePages.tsx](../../../apps/web/src/views/SpacePages.tsx) 内重复创建的第二条 `EventSource`，改为由全局单一 SSE 通道 [useMatterEventSync](../../../apps/web/src/hooks/useMatterEventSync.ts) 统一按事件域调用 `workbenchQueryClient.invalidateQueries`（覆盖 `space_updated` / `space_page_updated` / `matter_settled` / `workspace_updated` / `team_updated` / `organization_updated` 与断线重连兜底失效）；登出/吊销会话时由 `clearPanels()` 清空 Query 缓存，避免跨账号残留。

#### 2.2.1 前端 `3 + 1` 状态分层决策与选型依据

针对 Agent 实时工作台特性，PA 前端收敛为如下四层明确归属，避免把“请求缓存”写回 Zustand、也避免把“逐 token 推流”硬塞进 Query：

| 状态层级 | 负责工具 | PA 覆盖范围 | 选型与边界说明 |
| --- | --- | --- | --- |
| **1. URL 与导航状态** | 现有 [hashRouter.ts](../../../apps/web/src/hashRouter.ts) | 顶层视图路由、`matterId`、`pageId`、子页签等深链 | PA 是 CLI 托管静态 Hash SPA，路由层级浅、无 SSR/嵌套 loader 需求；维持零构建 codegen 轻量 Hash 路由，**暂不引入 TanStack Router** |
| **2. 服务端请求-响应缓存** | `@tanstack/react-query`（[queries/](../../../apps/web/src/queries/index.ts)） | `spaces`、`workspaces`、`team`、`organizations`、`admin`、`settings` 等查询型页面 | 统一承担 loading/error、竞态取消、跨面板共享缓存与 mutation/SSE 后按域 `invalidateQueries`，禁止再手写 `useState + useEffect + cancelled` 样板 |
| **3. 纯前端全局 UI 状态** | **Zustand**（[workbenchStore.ts](../../../apps/web/src/stores/workbenchStore.ts)） | 侧栏折叠/搜索、全局横幅队列、确认弹窗、本地偏好 | 相比 RTK 无 Action/Slice 样板税，相比 React Context 无全子树重渲染问题，相比 Jotai 更适合跨域工作台布局状态 |
| **+1. Agent 高频 SSE 实时运行态** | **Zustand**（[matterRuntimeStore.ts](../../../apps/web/src/stores/matterRuntimeStore.ts)） | `streamingDelta`（逐 token 增量）、`progressByMatter`、`progressStartedAt`、`activeRuns` | Agent 流式推送频率远高于普通 CRUD 轮询，不宜交由 TanStack Query 管理；通过 Zustand selector 隔离到 `AppStageRouter` / `ChatStage` 叶子层消费 |

### 2.3 迁移与验收策略

1. **阶段 A-1 落地结果**：已完成 `useWorkbenchStore`、`useSessionStore`、`useMatterRuntimeStore` 三域剥离，`App.tsx` 从 `821` 行 / `26` 个 `useState` / `95` 处 JSX prop 绑定收敛为 `698` 行 / `0` `useState` / `51` 处 JSX prop 绑定，`SidebarProps` 由 `23` 项收口为 `11` 项，`WorkbenchBanners` 归零 props；[web-stores.test.ts](../../../test/web-stores.test.ts) 通过。
2. **阶段 A-2 落地结果**：已落地 [apps/web/src/queries/](../../../apps/web/src/queries/index.ts)、SSE 单通道域失效、`spaces` / `workspaces` / `team` / `organizations` / `admin` / `settings` 六类查询视图与面板迁移、拆除 `SpacePages` 重复 `EventSource`，并补齐 [web-queries.test.ts](../../../test/web-queries.test.ts) 与 `queries/` 单向边界门禁；`npm run check`、`npm run build`、`npm test`、`npm run check:startup`、`npm run check:docs` 与 `npm run e2e` 全通过。
3. **后续按需精细化（暂不强制）**：若 `bootstrap` / 事项详情本身也出现多套局部缓存协调诉求，再评估是否进一步从 Store 下沉到 Query；Board 局部面板高频 SSE 仍维持现有增量通道。
