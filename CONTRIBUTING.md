# 贡献指南

欢迎提交错误修复、文档和岗位方法。发现问题可以先在 [GitHub Issues](https://github.com/civaapple-alt/personal-agent/issues)搜索已有报告。安全问题请走[私密报告入口](SECURITY.md#报告安全问题)。

## 报告问题

- 写明版本号或提交、操作系统、Node.js 版本，以及使用源码还是预构建包。涉及 AI 执行时，附上 Pi 版本和参与岗位的模型配置。
- 给出最短复现步骤，写清期望结果和实际结果。指出问题发生在登录、讨论、派发、交付或续接的哪一步。
- 附上必要的脱敏日志、配置和截图。使用合成数据复现时，请给出可重复的步骤。提交前移除密钥、邀请令牌、会话原文和客户资料。

提议新功能时，描述遇到问题的工作场景、当前障碍和怎样判断改动有效。涉及新子系统、依赖或扩大权限的改动，请先说明接口、数据边界及验证方法，便于维护者评估。

## 提交代码或文档

1. 先在 GitHub 创建本仓库的 fork，再将 fork 克隆到本机。按照[开发指南](docs/guides/development.md#准备本地环境)安装依赖并启动本地工作台。
2. 从 `main` 创建分支。按[模块入口](docs/guides/development.md#找到行为所属模块)定位代码，或按[文档分类](docs/README.md#维护文档)找需要更新的文档。
3. 运行[与改动对应的检查](docs/guides/development.md#选择验证范围)。修改迁移、权限或写入行为时，使用临时数据库、工作区和会话验证，保留现有用户数据。
4. 更新受影响的文档。把用户可见的变化加入 [CHANGELOG.md](CHANGELOG.md) 的 Unreleased。
5. 将分支推到自己的 fork，向本仓库的 `main` 提交 Pull Request。写明问题、改动、实际执行的验证及尚需确认的行为。改动界面时可附脱敏截图。

会话权限、委托和成果发布的规则由编排与工具桥接执行。修改这些行为时，请同时检查运行链路、权限和相应回归。

## Git 提交规范

提交标题使用 `type(scope): 简短描述`，例如 `fix(web): keep Lead participant status accurate`。`type` 表示改动类型，常用 `feat`、`fix`、`docs`、`refactor`、`test`、`chore` 和 `release`；`scope` 标明主要模块或范围，例如 `web`、`server`、`pi-rpc`、`proposed` 或 `collaboration`。跨模块改动选择能概括主要行为的范围，不必逐个列出文件。

标题后空一行写正文，说明改动解决的问题、主要行为变化和实际执行的验证；有未验证的重要行为时一并说明。文档改动可只记录适用的文档检查。不要把未执行的检查写成通过。

```text
fix(web): keep Lead participant status accurate

Use active delegations instead of recent logs to identify members who are still working.

Verification: npm run check, npm run build, npm test, and Lead browser tests.
```

将同一可审阅的行为及必要的测试和文档放在一起；无关改动分开提交。整理本地提交前先确认范围和工作区状态；已推送的历史不要擅自改写。

## 贡献岗位与 Skill

共享岗位定义位于 [roles](roles/README.md)，内置岗位方法包位于 [pi-extensions/role-skills](pi-extensions/role-skills/README.md)。如果从工作台导出岗位，提交前先检查说明、工具配置和文件路径，并移除私有业务背景。

为岗位写清核心职责、职责边界、工具、协作方式与交付检查。为 Skill 写清可执行步骤及实际依赖。用合成任务说明期望结果，并附上验证记录。

改编第三方内容前，核对其许可，保留原归属，将来源和改编范围写入 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 使用 AI 辅助贡献

提交者需要复核改动、来源和测试结果。对真实模型验证，分别报告任务是否执行、观察到哪些工具行为，以及成果质量是否经过独立审阅。发布验证记录前先脱敏。

## 许可

提交到本项目的原创贡献按 [MIT](LICENSE) 提供。第三方材料沿用原许可，请在提交前确认有权贡献。
