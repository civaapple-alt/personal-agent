# P-0921 阶段 0：验证入口与裁剪候选

本页是 [P-0921](p-0921.md) 的阶段 0 基线和候选记录，不是日常验证规则。实际规则见[开发指南](../../guides/development.md#选择验证范围)，离线文件映射见[测试说明](../../../test/README.md)和[推荐器目录](../../../scripts/verification-catalog.mjs)。历史决定见[2026-11-29 测试审计](../../validation/test-suite-audit.md)。

## 口径与规模

基线提交 `883b977`，2026-12-01，macOS Darwin arm64，Node `v26.10.0`。文件数通过 `rg --files` 按下表后缀统计；行数为 `wc -l` 统计的换行数。E2E 数量以 Playwright 的 no-agent `--list` 为准；离线用例数来自 `npm test` 汇总，含嵌套测试。文件数不是测试数，demo 源文件也包含共享辅助模块。

| 范围 | 文件与场景 |
| --- | --- |
| `test/**/*.test.ts` | 73 个文件；完整运行结果见下表 |
| `e2e/**/*.spec.ts` | 11 个文件，其中 no-agent 列出 10 文件、40 个用例；另有真实模型浏览器文件 |
| `scripts/**/*.mjs` | 14 个脚本文件，含推荐器、门禁、启动、打包及辅助模块 |
| `packages/server/src/demo/**/*.ts` | 34 个源文件；`npm run e2e:live -- --list` 列出 17 个场景，不等于 34 个独立验证入口 |

主要大文件：`continuity-collaboration.test.ts` 2696 行、`board-orchestration-m2.test.ts` 2430 行、`board-ui.spec.ts` 1633 行、`multi-tenant-auth-admin.test.ts` 1545 行、`storage-board-m1.test.ts` 1194 行；`e2e/fixtures/server.ts` 692 行、`scripts/start-team-sandbox.mjs` 589 行、`demo/board-complex-smoke.ts` 571 行。行数用于寻找职责边界，不构成裁剪依据。

## 验证入口清单

| 入口 | 依赖、运行时机、费用与隔离 |
| --- | --- |
| `npm test`、`npm test -- --file test/board/board-orchestration-m2.test.ts` | Node、临时 Pi 目录、清理 `PA_*`；提交与 Unix CI 全量，日常按文件选择；零外部模型费用。完整 `npm test` 包含受控 Worker、临时数据库、HTTP 和本地子进程。 |
| `npm run e2e` | 构建网页、Playwright、本机浏览器、隔离服务与临时目录；交互按需、发布全量；默认不调用外部模型。部分恢复场景使用真实 Pi 和临时本地假模型端点。 |
| `npm run e2e:live`、`npm run e2e:browser:live` | 按需真实 Pi/模型，可能收费；统一 runner 留存隔离运行目录，浏览器 live 另用 Playwright。单次执行不证明长期能力。`--list` 只列目录，不执行模型。 |
| demo 命令 | 逐个场景见 [demo 清单](../../../packages/server/src/demo/README.md)；大多数调用真实模型并可能收费，常规开发不全跑。`demo:board:session-recovery` 使用真实 Pi 和本地假模型，不访问外部模型；`demo:rsi` 与 `demo:trust` 指向同一脚本。 |
| `npm run check` | lint、前后端类型、模块边界、CSS 类名和生产源码行数；提交及 CI；不调用模型。`check:sizes` 扫描 `apps/`、`packages/`、`pa-extensions/`、`pi-extensions/` 的 TS/TSX/CSS，不扫描 `test/`、`e2e/` 或 `scripts/`。 |
| `npm run build`、`npm run check:startup` | 前者构建 CLI 和网页；后者需要构建产物，以临时数据库检查源码及构建入口。提交运行构建，入口变更按需检查启动，CI 和发布检查启动；不调用模型。 |
| `npm run check:docs`、`npm run check:opensource` | 文档链接及命令存在性检查；开源材料及可选 Git 历史检查。文档改动、CI 和发布按开发指南选择；不调用模型。文档检查不运行文档中的命令。 |
| `npm run package:release` | 构建和解压验证发行包；CI 使用 `--preview`，发布使用正式打包；隔离快照，不调用模型。具体发布门禁以开发指南为准。 |
| `npm run verify:recommend` | 只读 Git 变更和映射，不执行测试、不调用模型；未知路径、共享契约与跨模块依赖仍需人工扩大范围。 |

CI 的 Unix 矩阵运行完整离线套件、构建、启动、文档、开源及包预览；Windows 运行检查、构建、启动、文档、开源和包预览，当前不运行完整离线或浏览器套件。发布的完整要求见[开发指南](../../guides/development.md#选择验证范围)。

## 单次耗时记录

同一台机器依次运行，墙钟时间包含 npm 启动；每项一次，不能视为性能承诺。测量 `check` 和 `build` 时另有一次 E2E 列表命令短暂运行，比较时须考虑资源竞争；E2E 本身单 worker，包含网页构建。日志保存在本机临时目录，不作为长期证据。

| 命令 | 秒 | 结果 |
| --- | ---: | --- |
| `npm run check` | 1.28 | 通过 |
| `npm run build` | 0.39 | 通过 |
| `npm test` | 22.78 | 423 通过，0 失败 |
| `npm run e2e` | 54.70 | 40 通过，0 失败 |
| `npm run check:startup` | 1.07 | 源码与构建入口共四项通过 |
| `npm run check:docs` | 0.16 | 通过，测量时尚未加入本页 |

开源历史检查、发行包预览、Windows CI、真实模型和付费场景本次未测时；不将已测项目描述为完整发布门禁。后续收口应在同类环境、相同命令及口径下比较，并记录差异。

## 按行为审计的候选

以下为初步决策，不授权直接删除。实施前逐条对照完整断言、调用路径及运行结果，并在相应队列补充明确的替代证据。

| 对照对象 | 已核对的覆盖与初步决定 | 实施前待核验 |
| --- | --- | --- |
| `package.json` 的 `demo:trust` / `demo:rsi` | **候选合并入口**：两个命令完全指向 `rsi-smoke.ts`，不是两个测试；脚本帮助、AGENTS、demo 指南和历史发布说明仍引用别名。 | Q2.3 审查兼容性和所有仍需有效的引用；单一脚本不能说明删除用户入口无影响。 |
| `e2e/live/catalog.ts` 与各 `demo:*` | **候选收敛清单**：17 个 live 场景多数直接指向已有 demo 脚本，runner 还负责配置、费用限制和运行台账。 | Q2.3 核对参数、工作目录、隔离与日志差异；不要仅因调用同一脚本删除入口。 |
| `board-orchestration-m2` M2 Scenario 2 与 `board-governance-hardening` Hardening 2 | **保留独立安全覆盖，候选拆分大文件**：前者验证角色可用工具、禁止自行生成及验收；后者执行 ownedScope 的 tool hook 和路径越界检查。 | Q1.1 对照全部断言及权限边界；不能把两者的写入限制视为同一路径。 |
| `board-orchestration-m2` M2 Scenarios 4 & 5、`storage-board-m1` 人工澄清事务、`board-ui.spec` 澄清重启 | **保留不同层级**：分别覆盖编排暂停/恢复、事务回滚及原子持久化、浏览器和重启后的可见/可答复。 | Q1.1/Q2.1 核对重复的设置与断言能否合并；不能删去事务失败或重启边界。 |
| `continuity-collaboration` 会话接续、委托、取消和文档发布 | **候选按行为拆分**：同一文件有不同的生命周期和成果边界；大文件本身不证明重复。 | Q1.2 检查共享 fixture 的状态、清理和测试间独立性，再比对 `phase2-orchestrator` 等文件的具体断言。 |
| `multi-tenant-auth-admin`、`server-collaboration`、团队沙盒 E2E | **保留跨层权限覆盖，候选拆分**：分别覆盖多租户/令牌和 HTTP 身份协作，以及浏览器身份与 Board 只读。 | Q1.3/Q2.2 比较组织、workspace、私有空间与令牌等断言；不能用一个角色成功路径代替权限矩阵。 |
| `board-ui.spec` 的受控 SSE、实际服务重启、网络断线和真实 Pi 恢复 | **保留故障边界，候选按职责拆分**：四类场景分别验证事件处理、服务重启、已建立连接断开和 Pi 会话续接。 | Q2.1 比较夹具与启动成本，确保拆分后测试仍独立及资源清理完整。 |
| `check`、`check:startup`、`package:release` | **暂保留**：静态/类型与构建、服务启动、发行包解压运行分别检查不同产物。 | Q3.1 对照内部子命令、失败注入及 CI 两个平台；不能因都涉及构建而直接合并。 |

## Q1.1 Board 编排审查与拆分

2026-12-01 对照原 `board-orchestration-m2.test.ts` 的 18 个用例、`board-governance-hardening.test.ts` 的权限及故障用例、`storage-board-m1.test.ts` 的澄清事务用例。角色工具与自验收禁止、ownedScope 路径钩子、澄清事务回滚、运行中的人工答复唤醒和重启后的浏览器状态分别经过不同路径，未发现证据证明可以互相替代；因此均保留。本次没有删除或合并用例，不把文件拆分算作用例裁剪。

原 2430 行文件拆为 `board-orchestration-m2.test.ts`（820 行，组队、权限、巡检、热切模型和人工澄清）、`board-orchestration-interruptions.test.ts`（619 行，运行入口、中断及失败）、`board-orchestration-delivery.test.ts`（458 行，答复与取消顺序）和 `board-orchestration-recovery.test.ts`（387 行，会话及关闭恢复）；受控 Worker 构造迁入 `board-orchestration-fixture.ts`。对比拆分前后的 18 个测试正文，忽略格式空白后相同。历史文件大小为基线，不含新共享夹具，不表示总行数下降。

执行各拆分文件及治理、存储、推荐器测试共 36 项通过；`npm run check`、`npm run build`、完整 `npm test`（423 项）和 `npm run check:docs` 均通过。推荐目录同步包含全部拆分文件。离线受控 Worker 不证明真实 Pi、模型或外部副作用恢复。

## Q1.2 会话与协作审查

2026-12-01 对照 `continuity-collaboration` 的会话续接、委托、取消、独立验收与空间文档场景，以及 `phase2-orchestrator` 的基本角色与组织编排。前者使用受控 Worker、已装配扩展、认证桥和会话文件验证具体执行路径；后者覆盖基础组织、角色和派发语义。名称相近不证明事务、权限或失败分支可以替代，现阶段保留全部用例。

原 2696 行文件迁入 `test/runtime/` 并拆为 `continuity-collaboration`（241 行）、`continuity-routing`（732 行）、`continuity-delegation`（691 行）、`continuity-review`（545 行）及 `continuity-observers`（329 行）；Worker 与临时环境构造归入同目录夹具。原 44 个测试正文忽略格式空白后完全一致；未删除或合并用例，拆分和新增夹具不代表总行数下降。拆分文件与推荐器专项共 46 项通过；`npm run check`、`npm run build`、完整 `npm test`（423 项）和 `npm run check:docs` 通过。不将受控 Worker 结果表述为真实模型能力。

## Q1.3 权限与存储审查

2026-12-01 对照多租户注册及组织隔离、SSE 会话、资料空间和令牌权限，以及 Board 存储迁移、事务回滚、租约恢复和 HTTP ACL。它们使用不同身份、状态及调用边界；首个多租户集成用例串联注册、组织和派发，未为压缩行数强行拆开。尚无证据证明这些断言可互相替代，未删除或合并用例。

原 1545 行多租户文件拆入 `test/security/`：`multi-tenant-auth-admin` 577 行、`multi-tenant-sessions` 305 行、`multi-tenant-access` 609 行；原 1194 行 Board 存储文件拆入 `test/storage/`：`storage-board-m1` 390 行、`storage-board-transactions` 230 行、`storage-board-recovery` 550 行。各自专用夹具同目录保存。原 16 个测试正文忽略格式空白后相同；新增夹具使这些行数不能简单相加来声称总量下降。拆分文件与推荐器专项 18 项通过；`npm run check`、`npm run build`、完整 `npm test`（423 项）和 `npm run check:docs` 通过。离线测试不证明真实模型或其他平台的实机行为。

## Q1.4 测试映射收口

新增的测试目录均纳入递归完整性检查及模块推荐目录；Board 存储测试同时映射 Board 和存储。四个专用夹具分别映射 Board、运行时、服务端或 Board 存储相关测试组，改变夹具时提示检查跨模块影响。子目录测试新增时可直接选择；旧路径在移动或删除后无法直接选择，推荐器提示检查覆盖并运行完整测试。测试验证根目录和子目录一并发现、`--file` 按完整路径选择、未知路径拒绝、`PA_*` 清理，以及临时 Pi 目录在结束后清理。

阶段 1 完成审查、拆分及映射收口，没有找到足够证据删减用例。测试数量未减少；后续在浏览器、demo 和检查入口继续按证据审查，不把文件拆分计作裁剪。

验证：运行推荐器与测试入口专项，6 项通过；`npm run check`、`npm run build`、完整 `npm test`（425 项）和 `npm run check:docs` 均通过。比阶段 0 多出的两项是本轮新增的映射与移动、删除回归，不能解释为测试数量裁剪。

## Q2.1 Board 浏览器场景拆分

原 1633 行 `board-ui.spec.ts` 按职责拆分为 UI 交互（410 行）、失败展示与真实 Pi 工具副作用（`board-failures.spec.ts`，472 行）、SSE 重连（`board-sse.spec.ts`，228 行）和强杀恢复（`board-recovery.spec.ts`，515 行）；本地假模型响应共享代码移至 `e2e/fixtures/board-model.ts`。四组各自维持隔离服务的创建与清理；15 个测试正文忽略格式空白后与原内容一致。

失败、断线、强杀和会话续接覆盖不同事件边界，本次未合并或删除用例，也不以文件拆分视为用例裁剪。四组浏览器 E2E 共 15 项通过；`npm run check`、`npm run build`、完整 `npm test`（425 项）及 `npm run check:docs` 通过。真实 Pi 场景仅连接本地假模型，不证明真实供应商或模型输出。推荐器的 Board 和 Web 组包含四个文件；真实模型测试未运行，因为本次不改变模型调用路径。

## Q2.2 浏览器场景去重

| 原场景与替代覆盖 | 决定及依据 |
| --- | --- |
| `lead-collaboration-records.spec.ts` 中 Board 模式成员、板帖文案与关系图检查；替代为 `board-ui.spec.ts` 的 M1–M4 UI 场景 | **合并一项**。两者使用同一 `seedBoard` 和桌面视口；后者已有成员、`@verifier-qa` 和“验收打回”操作，本次补入成员页可见、无 Lead 委托标记及关系图 `@coordinator` / `@product-manager` 断言。Lead 专属页面、镜像帖和图布局测试不变。减少一次独立浏览器用例及隔离服务启动，不减少上述断言。 |
| Board SSE 受控重连、服务重启重连、已有连接断开 | **保留**。分别覆盖合成事件后的界面刷新、服务生命周期和网络连接中断；UI 组件或存储测试不能证明这些路径。 |
| Board 澄清事务、编排唤醒与浏览器强杀恢复 | **保留**。分别检查存储原子回滚、运行时派发，以及重启后的页面可见与答复；测试层次和故障时机不同。 |
| 团队权限离线测试与 `team-sandbox-rbac.spec.ts` | **保留**。前者覆盖组织、空间及令牌边界；后者覆盖浏览器登录和只读 Board 入口，不能相互替代。 |
| 侧栏桌面分栏与窄屏 overlay | **保留**。桌面验证多标签与可拖动宽度，窄屏验证单入口、轮次筛选和可访问空间；操作和视口不同。 |
| 模型池离线投影、管理页与选择器 E2E | **保留**。离线测试覆盖配置和过滤规则，管理页验证保存及失效状态，选择器 E2E 验证空池、非空池和旧值的可见行为。 |
| 受控 Worker 分段、`streaming-segments.spec.ts` 与 `model-runs-live.spec.ts` | **保留**。离线验证持久化归属，两个浏览器场景分别验证真实 Pi 流式分段与运行中实际模型证据；本地假模型不等于真实供应商调用。 |
| Lead 关系图与 Board 关系图 | **保留**。Lead 验证真实主责根节点及布局，Board 流程验证成员关系图、历史筛选与键盘跳转，数据来源和交互不同。 |

本次合并不影响真实 Pi 工具副作用和会话恢复场景，也不调用外部模型；模型输出质量未验证。浏览器数量减少一项，耗时会受机器及启动条件影响，不据单次运行推断固定收益。

验证：Board UI 和 Lead 协作浏览器专项 13 项通过；完整 `npm run e2e` 39 项通过；`npm run check`、`npm run build`、完整 `npm test`（425 项）和 `npm run check:docs` 均通过。

## Q2.3 demo 与专项审查

| 范围 | 决定与依据 |
| --- | --- |
| `demo:trust` 与 `demo:rsi` | **合并入口**。原 `package.json` 中两者的命令字符串完全相同，均直接执行 `rsi-smoke.ts` 且参数原样传递；移除 `demo:trust`，保留原 `demo:rsi` 命令和场景。旧命令不再可用，迁移方式见 [demo 说明](../../../packages/server/src/demo/README.md)。这是减少一个命令别名，不是减少一次模型测试。 |
| 直接 demo 与 `e2e:live` 的 17 个目录场景 | **保留两种入口**。统一 runner 会选择配置和白名单、建立运行目录、转交参数并记录退出码和台账；直接脚本使用各自的参数和隔离/留痕方式。同一脚本并不意味着两种入口提供相同运行约束。 |
| `demo:board`、`demo:board:complex`、`demo:mention-verify`、`demo:team` | **保留**。分别针对 Board 单切片、同仓多切片与治理、Lead 点名核查、跨宿主接续与发布；不同协作路径不能互相替代。 |
| `demo:rpc`、`demo:pi-native`、`demo:rsi`、`demo:solo` | **保留**。分别检查 RPC 传输、Pi 原生扩展、信任四步和 Solo/业务角色工具边界；`demo:rpc` 在仓库根只读架构场景，不能视为隔离工作区验证。 |
| `demo:space`、`demo:review`、`demo:observer`、`demo:team:capabilities` | **保留**。分别覆盖空间权限与版本、发布复核、旁听和合成材料的岗位判断；部分场景退出码 2 表示仍需独立审阅。 |
| `demo:architect`、`demo:roles`、`demo:decision`、`demo:pstack`、`demo:pstack:selection` | **保留**。前两者虽共用脚本，但固定场景参数不同；其余分别检查立项、指定方法装载和自然任务的方法选择。 |
| `demo:board:session-recovery` 与浏览器宿主强杀恢复 | **保留**。前者强杀 Pi 子进程后续接同一 JSONL；后者强杀 PA 宿主并检查浏览器及运行时恢复；均使用本地假模型，但故障位置不同。 |

实际核对原始和现存命令字符串，确认剩余命令未改变；`npm(0.9.x) run demo:rsi -- --help`、`npm run e2e:live -- --list` 和 7 项 live 配置及 Board 离线测试通过。真实模型未运行：本轮仅删除等价别名及更新帮助，不修改模型、会话或工具路径。历史记录中对旧别名的引用表示当时使用的命令，不代表当前仍可执行。

提交前验证：`npm run check`、`npm run build`、完整 `npm test`（425 项）及 `npm run check:docs` 均通过。未重新运行浏览器 E2E；本切片没有修改浏览器或场景执行逻辑。

## Q3.1 检查职责审查

| 对照 | 判断与故障证据 |
| --- | --- |
| `lint` / `format` 参数与 Biome 配置 | **移除无效参数**：原命令列出 `e2e`，但 `biome.json` 的 `files.includes` 不包含它；单独运行 `npx biome check e2e` 报 0 个文件、退出码 1。移除参数前后 `npm run lint` 均检查 523 个文件。E2E 仍由根 TypeScript 配置检查类型，并由 Playwright 检查行为；当前不声称 E2E 已运行 Biome。 |
| lint、类型、模块边界、CSS 和大小 | **保留**。分别检查格式与规则、类型、跨环导入、静态类名和生产源文件大小；`test/module-boundaries.test.ts` 的禁止导入反例验证边界检查。静态检查不能证明界面行为。 |
| 构建、`check:startup` 与发行包预览 | **保留**。前者生成产物；启动检查在当前工作区运行源码及构建入口，并覆盖文件/内存数据库与退出；包预览从已提交 HEAD 建快照，检查源码入口，再移除依赖、解压预构建包并检查入口。重叠启动动作在不同交付环境发生，不能互相替代。 |
| `check:opensource` 与 `package:release` | **保留**。两者都校验版本、许可和禁止路径，但前者额外扫描当前文件及可选历史凭据，后者负责干净提交、归档、独立构建、解压和摘要。`test/open-source.test.ts` 验证违规路径、历史凭据和版本漂移的失败分支；共享的 `release-policy.mjs` 已复用路径规则。 |
| `check:docs` 与类型、构建、发布包 | **保留**。文档检查本地链接、锚点、命令入口和导航可达性；不执行命令，不验证外部 URL 或内容语义，其他检查不提供同等覆盖。 |
| 当前工作区与跨平台 CI | **保留**。Unix 和 Windows 均执行现有检查、构建、启动、文档及包预览；Unix 另有完整离线和历史开源检查。macOS 本地结果不能代替 Windows/Linux runner 证据。 |

修改前在干净提交 `1daac03` 上执行 `npm run check:startup`、`npm run check:opensource -- --history --public` 和 `npm run package:release -- --preview` 均通过；预览基于该提交，不代表后续提交的包验证。修改前后 lint 均检查 523 个文件；模块边界与开源故障注入专项 7 项通过。本次没有删除任何实际运行的门禁，未运行真实模型或跨平台 CI。

修改后 `npm run check`、`npm run build`、完整 `npm test`（425 项）及 `npm run check:docs` 通过。浏览器 E2E 未重跑：本切片只删除了原先已被 Biome 忽略的命令参数，并未修改浏览器测试或产品行为。

## Q3.2 门禁与文档收口

对照开发指南、AGENTS、测试、E2E 和 demo 说明、推荐器、`package.json` 与 CI 工作流。Unix CI 执行完整离线测试与 `--history --public` 开源检查；Windows 执行开源快照检查且不执行完整离线或浏览器套件。发布仍按开发指南执行完整浏览器与 `--history` 检查；是否增加 `--public` 按公开范围判断。本次没有更改 CI 或发布门禁。

推荐目录原先遗漏 `lead-collaboration-records.spec.ts`、`matter-side-pane.spec.ts`、`org-role-model-inherit.spec.ts`；分别补入相关 Board、运行时和 Web 分组。新增一致性测试核对当前 `e2e/` 顶层非 `.live.spec.ts` 文件均有推荐分组和 E2E 文档链接；真实模型规格不进入该无外部模型映射。此静态约定按文件后缀区分，新增混合 `@live` 标签的文件仍需人工核对 Playwright 配置。修正文档中“除 dry-run 外均收费”的说法：列表、帮助及模型目录查询不调用模型，实际外部模型场景才有相应费用；根 README 的发布说明入口更新至 0.9.2。

验证：推荐器专项 5 项、`npm run check`、`npm run build`、完整 `npm test`（426 项）和 `npm run check:docs` 均通过。新增一项离线完整性测试；未重新运行浏览器或真实模型场景，因为本切片未修改浏览器行为或模型调用。远端 CI 和正式发行包未在此切片运行。

## Q3.3 效果复核

2026-12-01 在基线相同的 macOS Darwin arm64、Node `v26.10.0` 下，基于干净提交 `37e59ad` 依次单次运行阶段 0 的命令。墙钟时间包括 npm 启动；基线 `check`/`build` 曾与一次列表查询短暂并行，本次未做该查询，因此不能将单次差值当成稳定性能收益。

| 指标 | 阶段 0 | Q3.3 | 说明 |
| --- | ---: | ---: | --- |
| 离线测试文件 | 73 | 84 | 原大文件按行为拆分，不代表覆盖减少 |
| 离线测试项 | 423 | 426 | 新增 3 项推荐器回归，原有项保留 |
| 浏览器规格文件（含 live） | 11 | 14 | Board 规格拆分 |
| 无外部模型浏览器测试 | 40 | 39 | 合并一条 Board 模式重复用例，断言迁至现有用例 |
| scripts `.mjs` / demo `.ts` 文件 | 14 / 34 | 14 / 34 | 移除一个重复 npm 别名，不删除场景脚本 |
| 四个盘点目录的 TS/JS/MJS 总行数 | 42196 | 42501 | 同 `find` 与 `wc -l` 口径；增加夹具和回归检查 |
| 最大单个测试文件行数 | 2696 | 997 | `continuity-collaboration` 等热点已拆分；不代表总行数下降 |

| 命令 | 阶段 0 秒 | Q3.3 秒 | Q3.3 结果 |
| --- | ---: | ---: | --- |
| `npm run check` | 1.28 | 1.30 | 通过 |
| `npm run build` | 0.39 | 0.40 | 通过 |
| `npm test` | 22.78 | 16.16 | 426 项通过 |
| `npm run e2e` | 54.70 | 52.60 | 39 项通过 |
| `npm run check:startup` | 1.07 | 1.03 | 源码与构建入口四项通过 |
| `npm run check:docs` | 0.16 | 0.17 | 通过；归档变更后另复查 |

验收核对：阶段 0 有入口与候选记录；阶段 1 保留未证明可替代的权限、迁移和恢复用例，并验证递归发现及隔离；阶段 2 记录一项浏览器合并及别名迁移；阶段 3 记录检查职责与 CI/发布要求，未降低门禁。所有已删除入口和合并用例的替代证据分别见 Q2.2、Q2.3。其余根目录测试尚未全部按模块迁移；E2E 不在当前 Biome 范围，推荐映射仍不能代替依赖分析。若后续发现有可证明等价的断言、目录增长或 E2E 混合 live 标签，应另行审计。

本轮未调用外部模型；真实 Pi 的浏览器恢复使用本地假模型，不证明模型质量或外部副作用可恢复。本地 macOS 验证不代表 Linux/Windows CI 已通过；开源历史检查和发行包预览只在 Q3.1 的 `1daac03` 上执行，本轮未重跑，也未发布版本。
