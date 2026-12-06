# Personal Agent 开发导航

Personal Agent（PA）是以本机 **Pi RPC 子进程** 为唯一执行引擎的跨项目 AI 协作工作台，采用**三环硬边界多包架构**（`packages/contracts`、`packages/server`、`apps/web` + 薄入口 `apps/cli`）与**双半边扩展体系**（`pi-extensions/*` + `pa-extensions/*`），坚持“喂养而不自造（Influence by feeding, never by assembling）”并直接复用原生 Pi 生态。

## 按需阅读（Spec-first）

不要每次通读全部历史文档；按当前任务触及的边界比例阅读所属规范：

行为或边界变更先定位所属 Spec，再按需阅读父节点和依赖；修改边界时同步 Spec 并校验。可使用 [跨 Agent 的 Spec 导航与 CLI](pi-extensions/spec-graph/README.md#跨-agent-的-spec-导航)，工具不可用时直接读文件并用 `rg` 搜索。普通问答与不改变行为的小改动保持轻量。Spec 与代码不一致时先核对现状并说明。

- 产品目标、原则、当前能力与非目标：[goal-and-requirements.md](goal-and-requirements.md)
- 顶层架构、技术栈总表与三环依赖规则：[architecture.md](architecture.md)
- Pi RPC / CLI / 扩展钩子适配与移除门禁：[pi-compatibility.md](pi-compatibility.md)
- 修改模块边界、公开面或不变量前，先读对应分形 `SPEC.md`，改边界时同步更新：

| 任务 | 从这里开始 |
| --- | --- |
| 核心业务对象与执行流程 | [领域模型](docs/reference/domain-model.md)、[运行与协作参考](docs/reference/runtime-collaboration.md) |
| 后端引擎与跨模块改动 | [packages/server/SPEC.md](packages/server/SPEC.md)（含 `orchestrator`/`storage`/`server`/`rpc`/`extensions` 子 `SPEC.md`）、[packages/pi-rpc/SPEC.md](packages/pi-rpc/SPEC.md) |
| 共享 Wire 契约与扩展 SDK | [packages/contracts/SPEC.md](packages/contracts/SPEC.md)、[packages/extension-api/SPEC.md](packages/extension-api/SPEC.md)、[packages/extension-sdk/SPEC.md](packages/extension-sdk/SPEC.md) |
| 网页工作台交互与展示 | [apps/web/SPEC.md](apps/web/SPEC.md)、[UI 设计系统与组件规范](docs/reference/ui-design-system.md) |
| CLI 薄启动器 | [apps/cli/SPEC.md](apps/cli/SPEC.md) |
| 宿主扩展与便携 Pi 扩展 | [pa-extensions/SPEC.md](pa-extensions/SPEC.md)、[pi-extensions/SPEC.md](pi-extensions/SPEC.md) |
| 测试、脚本或实机验证 | [test/README.md](test/README.md)、[e2e/README.md](e2e/README.md)、[scripts/README.md](scripts/README.md)、[demo](packages/server/src/demo/README.md) |
| 文档分类、开发与安全边界 | [docs/README.md](docs/README.md)、[开发指南](docs/guides/development.md)、[贡献指南](CONTRIBUTING.md)、[安全说明](SECURITY.md) |
| 复盘对话、协作异常与 PA 架构 | [对话与架构复盘 Skill](.agents/skills/pa-matter-retrospective/SKILL.md) |

## 开发与验证

命令均在仓库根运行，脚本定义以 [package.json](package.json) 为准；提交标题与正文遵循 [Git 提交规范](CONTRIBUTING.md#git-提交规范)。

- `npm install` 安装依赖并链接工作区包；`npm run start:web` 启动本机个人工作台（默认 `.data/`）；`npm run start:team:sandbox` 在临时目录启动预置多组织、全角色与带 Git 版本资料空间的隔离团队沙盒（`PA_REQUIRE_AUTH=1`，默认端口 `4399`，账号表见 [开发指南](docs/guides/development.md#团队版一键验证沙盒)）。
- 日常开发先按受影响行为选择测试，可用 `npm run verify:recommend` 获取只读建议；提交前运行 `npm run check`（含 `lint`、`typecheck`、`check:boundaries`、`check:css`、`check:sizes`、`check:pi-contract`）、`npm run build` 与 `npm test`。
- `npm run check:startup` 需要已有构建，使用临时数据库验证源码入口（`apps/cli/src/main.ts`）和预构建入口（`apps/cli/dist/main.js`），不调用真实模型。
- 文档改动运行 `npm run check:docs`（校验相对链接、锚点、脚本引用、根导航可达性、Spec 图完整性与活文档防漂移词表）。
- `npm run demo:rpc` 与 `npm run demo:unified` 会调用本机 Pi 与真实模型（见 [demo 说明](packages/server/src/demo/README.md)），不能把离线 fixture 通过当作真实模型能力证明。

## 顺着 Pi 纹理生长

设计、实现与审查新功能时，优先复用 Pi 原生机制而非在宿主另造平行抽象：

- **严守 Pi 底层契约（`npm run check:pi-contract` 全仓 0 豁免）**：尊重 `disable-model-invocation: true`，通过 Pi `get_commands` 向用户暴露 `/skill:*` 而不正则抓取 `<available_skills>`；按需精确传 `--tools`，禁止 `--tools *` 或 `setActiveTools(getAllTools())` 覆写启动白名单；禁止在 `before_agent_start` 动态拼接 `Active tools:` 破坏 Prompt Cache；禁止拦截或改写用户开头的 `/` 原生斜杠命令；不通过超长环境变量传递大段上下文。
- **优先用 Pi 原语**：持久上下文走 `--session` 与 `session_compact`（不靠宿主手工拼 `transcript`）；可复用流程/脚本走磁盘标准 `SKILL.md` + `scripts/*` + `--skill` 发现（不另建数据库经验表）；运行时门禁与人机确认走 `tool_call` hook 与 `ctx.ui` / `DialogBroker`（不靠提示词声明替代实际约束）。
- **静态边界靠 CLI flags，不粗暴阉割宿主机生态**：通过 `--offline` / `--no-extensions` / `--approve` / `--skill` / `--tools` 控制边界；按 `PA_LOCAL_PI_RESOURCES` 三态区分个人本机继承与多租户团队隔离。
- **适配必须入账**：新增任何对 Pi 行为的宿主侧适配，必须同步登记到 [pi-compatibility.md](pi-compatibility.md) 并写明移除门禁。
- **展示与真实运行参数对齐**：`runtime-info`、Spec 文档和 Web 面板必须直接反映实际传给 Pi 的 flags、hooks 与作用域边界，删除旧能力时同步清理残留展示与类型。
- **真机纹理用真实 Pi 验证**：涉及 Skill 发现、`tool_call` 拦截、会话压缩续接或扩展装配的改动，除离线测试外还应按需跑 `npm run demo:rpc` / `npm run demo:unified`。

## 改动边界

先查看 Git 状态，保留用户和其他工具的改动。用户授权范围内的实现与必要优化直接推进；未经明确授权不推送远端或发送外部消息。

验证读写变更、多账号切换或权限边界时使用临时工作区、数据库、会话或 `npm run start:team:sandbox`，保护 `.data/`、已登记业务仓库及本地未入库的 `.notes/`；仅做只读展示排查时可直接复用 `.data/`。源码和可分享定义中不加入私有工作背景、会话内容或密钥。Pi 本机权限不构成沙箱。

会话范围、Board 并发写串行、独立审验与组织/工作区 ACL 均由服务端与编排模块强制执行；修改前沿 `SPEC.md` 找到拥有该规则的源码，避免用提示词声明替代实际能力。同步受影响的 `SPEC.md` 与 `CHANGELOG.md`，报告验证范围和保留限制。

## 跨 Agent 工作流

主 Agent 的新任务按 [工作流路由](pa-extensions/workflow/skills/pa-choosing-a-workflow/SKILL.md) 选择；撰写/修订本仓库编号提案或推进指定阶段时，改用仓库本地的 [proposal-design](.agents/skills/proposal-design/SKILL.md) / [proposal-scoped-execution](.agents/skills/proposal-scoped-execution/SKILL.md)，阶段内每次代码改动仍经 brainstorming 建 task-spec；普通问答和只读检查直接处理；子代理按其委派和权限工作，不强制进入主 Agent 的路由。先判断是否存在代码工作区，再判断 `spec_*` 工具是否可用。Codex 项目 Skills 位于 `.agents/skills/`，指向工作流的唯一正文；Pi 可使用原有宿主装配或显式 `--skill`，具体发现、退路与宿主限制见 [跨 Agent 工作流矩阵](docs/reference/cross-agent-workflows.md)。
