# Playwright 端到端测试

离线浏览器回归（`npm run e2e`）均在临时目录与临时数据库中启动隔离服务（[fixtures/server.ts](fixtures/server.ts)），绝不触碰 `.data/`，不调用付费模型。

## 离线 E2E 规格（`--project=no-agent`）

| 规格文件 | 验证范围 |
| --- | --- |
| [unified-projects.spec.ts](unified-projects.spec.ts) | 单轨 Project / Chat 工作台、右侧协作看板与 Git Spaces 文档内联编辑、真 SSE 增量流式渲染、`DialogBroker` 审批卡片、图片/文件附件、SSE 断线重连、强杀恢复 `interrupted` 与 `actualModel` 展示 |
| [customizations.spec.ts](customizations.spec.ts) | `CustomizationsView` 内置/自定义 `AgentProfile`、Skills 信任与防劫持校验 |
| [team-sandbox-rbac.spec.ts](team-sandbox-rbac.spec.ts) | 团队版隔离沙盒（`PA_REQUIRE_AUTH=1`）多组织、`org_owner` / `org_admin` / `org_member` / `org_viewer` / `super_admin` 跨组织 Spaces 与 Project/Chat RBAC 边界 |
| [board-model-pool-admin.spec.ts](board-model-pool-admin.spec.ts) | 超级管理员常用模型池（`boardModelPool`）保存与不可用已存条目可见性 |

## 实机配置

- 真实模型浏览器/CLI 配置模板见 [live.config.example.json](live.config.example.json)（本地 `live.config.json` 已 gitignore）。
- Playwright 配置见 [playwright.config.ts](playwright.config.ts)。
