# 端到端验证（E2E）

Personal Agent 将自动化测试划分为三个明确层级，确保日常快速门禁不会意外消耗外部付费模型额度，也绝不污染本地 `.data/` 用户数据：

| 层级 | 命令 | 运行方式与成本 | 覆盖范围 |
| --- | --- | --- | --- |
| 1. 离线单测与 HTTP 测试 | `npm test` | `node:test` + 桩 Worker，零模型消耗 | 存储拆表、ACL 权限、Board 编排闭环、CoE 信号与前端纯函数（[test](../test/README.md)） |
| 2. 无外部模型真实浏览器 E2E | `npm run e2e` | 构建 `apps/web/dist` + 隔离临时服务 + 本机 Chrome 实测；默认零模型消耗，恢复用例通过本地假端点驱动真实 Pi | 真实 SPA 渲染与导航、`0.9.0` 看板 UI 与 SSE 实时推送、PA 宿主强杀后的 Board Pi 会话显式续接、团队版沙盒 RBAC |
| 3. 按需真实 Pi E2E | `npm run e2e:live` / `npm run e2e:browser:live` | 实际运行场景时启动真实 Pi CLI（`packages/server/src/demo/*`）或真实浏览器全栈联调（`@live`）并消耗模型额度；`--list`、`--show-models`、`--help` 和支持的 `--dry-run` 不调用模型 | 真实模型工具调用、动态组队、跨模型验收、`0.9.0` 看板全栈闭环与角色决策（[demo](../packages/server/src/demo/README.md)） |

## 隔离保证与 `.data-e2e/` 测试台账

- **无外部模型测试（`npm run e2e`）**：每次都会通过 [server.ts](fixtures/server.ts) 分配空闲 `127.0.0.1` 临时端口与一次性 `mkdtemp` 目录（默认 `PI_OFFLINE=1`、`PA_LOCAL_PI_RESOURCES=0`），测试完毕立即删除，**绝不触碰 `.data/`**。Board 宿主恢复用例显式关闭 Pi 离线标志，但仅连接测试创建的 `127.0.0.1` 假 OpenAI 端点，不继承 `~/.pi` 资源、不访问外部模型。
- **实机有模型留痕测试（`npm run e2e:live` / `npm run e2e:browser:live`）**：通过 [run-dir.ts](fixtures/run-dir.ts) 在受 `.gitignore` 忽略的 `.data-e2e/` 下建立带自增序号的独立沙盒目录，绝不污染 `.data/`，方便跨测试用例对比核查：
  - 总索引日志：`.data-e2e/runs.jsonl`（每条含 `seq`、`runId`、`profile`、`provider`、`model`、`verdict`、`durationMs`、`artifacts`）；
  - 单次运行目录：`.data-e2e/runs/<NNN>-<scenario>-<时间戳>/`，集中保存该轮的 `db/`、`spaces/`、`sessions/`、`workspace/`、`logs/`（服务/脚本日志与浏览器截图）及 `run-meta.json`。
- 监听浏览器 `page.on("pageerror")`，出现未捕获前端异常立即判失败。

## 浏览器自动解析

[browser.ts](fixtures/browser.ts) 按以下优先级自动查找 Chrome / Chromium，本机已安装 Chrome 时无需重复下载测试浏览器：

1. 环境变量 `PA_E2E_CHROME_BIN` 或 `CHROMIUM_BIN`。
2. Playwright 缓存目录中的 Chromium（`chromium.executablePath()`）。
3. 常见系统路径（`/Applications/Google Chrome.app/...`、`/usr/bin/google-chrome`、`/usr/bin/chromium`）。

若在无系统 Chrome 的纯容器环境下运行，请先执行 `npx playwright install chromium`。

日常修改相关交互时可按文件选择，例如 `npm run e2e -- e2e/workbench-personal.spec.ts`。发布前运行不带文件筛选的 `npm run e2e`；本地 CI 工作流目前不运行该浏览器套件。验证层级见[开发指南](../docs/guides/development.md#选择验证范围)。

## 真实浏览器测试用例（`e2e/*.spec.ts`）

- [lead-collaboration-records.spec.ts](lead-collaboration-records.spec.ts)：覆盖 Lead 参与者、Board 成员和模型证据展示；成员阶段回复以隔离数据和受控事件验证归属、更新与刷新回看。
- [matter-side-pane.spec.ts](matter-side-pane.spec.ts)：验证右侧新标签页、空间选择和搜索、Board 与多个文档的标签切换、编辑保留与关闭确认、鼠标及键盘调整宽度、刷新恢复宽度、窄屏布局，以及公告板轮次筛选、「查看交接」保留整轮记录并高亮目标板帖；受控进度事件验证 Lead 运行中无需刷新即可定位当前轮次并打开关系图。

Board 验收帖测试还覆盖缺少结构化记录时的提示、有记录的展示、实时新增及刷新后的状态，并通过真实 `internal_collab` 镜像路径验证 Lead 对象型验收对象及 `passed` / `changes_requested` / `inconclusive` 结论不会被误报为冲突。

Board 展示回归还覆盖历史参与者及长标识、Lead 真实主责根节点与三角分层、Board 总控布局保持、关系图节点鼠标与键盘跳转、历史筛选、当前任务直达和长摘要展开；使用隔离服务与测试数据库，不修改真实事项。
Board 切回 Lead 的浏览器回归覆盖刷新后重新打开看板，以及历史板帖和事件的读取。

- [workbench-personal.spec.ts](workbench-personal.spec.ts)：个人版冷启动、侧栏导航（资料空间 / 自定义 / 设置）、纯观察状态条（无活动时隐藏且无模式切换按钮）；另验证输入区组织/仓库/新事项在桌面端同一行左右分布、420px 窄屏无横向溢出，以及 Solo 事项不显示 Lead/Board 控件且创建或修改 Solo 为 Board 均被 API 拒绝。
- [customizations.spec.ts](customizations.spec.ts)：`CustomizationsView`（`#/customizations`）4 个可折叠计数分组、全局搜索、新建与删除自定义 `AgentProfile` 及保留内置名（`reviewer`）防劫持报错提示。
- [unified-projects.spec.ts](unified-projects.spec.ts)：`0.10.0` 左侧 `Projects`（`+ Create Project`）与 `Repositories` 容器、`Project` 顶部 `Main` 多 Tab 观察、右上角 `+ Invite` 协作者邀请、可折叠 `Agents` 活跃条、纯观察右侧活动面板与输入框 `/` Pi 原生命令菜单。
- [streaming-segments.spec.ts](streaming-segments.spec.ts)：通过本地假 OpenAI 端点和真实 Pi RPC 产生两条带工具调用的阶段回复及最终回复，暂停最终响应结束事件，验证运行中分段、页面刷新后的 `activeRun` 恢复，以及收尾和再次刷新后的阶段消息历史；不访问外部模型。
- [model-runs-live.spec.ts](model-runs-live.spec.ts)：通过本地假模型慢流与真实 Pi RPC/HTTP/SSE，在侧栏已打开的情况下验证运行中显示「本轮实际」且保留上一回合模型历史；不访问真实供应商。
- [org-role-model-inherit.spec.ts](org-role-model-inherit.spec.ts)：验证组织 AI 角色页使用「沿用默认配置」并显示实际平台/Pi 继承模型。
- [board-model-pool-admin.spec.ts](board-model-pool-admin.spec.ts)：验证超管按需添加常用模型、配置角色默认、保存刷新后的持久化，以及失效条目标识；不调用真实模型。
- [model-pool-filter.spec.ts](model-pool-filter.spec.ts)：验证空池回退完整 Pi 目录、非空池统一过滤选择器、显式-only 模型不提供未指定等级、旧无等级值显示无效组合占位。
- [board-ui.spec.ts](board-ui.spec.ts)：Lead/Board 切换、历史参与者、验收帖、成员治理、公告板、关系图与事件交互。
- [board-failures.spec.ts](board-failures.spec.ts)：恢复入口、中断和总控失败展示；真实 Pi RPC 连接本地假模型，验证重试耗尽与工具副作用后不自动重放。
- [board-sse.spec.ts](board-sse.spec.ts)：受控事件、真实服务重启及已建立网络连接中断后的 SSE 重连与更新。
- [board-recovery.spec.ts](board-recovery.spec.ts)：宿主强杀后复用数据库、人工澄清可答复，以及真实 Pi 通过本地假模型端点显式续接会话。
- [team-sandbox-rbac.spec.ts](team-sandbox-rbac.spec.ts)：在 `PA_REQUIRE_AUTH=1`（复用 [start-team-sandbox.mjs](../scripts/start-team-sandbox.mjs) `--seed-only`）下验证 `AuthGateView` 登录、多组织资料空间隔离（`org_viewer` 不可见其他组织文档）及看板只读权限边界（直接发帖返回 `403`）。

可视调试可运行 `npm run e2e:headed`；带 `@live` 标签的真实模型 + 真实浏览器全栈测试位于 [board.live.spec.ts](board.live.spec.ts)，通过 `npm run e2e:browser:live`（或 `npm run e2e:browser:live:headed`）运行，测试结果、页面截图与工作区变更均留存在 `.data-e2e/runs/`。失败用例的 Playwright 报告与 Trace 可通过 `npx playwright show-report playwright-report` 查看。

## 真实模型工作流（`e2e:live`）与成本配置

[run-live.ts](run-live.ts) 统一调度 [catalog.ts](live/catalog.ts) 中登记的 16 个真实 Pi 场景，按退出码给出**确定性裁决**（`PASS` / `REVIEW_PENDING` / `FAIL`，绝不交给大模型自评），并将每次执行记录追加到受 `.gitignore` 忽略的 `e2e/.live-runs.jsonl`：

```bash
npm run e2e:live -- --list
npm run e2e:live -- --show-models
npm run e2e:live -- --scenario board --dry-run
npm run e2e:live -- --scenario board
```

### 按测试目的分档选模型 + 白名单防误扣费

出于代码与项目数据隐私保护，模板[配置示例](live.config.example.json)刻意**不预置也不推荐使用免费模型（free tier）**（免费额度通常默认允许厂商将请求内容用于模型训练），仅保留付费订阅/低单价模型，并支持供应商白名单与完全自定义档位（Profile）。

复制示例为本地受 `.gitignore` 忽略的 `e2e/live.config.json`（由 [config.ts](live/config.ts) 解析）：

```bash
cp e2e/live.config.example.json e2e/live.config.json
```

示例中的档位按**能力与成本角色**命名（均为自定义别名，程序不对名字做硬编码判断，可随时替换底层模型）：

| Profile | 供应商 / 模型 | Thinking | 定位与适用场景 |
| --- | --- | --- | --- |
| `default`（默认） | `kimi-coding/kimi-for-coding` | `high` | 常规主力使用 |
| `strong` | `kimi-coding/k3.1-pro` | `high` | 强能力（复杂编排、上线前质量复核） |
| `budget` | `opencode-go/deepseek-v4.1-flash` | `high` | 成本优先常规使用 |
| `budget-alt` | `opencode-go/glm-5.3-flash` | `high` | 成本优先常规使用（备选模型） |
| `budget-strong` | `opencode-go/glm-5.3` | `high` | 成本可控下的强能力备选 |
| `cross-verify` | 主控 `kimi-coding/kimi-for-coding` + 验收 `opencode-go/deepseek-v4.1-flash` | `high` | 跨模型家族独立验收（`board` / `mention-verify`） |

生效优先级为：**CLI 参数 > 环境变量（`PA_E2E_*`） > `e2e/live.config.json` 档位（`--profile` > `PA_E2E_PROFILE` > `defaultProfile`） > 本机 Pi 默认模型**。一旦配置了 `allowedProviders`（或 `--allow-providers` / `PA_E2E_ALLOWED_PROVIDERS`），未在白名单内的主模型或 Verifier 供应商会在启动 Pi 前直接报错拦截（fail closed）：

```bash
npm run e2e:live -- --show-models --profile budget
npm run e2e:live -- --scenario board --profile budget-strong
npm run e2e:live -- --scenario board --profile cross-verify
npm run e2e:live -- --scenario board --provider kimi-coding --model kimi-for-coding --thinking high --verifier-provider opencode-go --verifier-model deepseek-v4.1-flash --allow-providers kimi-coding,opencode-go
```
