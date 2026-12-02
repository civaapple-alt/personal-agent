# 开发指南

本文档面向参与 Personal Agent（PA）源码与文档开发的贡献者。开发代理请先读根目录 [AGENTS.md](../../AGENTS.md)，顶层架构与技术栈见 [architecture.md](../../architecture.md)，提交流程见 [CONTRIBUTING.md](../../CONTRIBUTING.md)。

## 准备本地环境

环境要求：**Node.js `>=22.19.0`**、npm 与 Git；运行实机模型演示需本机安装 [Pi CLI](https://pi.dev/) 并配置模型认证。

```bash
git clone https://github.com/civaapple-alt/personal-agent.git
cd personal-agent
npm install
npm run start:web
```

`npm run start:web` 会自动构建前端（`apps/web/dist/`）并直接以 Node 原生 TypeScript 运行 `apps/cli/src/main.ts`，监听 `http://127.0.0.1:4310`（默认使用 `.data/`）。

## 团队版一键验证沙盒

验证多账号、组织 RBAC、权限隔离或资料空间 Git 版本时，不要污染 `.data/`，直接启动隔离团队沙盒：

```bash
npm run start:team:sandbox
```

该脚本在临时目录初始化数据库与 Git 资料空间（默认端口 `4399`，`PA_REQUIRE_AUTH=1`），内置多组织与全角色测试账号（`super_admin`、`org_owner`、`org_admin`、`org_member`、`org_viewer`），终端启动日志会打印完整测试账号与密码。

## 找到行为所属模块

所有核心模块均维护了与源码并置的分形 `SPEC.md`，先读所属 `SPEC.md` 再进入实现：

- **Wire 契约与校验**：[packages/contracts/SPEC.md](../../packages/contracts/SPEC.md)
- **Pi RPC 底层原语**：[packages/pi-rpc/SPEC.md](../../packages/pi-rpc/SPEC.md)
- **引擎宿主与单轨编排**：[packages/server/SPEC.md](../../packages/server/SPEC.md)（子规范：`orchestrator`、`storage`、`server`、`rpc`、`extensions`）
- **网页工作台（React 19）**：[apps/web/SPEC.md](../../apps/web/SPEC.md) 与 [UI 设计系统](../reference/ui-design-system.md)
- **扩展体系**：[pa-extensions/SPEC.md](../../pa-extensions/SPEC.md) 与 [pi-extensions/SPEC.md](../../pi-extensions/SPEC.md)

## 选择验证范围

日常开发先跑最小相关检查，可用只读推荐器获取建议：`npm run verify:recommend`。提交前按改动类型选择门禁：

| 改动范围 | 必跑命令 | 说明 |
| --- | --- | --- |
| **纯文档或 Spec 改动** | `npm run check:docs` | 校验相对链接、锚点、脚本引用、根导航可达性、Spec 图完整性与活文档防漂移词表 |
| **常规代码改动** | `npm run check`、`npm run build`、`npm test` | `check` 依次执行 Biome Lint、TypeScript 类型检查、三环边界（`check:boundaries`）、CSS 令牌（`check:css`）、文件规模（`check:sizes`）与 Pi 契约零豁免（`check:pi-contract`） |
| **启动入口或打包改动** | `npm run build`、`npm run check:startup`、`npm run check:opensource` | 使用临时数据库验证源码入口与预构建入口 `apps/cli/dist/main.js` |
| **前端交互与页面流改动** | `npm run e2e` | 运行无真实模型的 Playwright 浏览器端到端套件（详见 [e2e/README.md](../../e2e/README.md)） |
| **真实 Pi 握手、Skill 或单轨执行改动** | `npm run demo:rpc`、`npm run demo:unified`（按需 `npm run e2e:live`） | 调用本机真实 Pi 与模型提供商，不可用离线 fixture 冒充实机证明 |

## 同步文档与变更记录

- 改动模块公开面、依赖边界或不变量时，在同一变更中同步更新对应 `SPEC.md`。
- 新增对 Pi 的宿主侧适配时，同步登记在 [pi-compatibility.md](../../pi-compatibility.md)。
- 参数或表结构变化同步更新 [配置参考](../reference/configuration.md) 或 [SQLite 库表设计参考](../reference/database-schema.md)。
- 用户可见变更记录在 [CHANGELOG.md](../../CHANGELOG.md) 的 `Unreleased` 段，改动完成后运行 `npm run check:docs`。
