# 配置参考

本文档记录 Personal Agent（PA）的环境变量、默认存储路径、Pi CLI 启动参数、资源发现三态策略与工作区信任边界。部署共享团队服务见 [团队管理指南](../guides/team-administration.md)，Pi 兼容性适配见 [pi-compatibility.md](../../pi-compatibility.md)。

## 1. 服务与认证环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址；团队部署监听非回环地址时必须同时开启 `PA_REQUIRE_AUTH=1` |
| `PORT` | `4310` | HTTP/SSE 监听端口（团队沙盒脚本默认 `4399`） |
| `PA_REQUIRE_AUTH` | `0`（本机回环免登录） | 设为 `1` 开启多账号注册审核、登录会话、组织 RBAC 与工作区授权 |
| `PA_DATA_DIR` | `<cwd>/.data` | 运行期数据根目录，包含 SQLite、Git 资料空间、Pi 会话与上传附件 |
| `PA_DB_PATH` | `<PA_DATA_DIR>/personal-agent.db` | SQLite 数据库文件路径（`user_version = 1001`） |
| `PA_SESSION_DIR` | `<PA_DATA_DIR>/pi-sessions` | Pi 会话 `.jsonl` 文件目录 |
| `PA_LOCAL_PI_RESOURCES` | `auto` | 本机 Pi 资源继承三态：`auto`（个人回环继承 `~/.pi` 与 `~/.agents`，团队鉴权模式关闭）、`always`（强制继承）、`never`（强制隔离） |
| `PA_PI_BIN` | `pi` | 指定 Pi CLI 可执行文件路径 |

## 2. 目录结构与默认存储位置

运行期私有数据默认位于启动目录下的 `.data/`（不入 Git 仓库）：

```text
.data/
├── personal-agent.db   # SQLite 26 张表（元数据、RBAC、Project/Chat/Board/Run/ReviewEvidence、Skill 信任）
├── spaces/             # 独立 Git 资料空间（orgs/、workspaces/、users/、custom/）
├── pi-sessions/        # 持久 Pi 会话 JSONL 文件
├── skills/             # 经 propose_skill 确认落盘的标准 SKILL.md + scripts/*
├── uploads/            # 对话上传的图片与文本附件
└── team-workspaces/    # 团队托管克隆的 Git 工作区（可重建）
```

修改 `PA_DB_PATH` 后，会话与空间目录仍按各自路径或 `PA_DATA_DIR` 解析；迁移前请按 [保存与备份运行资料](../guides/team-administration.md#保存与备份运行资料) 完整备份。

## CLI 启动与能力装配

PA 通过 `@pa/pi-rpc` 拉起 `pi --mode rpc` 子进程执行每条 `Chat` 与 `UnifiedBoard` 分身任务，坚持“喂养而不自造”：

- **静态工具白名单**：按主会话或 `AgentProfile.tools_json` 精确传入 `--tools`，严禁 `--tools *` 或运行期覆写白名单（由 `npm run check:pi-contract` 全仓 0 豁免校验）。
- **原生 Skill 与扩展发现**：通过 `--skill` 与 `-e` 传入 PA 宿主扩展及工作区/用户级 Skills；尊重 `disable-model-invocation: true`，手动 Skill 通过 `get_commands` 暴露给用户显式 `/skill:*` 调用。
- **模型选择优先级**：按 `Chat` / `AgentProfile`（含 `org_agent_profile_overrides`）→ 平台默认模型 → 服务账号下 Pi 默认模型依次解析；若超级管理员在平台安全边界配置了非空常用模型池，则统一按该模型池过滤可选目录。

### PA 传给 Pi 的常用 CLI 参数说明

| 参数 | 用途与行为 |
| --- | --- |
| `--mode rpc` | 以 JSONL RPC 协议运行 Pi 子进程，支持流式事件、中断与 `ctx.ui` 对话框桥接 |
| `--session <path>` | 绑定确切持久会话文件，配合 `session_compact` 实现长会话压缩续接 |
| `--tools <list>` | 精确限定本轮可用工具白名单 |
| `--offline` | 关闭启动期联网检查，避免受限网络或离线环境阻塞，同时不影响本地资源发现 |
| `--skill <dir>` / `-e <ext>` | 装配 PA 扩展与受控 Skill 目录 |
| `--no-extensions` | 在隔离模式或只读检查场景下关闭隐式扩展自动加载 |
| `--approve` | 仅在经信任授权的本地工作区按需启用，使 Pi 加载该仓库的 `.pi/` 与 `.agents/` 资源 |

## 项目信任与文件访问

- **工作区信任**：本机个人模式下，绑定本地业务工作区时按 Pi 原生信任记录（`~/.pi/agent/trust.json`）决定是否加载仓库自带 `.pi/` 与 `.agents/` 资源；明确拒绝的目录严格尊重拒绝。
- **跨仓库参考**：在对话中引用宿主机可读的其他目录作为只读参考时，不需要信任该目录；但任何带写入或命令执行能力的工具仍以服务账号系统权限运行。
- **安全红线**：应用层工具白名单与组织 ACL 不构成操作系统级沙箱；生产或团队共享部署前请务必核对 [SECURITY.md](../../SECURITY.md)。
