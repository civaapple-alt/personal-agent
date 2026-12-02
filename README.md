# Personal Agent

Personal Agent（PA）是一套可自部署的**跨项目 AI 协作工作台**。它以本机 **Pi RPC 子进程** 为唯一执行引擎，让你日常用一条干净的持久会话直连干活，遇到复杂任务时按需拉起多个 `AgentProfile` 专家分身并行协作并做跨模型独立验收，把正式方案沉淀到独立 Git 资料空间（Spaces），把跑通的方法沉淀为受四步信任治理的原生 Pi Skills。

产品定位、核心原则与边界见 [goal-and-requirements.md](goal-and-requirements.md)；顶层架构、技术栈总表与三环硬边界见 [architecture.md](architecture.md)。

## 快速开始

从源码启动本机个人工作台（默认 `PA_LOCAL_PI_RESOURCES=auto`，自动构建前端并继承本机 `~/.pi`、`~/.agents` 与 `pi install` 已装包）：

```bash
git clone https://github.com/civaapple-alt/personal-agent.git
cd personal-agent
npm ci
npm run start:web
```

启动后打开 `http://127.0.0.1:4310`（本机回环免登录；运行数据默认写入 `.data/`）。

| 你的目标 | 从这里开始 |
| --- | --- |
| 在本机首次试用 | 按 [安装与首次运行](docs/tutorials/getting-started.md) 启动，或从 [GitHub Releases](https://github.com/civaapple-alt/personal-agent/releases/tag/v0.10.3) 下载 `personal-agent-0.10.3-prebuilt.tar.gz` |
| 在服务器上为团队部署 | 按 [团队部署与管理指南](docs/guides/team-administration.md) 开启账号认证（`PA_REQUIRE_AUTH=1`）、组织 RBAC 与工作区授权 |
| 日常在工作台协作与交付 | 按 [工作台使用指南](docs/guides/user-guide.md) 了解 Project / Chat / Board 协作、Git Spaces 与技能信任 |
| 修改源码或贡献文档 | 先读 [AGENTS.md](AGENTS.md) 与 [开发指南](docs/guides/development.md)，提 PR 前查阅 [贡献指南](CONTRIBUTING.md) |

运行环境要求 **Node.js `>=22.19.0`** 与 Git；执行 AI 任务需在运行工作台的机器上安装 [Pi CLI](https://pi.dev/) 并配置模型认证。

## 核心使用路径

```text
1. 新建 Project（绑定一个或多个本地/托管 Git 工作区）
       ↓
2. 发起 Chat（持久 Pi RPC 会话直连探索、编码或方案梳理）
       ↓
3. 按需触发 UnifiedBoard（从 AgentProfile 派生专家分身并行协作 + 跨模型独立 ReviewEvidence）
       ↓
4. 资产复利（正式方案存入 Git Spaces 留存 Commit/Diff/Feedback；成熟流程经 propose_skill + 四步信任沉淀）
```

## 技术栈速览

- **后端与存储**：Node.js `>=22.19.0`（原生 `node:sqlite` + Strip-Only TypeScript）、Hono、Valibot、`@pa/pi-rpc`、原生 Git CLI
- **前端工作台**：React 19、Tailwind CSS v4、Zustand、TanStack Query、`esbuild`
- **质量门禁**：Biome、TypeScript 7、Playwright、三环边界门禁（`check:boundaries`）、Pi 契约门禁（`check:pi-contract`）、Spec 图与防漂移门禁（`check:docs`）

## 当前能力与边界

- **单轨统一引擎**：`UnifiedChatRuntime` 统一承载单会话直做、按需 `unified-board` 多专家协同（`board-scheduler` + `workspace-write-queue` 同仓写串行）、跨模型独立审验（`ReviewEvidence`）与 `DialogBroker` 人机确认。
- **团队与安全边界**：支持账号审核、多组织 RBAC、工作区授权与独立 Git 资料空间。Pi 及其工具以服务进程所在系统账号权限运行，应用层工具白名单不构成操作系统级沙箱；接入真实仓库或对团队开放前请先阅读 [安全说明](SECURITY.md)。
- **明确非目标**：不另建第二套 Agent 运行时，不内置代码编辑器或 PTY 终端；操作系统级沙箱、长期无人值守后台自治与公开人才市场仍在远期提案中。

[产品目标](goal-and-requirements.md) · [顶层架构](architecture.md) · [领域模型](docs/reference/domain-model.md) · [完整文档索引](docs/README.md) · [提案目录](docs/proposed/README.md) · [0.10.3 发布说明](docs/releases/v0.10.3.md) · [变更日志](CHANGELOG.md)

## 仓库结构

```text
personal-agent/
├── goal-and-requirements.md  # 产品目标、核心原则、当前能力与非目标（Spec 图根节点）
├── architecture.md           # 顶层架构、技术栈总表、三环硬边界与核心决策
├── pi-compatibility.md       # Pi RPC 协议、CLI 参数与扩展钩子适配登记表
├── apps/
│   ├── cli/                  # 薄启动器（调用 @pa/server/boot，打包 apps/cli/dist/main.js）
│   └── web/                  # React 19 网页工作台（UI Client 环，构建至 apps/web/dist/）
├── packages/
│   ├── contracts/            # Typed Wire 环（纯 DTO + Valibot `@pa/contracts/schemas`）
│   ├── pi-rpc/               # 纯 Pi RPC 子进程原语底座（零业务/数据库耦合）
│   ├── extension-api/        # 内部扩展全量契约（严格分离 ./server 与 ./web）
│   ├── extension-sdk/        # 对外精选稳定扩展 SDK
│   └── server/               # Engine Host 环（UnifiedChatRuntime、SQLite/Git 空间、Hono HTTP/SSE）
├── pa-extensions/            # PA 宿主双半边扩展（8 个：ask-user-question、next-steps、self-inspect、skill-capture、space、visualize、web-access、workflow）
├── pi-extensions/            # 便携纯 Pi 扩展（ask-user-question、next-steps、unified-board、visualize + shared）
├── docs/                     # 教程、用户/开发/运维指南、领域/存储/运行时参考、提案与历史归档
├── test/                     # 离线单元测试、边界门禁测试与集成测试
├── e2e/                      # Playwright 浏览器端到端测试与实机验证脚本
├── scripts/                  # 构建、打包、边界/Pi 契约/Spec 图与防漂移校验、团队沙盒启动脚本
└── .data/                    # 运行期私有数据（不入库：SQLite、spaces/ Git 仓库、会话与上传附件）
```

## 许可证

项目原创代码与文档采用 [MIT](LICENSE)。第三方材料的来源与许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
