# 安装与首次运行

在自己的电脑上启动 Personal Agent 工作台，绑定一个本地仓库并完成第一次对话与资料空间保存。要部署给多人共享的团队服务器，请看 [团队管理指南](../guides/team-administration.md)；要参与源码开发，请从 [开发指南](../guides/development.md) 开始。

## 1. 准备环境

安装 **Node.js `>=22.19.0`** 与 Git（从源码启动还需 npm）：

```bash
node --version
git --version
```

## 2. 安装本地 Pi CLI 并配置模型

如果只想先浏览界面，可直接跳到第 3 步；发送第一条 AI 消息前需完成以下配置：

1. 按 [Pi 官网](https://pi.dev/) 安装 Pi CLI。
2. 在启动工作台的同一终端运行 `pi --version` 确认命令可用，再运行 `pi` 进入交互界面。
3. 使用 `/login` 完成模型提供商认证，用 `/model` 确认可用模型。
4. 工作台默认沿用该系统账号下 Pi 的当前模型；你也可以在对话或专家画像（`AgentProfile`）中单独指定模型。

## 3. 启动工作台

### 从预构建包启动

打开 [v0.10.1 发布页](https://github.com/civaapple-alt/personal-agent/releases/tag/v0.10.1)，下载 `personal-agent-0.10.1-prebuilt.tar.gz`，解压后直接用 Node.js 启动：

```bash
tar -xzf personal-agent-0.10.1-prebuilt.tar.gz
cd personal-agent-0.10.1
node apps/cli/dist/main.js
```

### 从源码启动

克隆仓库、安装依赖并运行 `npm run start:web`（会自动构建前端并启动服务端）：

```bash
git clone --branch v0.10.1 https://github.com/civaapple-alt/personal-agent.git
cd personal-agent
npm ci
npm run start:web
```

终端输出监听地址后，在浏览器打开 `http://127.0.0.1:4310`。本机回环默认以个人模式免登录进入，运行数据保存在启动目录 `.data/`；按 `Ctrl+C` 停止服务。

> **本地资源发现（`PA_LOCAL_PI_RESOURCES=auto`）**：本机个人模式默认继承 `~/.pi`、`~/.agents` 与 `pi install` 已装包，同时传 `--offline` 关闭启动期联网检查。详情见 [PA 传给 Pi 的常用 CLI 参数说明](../reference/configuration.md#pa-传给-pi-的常用-cli-参数说明)。

## 4. 发起第一次任务

1. **登记工作区**：在左侧「工作区（Workspaces）」登记一个你自己的本地 Git 仓库路径。
2. **创建项目与对话**：新建一个 `Project` 并绑定该工作区，在主对话（`Chat`）直接输入你的目标或问题——日常任务走单会话直做，零额外流程摩擦。
3. **按需拉起多专家协作与审验**：当任务需要多视角分工或独立验收时，直接在对话中要求启用协作公告板（`UnifiedBoard`），主会话会从 `AgentProfile`（内置 `scout`、`planner`、`worker`、`reviewer` 或自定义画像）按需派生分身并行处理，并支持跨模型独立审验（`ReviewEvidence`）。
4. **沉淀到 Git Spaces 与 Skills**：将正式方案保存到 Git 资料空间留存 Commit 与 Diff；把跑通的可复用流程或脚本经 `propose_skill` 沉淀并在「定制与信任（Customizations / Settings）」按四步信任管理。

更多日常操作见 [工作台使用指南](../guides/user-guide.md) 与 [工作台功能速查](../reference/workbench-quick-reference.md)。

## 5. 处理常见启动问题

| 现象 | 处理方式 |
| --- | --- |
| 提示缺少 `apps/cli/dist/main.js` | 确认已进入预构建包根目录；源码仓请执行 `npm run start:web`（或先 `npm run build`） |
| Node 报告不支持 `node:sqlite` 或 TypeScript | 运行 `node --version`，确认版本 `>=22.19.0` |
| 端口 `4310` 被占用 | 停止旧实例，或设置 `PORT=<端口>` 后重启（见 [启动共享服务](../guides/team-administration.md#启动共享服务)） |
| 页面可打开但发送消息报找不到 `pi` | 在启动服务的同一终端检查 `pi --version` 并修正 `PATH` 后重启 |
| 模型或认证报错 | 在本机 Pi 终端核对 `/login` 认证状态与可用模型，更新后重试 |

更换版本或迁移数据前，请先按 [保存与备份运行资料](../guides/team-administration.md#保存与备份运行资料) 备份 `.data/`。
