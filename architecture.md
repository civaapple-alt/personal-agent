# Personal Agent — 架构决策与边界

Personal Agent（PA）是以本机 **Pi RPC 子进程**为唯一执行引擎的跨项目 AI 协作工作台。本文只记录代码、类型与 `npm run check` 无法自动表达的**顶层取舍与明确非目标**（上限 120 行，由 `npm run check:agent-text` 强制执行）。

- 领域对象见 [领域模型](docs/reference/domain-model.md)；执行主链路见 [运行与协作参考](docs/reference/runtime-collaboration.md)；Pi 适配与移除门禁见 [pi-compatibility.md](pi-compatibility.md)。

## 核心架构决策（为什么这么选，放弃了什么）

1. **Pi RPC 子进程而非进程内嵌**
   - **决策**：所有会话通过 `pi --mode rpc` 子进程驱动，隔离 `cwd`、环境变量与单次崩溃，并允许不同子代理绑定异构模型并发运行。
   - **放弃**：更低的进程启动延迟与直接调用 Pi 内部私有 API 的便利。
2. **单轨统一引擎（`UnifiedChatRuntime`）+ 星型事件总线**
   - **决策**：个人对话与 Project 多专家协作共享同一套执行引擎；`project_events` 仅允许 `subagent -> main` 单向投递，禁止子代理互连与递归派工；Main 运行中不接受纠偏（返回 409），仅 Project 子代理 Tab 支持 `steer`。
   - **放弃**：子代理间点对点网状编排与运行中动态改写 Main 指令。
3. **SQLite 元数据 + 无 Git 目录隔离空间（Spaces）**
   - **决策**：关系型元数据存 `.data/personal-agent.db`（`node:sqlite`）；文档与产物以普通文件目录存 `.data/spaces/`，按 `ownerDir` 隔离写、同项目全员读；Pi 会话历史由 Pi 原生管理，三者不双写。
   - **放弃**：早期的 Git 资料空间（规避并发写锁与合并冲突复杂度）。
4. **同仓写串行优先于强制 Worktree**
   - **决策**：同仓写入型任务经内存 `WorkspaceWriteQueue`（按 `realpath` 归一化）串行，异仓与只读并行，保留轻量单仓体验并兼容非 Git 目录。
   - **放弃**：默认给每个子代理创建独立 Git worktree（后台命令不持写锁，外部进程不受队列约束）。
5. **便携 Pi 扩展 vs PA 双半边扩展分层**
   - **决策**：可脱离 PA 用于原生 `pi` 的能力放 `pi-extensions/*`（零 `@pa/*` 依赖，`npm run check:pi-packages` 独立验证）；依赖宿主状态/UI 卡片的能力放 `pa-extensions/*`（严格拆 `./server` 与 `./web`）。
   - **边界**：三环依赖与 5 条 Pi 契约红线由 `check:boundaries` 与 `check:pi-contract` 静态强制，不在本文复述。
6. **Hydrate-then-SSE 状态归服务端**
   - **决策**：首屏经 `/api/bootstrap` 拉取权威快照，再订阅 `/api/events` SSE 增量更新；浏览器仅持有视图态、未发送草稿与本地面板布局。

## 明确非目标（Non-goals）

- **不自造第二套 Agent 运行时或宿主侧提示词拼装循环**：模型调用、压缩、工具循环归 `pi`。
- **不内置代码编辑器或 PTY 终端**：不取代 VS Code 或本机终端。
- **不构成操作系统级强沙箱**：Pi 及其工具以服务进程所在系统账号权限运行；应用层工具白名单与组织 ACL 不提供 OS 级隔离（见 [SECURITY.md](SECURITY.md)）。
- **不做脱离人工监督的后台常驻自治循环**：以人在回路的协作与显式审批（`DialogBroker`）为前提。
