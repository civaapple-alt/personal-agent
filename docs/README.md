# Personal Agent 文档索引

本仓库遵循最小文档原则：可由类型、lint 或测试强制的规则不写进文档；文档只保留**代码读不出来的重大架构取舍、外部适配移除门禁与人类操作指南**。

## 核心文档

| 文档 | 用途 |
| --- | --- |
| [README.md](../README.md) | 快速开始与仓库概览 |
| [architecture.md](../architecture.md) | 顶层架构决策（为什么这么选、放弃了什么）与明确非目标 |
| [pi-compatibility.md](../pi-compatibility.md) | 本机 Pi CLI / RPC 适配点与移除门禁 |
| [AGENTS.md](../AGENTS.md) | Agent 极简入口与安全红线 |
| [CONTRIBUTING.md](../CONTRIBUTING.md) / [SECURITY.md](../SECURITY.md) | 贡献流程与安全边界 |

## 使用、部署与开发指南

| 文档 | 用途 |
| --- | --- |
| [安装与首次运行](tutorials/getting-started.md) | 本机源码启动与预构建包安装 |
| [工作台使用指南](guides/user-guide.md) | Project、Chat、子代理、Spaces 与 Customizations 日常使用 |
| [团队部署与管理指南](guides/team-administration.md) | `PA_REQUIRE_AUTH=1`、组织 RBAC、升级与备份 |
| [联网搜索配置](guides/web-search.md) | Web Search 密钥与测试配置 |
| [开发指南](guides/development.md) | 本地开发、构建与验证命令 |
| [配置参考](reference/configuration.md) | 环境变量与运行时配置项 |
| [UI 设计方向与布局取舍](reference/ui-design-system.md) | 视觉基调、信息密度与组件边界（1 页精简版） |
| [存储边界与核心库表关系](reference/database-schema.md) | 三存储分工、实体关系图与关键不变量（1 页精简版） |

## 测试、脚本与发布记录

- 离线测试清单：[test/README.md](../test/README.md) · 浏览器 E2E：[e2e/README.md](../e2e/README.md) · 脚本说明：[scripts/README.md](../scripts/README.md)
- 发布历史：[CHANGELOG.md](../CHANGELOG.md) 与 `docs/releases/`
