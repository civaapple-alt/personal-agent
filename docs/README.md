# Personal Agent 文档

## 安装与使用

| 你要完成什么 | 阅读入口 |
| --- | --- |
| 从预构建包启动个人工作台并发送第一条提问 | [安装与首次运行](tutorials/getting-started.md) |
| 加入组织、安排事项、审阅成果或调整岗位模型 | [在工作台安排事项与验收成果](guides/user-guide.md) |
| 按功能查阅工作台行为 | [工作台功能速查](reference/workbench-quick-reference.md) · [English](reference/workbench-quick-reference.en.md) |
| 下载已发布版本；了解升级要求与 0.8.x LTS 基线 | [0.10.0 发布说明](releases/v0.10.0.md) · [0.9.3 发布说明](releases/v0.9.3.md) · [0.9.2 发布说明](releases/v0.9.2.md) · [0.9.1 发布说明](releases/v0.9.1.md) · [0.8.x LTS 候选基线](releases/v0.8-lts-baseline.md) · [0.9.0 发布说明](releases/v0.9.0.md) · [0.8.3 发布说明](releases/v0.8.3.md) · [0.8.2 发布说明](releases/v0.8.2.md) · [0.8.1 发布说明](releases/v0.8.1.md) · [0.8.0 发布说明](releases/v0.8.0.md) · [0.7.1 发布说明](releases/v0.7.1.md) · [0.7.0 发布说明](releases/v0.7.0.md) |

## 部署与管理团队

| 你负责什么 | 阅读入口 |
| --- | --- |
| 启动共享服务、迁移本机数据、备份 | [部署与管理团队工作台](guides/team-administration.md) |
| 审核账号、邀请同事、设置仓库和事项权限 | [团队账号、超级管理员与组织协作](guides/team-administration.md#团队账号超级管理员与组织协作) |
| 核对本机执行权限、数据流和网络边界 | [安全说明](../SECURITY.md) |
| 查环境变量、存储路径、Pi CLI 参数（`--offline` 等）、资源发现或超时 | [配置参考](reference/configuration.md) |
| 使用 Pi 管理 pstack 等 Skill 包 | [启用 pstack 方法包](guides/pstack-runtime.md) |
| 安装 pi-web-access、授权岗位或使用 Kimi 搜索 | [为 AI 岗位启用网页检索](guides/web-search.md) |

## 开发与贡献

按[开发指南](guides/development.md)启动工作台并选择检查。提交补丁、报告问题和贡献岗位的流程见[贡献指南](../CONTRIBUTING.md)。

| 你要查什么 | 阅读入口 |
| --- | --- |
| 开发环境、隔离团队沙盒、测试与分发 | [开发指南](guides/development.md)、[端到端测试（E2E）](../e2e/README.md) |
| 模块所有权、数据流和当前架构 | [当前架构](concepts/architecture.md)、[后端入口](../packages/server/src/README.md)、[前端入口](../apps/web/README.md)、[UI 设计系统与组件规范](reference/ui-design-system.md)、[可运行示例](../examples/README.md) |
| Git 资料空间、五类空间、权限与仓库文件关联 | [资料空间模型参考](reference/space-model.md) |
| SQLite 26 张表结构、索引、约束与存储边界 | [SQLite 库表设计参考](reference/database-schema.md) |
| 会话范围、委托、取消、成果归档与经验生命周期 | [运行与协作参考](reference/runtime-collaboration.md) |
| 内置岗位的职责、能力报告与角色作用域 | [内置角色与能力参考](reference/role-design.md)、[单兵模式与团队协作模式](concepts/solo-and-team-modes.md)、[便携 Pi 协作扩展提案](proposed/archived/p-0907.md)、[角色定义](../roles/README.md)、[内置岗位 Skills 包](../pi-extensions/role-skills/README.md) |
| Pi Skill 目录工具的参数与使用范围 | [pstack 方法工具参考](reference/pstack-tools.md) |

## 复核实现与证据

这些页面供维护者和评审者复跑模型演示或查阅已有记录。每篇说明运行成本、观察结果和验证范围。

| 要核对的行为 | 阅读入口 |
| --- | --- |
| 测试层级、重叠与裁剪审计 | [测试套件审计](validation/test-suite-audit.md) |
| 会话接续、真实委托与经验 | [协作链路验证](validation/runtime-checks.md) |
| 旁听何时补充、保持静默或停止 | [旁听验证](validation/observer-demo.md) |
| Board 双切片异构验收与同仓写串行实机记录 | [Board 复杂实机验证](validation/board-complex-verification.md) |
| `0.10.0` 统一引擎直做、跨模型独立审验与四步信任实机记录 | [0.10.0 统一引擎实机验证](validation/unified-010-live-verification.md) |
| 发布前协作、文件一致性和独立正文质量 | [发布前复核验证](validation/publication-review.md) |
| 角色创建后履职、模型决策与英文 Skill 对照 | [角色真实任务验证](validation/role-design-demo.md) |
| pstack 是否读取指定方法，或能否从自然任务主动选方法 | [方法装载验证](validation/pstack-checks.md)、[自然任务选择验证](validation/pstack-selection.md) |

## 理解设计与沿革

- [设计思路](concepts/design-principles.md)解释岗位、事项、交付和经验设计；[产品方向](concepts/product-direction.md)记录长期目标与反馈；[单兵模式与团队协作模式](concepts/solo-and-team-modes.md)解释两种运行方式的边界。
- [提案目录](proposed/README.md)是后续工作状态与决策的主记录，汇总版本分流准则、提案和完成、拒绝或暂缓原因；[PA Board 后续推进路线图](proposed/board-follow-up-roadmap.md)记录未编号的 Board 方向。
- [产品讨论](history/product-discussion.md)、[角色草案](history/team-roles.md)和[团队交互探索](history/team-interaction.md)记录产品立项初期的背景与设计思路。
- [0.6.3](releases/v0.6.3.md)、[0.6.2](releases/v0.6.2.md)、[0.6.1](releases/v0.6.1.md)、[0.6.0](releases/v0.6.0.md)和[0.5.0](releases/v0.5.0.md)记录各版的安装、升级与验证范围。[变更日志](../CHANGELOG.md)列出逐版改动。

## 维护文档

先按读者要完成的事选择文档类型。每项事实、状态或验证结果只在一个主页面维护，其他页面链接过去。

| 目录 | 用途 | 不放什么 |
| --- | --- | --- |
| `tutorials/` | 带新用户逐步完成首次体验，并说明预期结果 | 完整参数手册或多任务运维流程 |
| `guides/` | 帮助特定读者完成具体任务，如部署、开发或配置 | 按字段查找的完整契约 |
| `reference/` | 描述当前可观察行为、配置项、数据结构和运行契约 | 设计理由、未实现计划或历史进度 |
| `concepts/` | 解释产品目标、架构关系、设计理由和当前边界 | 提案状态表、验证日志或发布记录 |
| `proposed/` | 维护提案总目录、状态、验收阶段、决策依据和路线图；已完成或已拒绝提案放在 `proposed/archived/` | 逐版本用户可见变更清单 |
| `validation/` | 保存可复跑的验证方法、验收口径和有日期的实际结果 | 对长期能力的无证据推断 |
| `releases/` | 记录特定版本的交付、下载、升级和验证范围 | 未发布计划或逐日开发流水 |
| `history/` | 保留产品立项早期的讨论和背景，按当时语境阅读 | 当前能力和状态的权威说明 |

仓库根目录的 `README.md` 是初次访问入口；`AGENTS.md` 是开发代理的精简任务路由和硬约束；本页是文档分类、选页和导航的完整索引。模块 README 说明对应代码的所有权、入口和约束；代码是实现行为的依据。`CHANGELOG.md` 记录未发布及逐版本变更，发布说明解释具体版本，提案页持续记录计划和决定，验证页保留验证证据。

新增或改动文档时，先选一种主要文档类型，再从相邻页面链接到它。更新与检查步骤见[开发指南](guides/development.md#同步文档与变更记录)。
