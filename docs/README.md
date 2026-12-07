# Personal Agent 文档索引

根目录维护三份顶层活规范：[产品目标与边界](../goal-and-requirements.md)、[顶层架构与技术栈](../architecture.md)、[Pi 兼容性登记表](../pi-compatibility.md)；各包与核心模块旁维护分形 `SPEC.md`。本页是 `docs/` 下教程、指南、参考、提案与历史归档的完整入口。

## 安装与使用

| 你要完成什么 | 阅读入口 |
| --- | --- |
| 从预构建包或源码启动个人工作台并完成首次对话 | [安装与首次运行](tutorials/getting-started.md) |
| 加入组织、创建 Project/Chat、触发 Board 协作、审阅资料空间与浏览 Skills | [工作台使用指南](guides/user-guide.md) |
| 按功能速查工作台当前行为 | [工作台功能速查](reference/workbench-quick-reference.md) · [English](reference/workbench-quick-reference.en.md) |
| 查阅已发布版本、升级说明与 0.8.x LTS 基线 | [0.10.7](releases/v0.10.7.md) · [0.10.6](releases/v0.10.6.md) · [0.10.5](releases/v0.10.5.md) · [0.10.4](releases/v0.10.4.md) · [0.10.3](releases/v0.10.3.md) · [0.10.2](releases/v0.10.2.md) · [0.10.1](releases/v0.10.1.md) · [0.10.0](releases/v0.10.0.md) · [0.9.3](releases/v0.9.3.md) · [0.9.2](releases/v0.9.2.md) · [0.9.1](releases/v0.9.1.md) · [0.8.x LTS 基线](releases/v0.8-lts-baseline.md) · [0.9.0](releases/v0.9.0.md) · [0.8.3](releases/v0.8.3.md) · [0.8.2](releases/v0.8.2.md) · [0.8.1](releases/v0.8.1.md) · [0.8.0](releases/v0.8.0.md) · [0.7.1](releases/v0.7.1.md) · [0.7.0](releases/v0.7.0.md) |

## 部署与管理团队

| 你负责什么 | 阅读入口 |
| --- | --- |
| 启动共享服务、迁移本机数据、备份 | [部署与管理团队工作台](guides/team-administration.md) |
| 审核账号、邀请同事、设置组织与工作区权限 | [团队账号、超级管理员与组织协作](guides/team-administration.md#团队账号超级管理员与组织协作) |
| 核对本机执行权限、数据流和网络边界 | [安全说明](../SECURITY.md) |
| 查环境变量、存储路径、Pi CLI 参数与资源发现三态 | [配置参考](reference/configuration.md) |
| 使用 Pi 管理 pstack 等 Skill 包 | [启用 pstack 方法包](guides/pstack-runtime.md) |
| 安装与配置网页检索能力 | [启用网页检索](guides/web-search.md) |

## 开发、架构与参考

开发代理先读 [AGENTS.md](../AGENTS.md) 与 [开发指南](guides/development.md)；提交补丁流程见 [贡献指南](../CONTRIBUTING.md)。

| 你要查什么 | 阅读入口 |
| --- | --- |
| 产品定位、原则与非目标 | [goal-and-requirements.md](../goal-and-requirements.md)、[设计思路](concepts/design-principles.md) |
| 顶层架构、技术栈总表与三环硬边界 | [architecture.md](../architecture.md)、[pi-compatibility.md](../pi-compatibility.md) |
| 核心业务对象与关系图 | [领域模型参考](reference/domain-model.md) |
| 三条执行主链路、Board 并发与技能沉淀 | [运行与协作参考](reference/runtime-collaboration.md) |
| SQLite 27 张表结构（15 基础设施 + 12 统一引擎表，`user_version = 1001`） | [SQLite 库表设计参考](reference/database-schema.md) |
| 无 Git 目录隔离资料空间模型、权限与仓库文件关联 | [资料空间模型参考](reference/space-model.md) |
| 模块规范（分形 `SPEC.md`） | [server](../packages/server/SPEC.md)、[contracts](../packages/contracts/SPEC.md)、[pi-rpc](../packages/pi-rpc/SPEC.md)、[extension-api](../packages/extension-api/SPEC.md)、[extension-sdk](../packages/extension-sdk/SPEC.md)、[web](../apps/web/SPEC.md)、[cli](../apps/cli/SPEC.md)、[pa-extensions](../pa-extensions/SPEC.md)、[pi-extensions](../pi-extensions/SPEC.md) |
| 开发环境、隔离团队沙盒、UI 设计系统与测试 | [开发指南](guides/development.md)、[UI 设计系统与组件规范](reference/ui-design-system.md)、[端到端测试（E2E）](../e2e/README.md)、[可运行示例](../examples/README.md) |
| 跨 Agent 工作流与工具退路 | [跨 Agent 工作流矩阵](reference/cross-agent-workflows.md) |
| pstack Skill 目录工具参考 | [pstack 方法工具参考](reference/pstack-tools.md) |

## 复核实现与验证证据

这些页面供维护者和评审者复跑模型演示或查阅已有实机记录：

| 要核对的行为 | 阅读入口 |
| --- | --- |
| `P-1013` 跨 Agent Spec 工作流真实任务验证 | [P-1013 S3 验证记录](validation/p-1013-s3.md) |
| `P-1010` 三栏工作台、纯异步委派、真实 `steer` 与 `background_command` 实机记录 | [P-1010 实机真模型验证](validation/p-1010-live-verification.md) |
| `0.10.0` 统一引擎直做、跨模型独立审验与四步信任实机记录 | [0.10.0 统一引擎实机验证](validation/unified-010-live-verification.md) |
| 测试层级、重叠与裁剪审计 | [测试套件审计](validation/test-suite-audit.md) |
| 历史（`0.9.x`）协作、旁听、Board、发布复核与角色/方法验证档案 | [协作链路验证](validation/runtime-checks.md)、[旁听验证](validation/observer-demo.md)、[Board 复杂实机验证](validation/board-complex-verification.md)、[发布前复核验证](validation/publication-review.md)、[角色真实任务验证](validation/role-design-demo.md)、[方法装载验证](validation/pstack-checks.md)、[自然任务选择验证](validation/pstack-selection.md) |

## 提案与历史归档

- **提案主目录**：[提案目录](proposed/README.md)（含版本分流准则、当前活跃提案与已归档提案）与 [Board 后续推进路线图](proposed/board-follow-up-roadmap.md)。
- **历史归档（`docs/history/`，按当时语境阅读，不代表当前架构）**：
  - 立项初期讨论：[产品讨论](history/product-discussion.md)、[角色草案](history/team-roles.md)、[团队交互探索](history/team-interaction.md)
  - `0.9.x` 阶段归档：[0.9.x 产品方向](history/product-direction-0.9.md)、[0.9.x 单兵与团队模式](history/solo-and-team-modes-0.9.md)、[0.9.x 内置角色与能力参考](history/role-design-0.9.md)
- **早期发布与变更日志**：[0.6.3](releases/v0.6.3.md)、[0.6.2](releases/v0.6.2.md)、[0.6.1](releases/v0.6.1.md)、[0.6.0](releases/v0.6.0.md)、[0.5.0](releases/v0.5.0.md)、[CHANGELOG.md](../CHANGELOG.md)。
- **旧路径兼容跳转页**：[architecture 跳转](concepts/architecture.md)、[product-direction 跳转](concepts/product-direction.md)、[solo-and-team-modes 跳转](concepts/solo-and-team-modes.md)、[role-design 跳转](reference/role-design.md)。

## 维护文档

遵循 Spec-first 单一事实源原则：每项事实只在一个权威页面维护，其他页面链接过去。

| 位置 | 用途 | 不放什么 |
| --- | --- | --- |
| 根目录三大活规范 & 模块 `SPEC.md` | 产品目标、架构决策、Pi 兼容登记、模块职责/公开面/依赖边界/不变量（带 Frontmatter 纳入 Spec 图校验） | 版本流水账、文件目录清单、未实现路线图 |
| `docs/tutorials/` | 带新用户逐步完成首次体验并说明预期结果 | 完整参数手册或多任务运维流程 |
| `docs/guides/` | 帮助特定读者完成具体任务（使用、部署、开发、配置） | 按字段查找的完整表/契约参考 |
| `docs/reference/` | 描述当前领域模型、表结构、运行契约、配置项与速查 | 设计动机长文、未实现计划或历史进度 |
| `docs/proposed/` | 维护提案状态、切片验收与决策依据；已完成或已拒绝提案迁入 `archived/` | 逐版本用户变更清单 |
| `docs/validation/` & `docs/releases/` & `docs/history/` | 历史验证证据、特定版本交付记录与早期讨论归档 | 当前能力的权威说明 |

改动或新增文档后，运行 `npm run check:docs` 校验链接、锚点、脚本引用、Spec 图完整性与活文档防漂移门禁。
