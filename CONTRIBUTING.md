# 贡献指南

欢迎提交错误修复、文档与 Skill/扩展改进。发现问题可以先在 [GitHub Issues](https://github.com/civaapple-alt/personal-agent/issues) 搜索已有报告；安全问题请走 [私密报告入口](SECURITY.md#报告安全问题)。

## 报告问题

- 写明版本号或提交、操作系统、Node.js 版本，以及使用源码还是预构建包。涉及 AI 执行时，附上 Pi 版本与模型配置。
- 给出最短复现步骤，写清期望结果和实际结果，指出问题发生在登录、Project/Chat 对话、Board 协作、Space 交付或续接的哪一步。
- 附上必要的脱敏日志、配置和截图。使用合成数据复现时，请给出可重复步骤；提交前移除密钥、邀请令牌、会话原文和私有业务资料。

提议新功能时，描述工作场景、当前障碍和验收方式。涉及新子系统、依赖或扩大权限的改动，先说明接口、边界与验证方法，并对照 [architecture.md](architecture.md) 确认是否符合架构与非目标边界。

## 提交代码或文档

1. 先在 GitHub 创建本仓库的 fork，再克隆到本机。按 [开发指南](docs/guides/development.md#准备本地环境) 安装依赖并启动工作台。
2. 从 `main` 创建分支，查阅 [architecture.md](architecture.md) 与 [docs/README.md](docs/README.md) 了解架构取舍与文档索引。
3. 运行 [与改动对应的检查](docs/guides/development.md#选择验证范围)。修改迁移、权限或写入行为时，使用临时数据库、工作区和会话验证，保护现有用户数据。
4. 仅在改变重大架构取舍或新增 Pi 适配时更新 [architecture.md](architecture.md) 或 [pi-compatibility.md](pi-compatibility.md)；把用户可见变化加入 [CHANGELOG.md](CHANGELOG.md) 的 `Unreleased`。
5. 推送到自己的 fork 并向本仓库 `main` 提交 Pull Request，写明问题、改动、实际执行的验证及尚未验证的边界。

会话权限、同仓写队列、独立审验与空间隔离规则均由服务端与编排模块落实；修改这些行为时，请同时检查运行链路、权限和回归测试。

## Git 提交规范

提交标题使用 `type(scope): 简短描述`，例如 `fix(web): keep unified board run status accurate`。`type` 常用 `feat`、`fix`、`docs`、`refactor`、`test`、`chore` 和 `release`；`scope` 标明主要模块或范围，例如 `web`、`server`、`pi-rpc`、`proposed` 或 `docs`。跨模块改动选择能概括主要行为的范围，不必逐个列出文件。

标题后空一行写正文，说明改动解决的问题、主要行为变化和实际执行的验证；有未验证的重要行为时一并说明。文档改动可只记录适用的文档检查；不要把未执行的检查写成通过。

```text
fix(server): keep workspace write queue scoped per repository

Serialize concurrent unified-board write runs on the same repository while keeping read-only and cross-repo runs parallel.

Verification: npm run check, npm test.
```

将同一可审阅的行为及必要的测试和文档放在一起；无关改动分开提交。提交前确认范围和工作区状态；已推送的历史不要擅自改写。

## 贡献扩展与 Skill

- 便携 Pi 扩展位于 [pi-extensions/](pi-extensions/README.md)（零 `@pa/*` 宿主依赖，可直接用于原生 `pi`）；PA 宿主双半边扩展与内置工作流 Skill 位于 [pa-extensions/](pa-extensions/README.md)。
- 编写 Skill 时写清触发条件（`description`）、可执行步骤、依赖工具与约束边界，并移除任何私有业务背景。
- 改编第三方内容前核对其许可、保留原归属，并将来源与许可写入 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 使用 AI 辅助贡献

提交者需要复核改动、来源和测试结果。涉及真实模型验证时，分别报告任务是否执行、观察到哪些工具行为，以及结果是否经过独立审阅；发布验证记录前先脱敏。

## 许可

提交到本项目的原创贡献按 [MIT](LICENSE) 提供。第三方材料沿用原许可，请在提交前确认有权贡献。
