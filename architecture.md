---
id: architecture
type: architecture-design
status: active
title: Personal Agent — 顶层架构、技术栈与三环边界
parent: goal-and-requirements
covers: [three-ring-architecture, tech-stack, dual-half-extensions, pi-rpc-subprocess, unified-runtime, hydrate-then-sse, boundaries]
tags: [architecture, boundaries]
---

## 驱动与定位

Personal Agent 采用**三环硬边界多包架构**与**双半边扩展体系**，通过本机 **Pi RPC 子进程** 驱动会话执行。客户端是独立构建的 React SPA，与引擎宿主仅通过 `@pa/contracts` 声明的 HTTP + SSE 契约耦合。

产品目标与核心原则见 [goal-and-requirements.md](goal-and-requirements.md)；核心业务对象见 [领域模型](docs/reference/domain-model.md)；三条执行主链路见 [运行与协作参考](docs/reference/runtime-collaboration.md)；Pi 协议与版本适配见 [pi-compatibility.md](pi-compatibility.md)。

## 技术栈总表

| 层次 | 选型 | 说明 |
| --- | --- | --- |
| **运行时与包管理** | Node.js `>=22.19.0`、npm workspaces、原生 TypeScript（strip-only） | 服务端直接运行 `.ts` 源码，预构建产物由 `esbuild` 打包至 `apps/cli/dist/main.js` |
| **持久化存储** | Node 内置 `node:sqlite`（`DatabaseSync`，`user_version = 1001`）+ 普通文件目录 | SQLite 承载 15 张基础设施表 + 12 张统一引擎表（含 `project_events` / `project_event_offsets`，共 27 张）；`.data/spaces/` 按目录所有权隔离存储正文与产物 |
| **服务端与契约** | Hono（HTTP + SSE）、Valibot（`@pa/contracts/schemas` 运行时校验） | 全部 Wire DTO 与 Schema 归 `@pa/contracts`，零 Node/DOM 依赖 |
| **Agent 执行引擎** | 本机 Pi CLI（`--mode rpc` 子进程）+ `@pa/pi-rpc` | 进程隔离、原生 `--session` / `--skill` / `--tools` / `--offline` / `--approve` 契约 |
| **前端工作台** | React 19、Tailwind CSS v4、Zustand、TanStack Query、`esbuild` | 构建输出至 `apps/web/dist/`，由宿主静态托管或独立部署 |
| **代码质量与测试** | Biome（Lint/Format）、TypeScript 7 (`tsc --noEmit`)、`node:test`、Playwright | 叠加边界门禁（`check:boundaries`）、Pi 契约门禁（`check:pi-contract`）、便携包门禁（`check:pi-packages`）、CSS/规模/文档门禁 |

## 三环拓扑与依赖规则

```text
apps/cli                薄启动器（调用 @pa/server/boot，打包 apps/cli/dist/main.js）
  └─▶ packages/server

apps/web                UI Client 环（React 19 SPA）
  └─▶ packages/contracts, packages/extension-api/web, packages/extension-sdk/web, pa-extensions/*/web
  ✕ 严禁依赖 packages/server、packages/pi-rpc、node:*

packages/server         Engine Host 环（UnifiedChatRuntime、SQLite 轻总线与无 Git 空间、Hono HTTP/SSE、ACL）
  └─▶ packages/contracts, packages/pi-rpc, packages/extension-api/server, pa-extensions/*/server

packages/contracts      Typed Wire 环（纯 DTO + Valibot 运行时 Schema）
  └─▶ 无其他 @pa/* 依赖，无 node:* / react

packages/pi-rpc         纯 Pi RPC 子进程原语底座（进程管理、JSONL 协议、DialogBroker 桥接）
  └─▶ packages/contracts（仅类型/契约），零业务/数据库耦合

packages/extension-api  内部扩展全量契约（严格拆分 ./server 与 ./web，互不可见）
packages/extension-sdk  对外精选扩展 SDK（隐藏宿主保留字段，严格拆分 ./server 与 ./web）

pa-extensions/*         PA 宿主双半边扩展（./server + ./web + ./pi + skills/，共 8 个）
pi-extensions/*         便携纯 Pi 扩展（./index.ts + skills/，共 5 个功能扩展 + shared）
```

以上所有依赖边均由 `scripts/check-module-boundaries.mjs`（`npm run check:boundaries`）在提交与 CI 中静态强制执行，不是口头约定。

## 核心架构决策

1. **Pi RPC 子进程而非进程内嵌**：PA 服务于多项目、多人团队与跨模型 `UnifiedBoard` 并发场景。子进程模式天然隔离单个会话的崩溃、环境变量与工作目录（`cwd`），允许不同专家分身绑定不同模型/供应商并行运行，同时不把宿主绑定到单一 Pi 内部私有 API。
2. **单轨统一引擎与 SQLite 轻总线（`UnifiedChatRuntime`）**：所有对话统一经 `orchestrator/unified/*` 驱动，不再维护平行编排轨。单会话直做与多专家异步派工共享同一套 `pi-rpc-executor`、`project-event-bus`（严格星型路由）、`subagent-scheduler`（单实例 FIFO）、`workspace-write-queue` 与 `review-evidence` 机制。
3. **双半边扩展 + 便携 Pi 扩展分层**：
   - 可脱离 PA 独立用于原生 `pi` 的能力放 `pi-extensions/*`（`ask-user-question`、`next-steps`、`visualize`、`unified-board`、`spec-graph` + `shared`），严禁依赖 `@pa/*` 或 PA 宿主表结构，并由 `npm run check:pi-packages` 在隔离环境经原生 `pi` 实测独立加载；
   - 需要与 PA 宿主状态（Space、Skill 信任策略、工作流路由、对话 UI 卡片、审批桥）联动的扩展放 `pa-extensions/*`，严格分离 `./server` 与 `./web` 两半边，由宿主单一注册表装配。
4. **Pi 底层契约零豁免门禁（`check:pi-contract`）**：`scripts/check-pi-contract.mjs` 全仓 0 豁免强制五条红线——禁止 `--tools *`、禁止 `setActiveTools(getAllTools())` 覆写启动白名单、禁止在 `before_agent_start` 拼接动态 `Active tools:` 破坏 Prompt Cache、禁止正则解析 `<available_skills>` 绕过 `disable-model-invocation: true`、禁止拦截改写用户开头的 `/` 原生命令。
5. **SQLite 元数据 + 无 Git 目录隔离空间双存储**：关系型元数据（组织、用户、项目、对话、专家画像、事件总线日志与位点、运行记录、验收证据、空间索引与信任策略）存 `.data/personal-agent.db`；资料空间文档与产物以普通文件目录存 `.data/spaces/`（按 Agent 目录隔离写、同项目全员读，强制 canonical 路径与 symlink 拒绝）；Pi 会话历史存 `.data/pi-sessions/`（或 Pi 原生目录），三者边界清晰不双写。
6. **Hydrate-then-SSE 状态同步**：前端首屏通过 `/api/bootstrap` 及领域 REST 接口拉取权威快照，再订阅 `/api/events` SSE 增量更新；领域状态归服务端，浏览器仅持有视图态、草稿与本地面板布局。
7. **资源发现三态与信任隔离**：通过 `PA_LOCAL_PI_RESOURCES`（`auto` / `always` / `never`）区分本机个人模式（默认继承 `~/.pi` 与 `~/.agents`）与多租户团队模式（默认隔离宿主机个人资源），业务工作区按 Pi 原生信任策略控制 `--approve`。
8. **分形 Spec 图谱与无状态纯 Skill 工作流**：`pi-extensions/spec-graph/core` 以零外部运行时依赖提供文件系统派生读索引，同时供 Agent 工具、宿主只读 `Specs` API 与 `check-docs.mjs` 复用，避免多套解析器漂移；右侧 `Specs` 面板保持纯只读零磁盘写路由以彻底规避并发写竞争；`pa-extensions/workflow` 采用无运行时状态机的纯 Skill 三角色体系，3 行 `pa-workflow` 命名段仅对 `role === "main"` 注入，绝不注入 `subagent` 以防 Board 子代理被路由劫持。

## 模块规范导航

各子环与模块的详细职责、公开面及内部依赖见对应分形 `SPEC.md`：

- Wire 与底层原语：[packages/contracts/SPEC.md](packages/contracts/SPEC.md)、[packages/pi-rpc/SPEC.md](packages/pi-rpc/SPEC.md)、[packages/extension-api/SPEC.md](packages/extension-api/SPEC.md)、[packages/extension-sdk/SPEC.md](packages/extension-sdk/SPEC.md)
- Engine Host：[packages/server/SPEC.md](packages/server/SPEC.md)（含 `orchestrator`、`storage`、`server`、`rpc`、`extensions` 子规范）
- 启动器与前端：[apps/cli/SPEC.md](apps/cli/SPEC.md)、[apps/web/SPEC.md](apps/web/SPEC.md)
- 扩展体系：[pa-extensions/SPEC.md](pa-extensions/SPEC.md)、[pi-extensions/SPEC.md](pi-extensions/SPEC.md)
