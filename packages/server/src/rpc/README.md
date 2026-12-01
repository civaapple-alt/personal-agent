# Pi RPC 与团队工具桥接

此目录维护宿主侧 Pi RPC 和团队工具桥接。Pi 内运行的扩展和依赖约定见 [Pi 扩展](../../../../pi-extensions/README.md)。

| 文件 | 改动入口与约束 |
| --- | --- |
| [pi-rpc-worker.ts](pi-rpc-worker.ts) | 启动/停止 Pi，关联命令 ID，转发事件、处理对话和等待收尾；支持 `suspendIdleTimeout()` 在宿主桥接耗时期间暂停空闲看门狗，同一实例拒绝重叠 `runPromptAndWait` 并通过拦截器保持运行期 `setDialogHandler` 动态更新不被覆盖。`sessionFile` 必须是编排核选定的文件 |
| [pi-packages.ts](pi-packages.ts) | 调用 Pi 的安装与列表命令，解析服务账号的用户包路径 |
| [jsonl.ts](jsonl.ts) | 严格按 LF 分帧，保留 JSON 字符串里的 Unicode 分隔符 |
| [prompt-usage.ts](prompt-usage.ts) | 汇总 Pi 已报告的输入及缓存读写 token，单独保留第一个有效请求的统计 |
| [types.ts](types.ts) | 本项目消费的 Pi 命令、事件与对话协议；先核实 Pi 实际语义再改 |
| [pa-extensions/*](../../../../pa-extensions/README.md) | PA 按权限按需挂载 `worker-runtime`、`space`、`delegation`、`skill-capture` 等宿主扩展，通过当轮桥接调用 PA 并核查实际工具 |
| [human-question](../../../../pi-extensions/human-question/README.md) | 注册 `request_clarification` 并使用同一桥接。独立 Pi 会话使用原生问答交互 |
| [unified-board](../../../../pi-extensions/unified-board/README.md) | `0.10.0` 极简 2 工具公告板扩展（`board_add` / `board_post`） |
| [team-tool-bridge.ts](team-tool-bridge.ts) | 每轮执行专用的 loopback HTTP、bearer token、参数校验、调用 ID 去重和取消。宿主校验 `delegate_to_member`（含 `handoffDocumentIds` 预检）、`read_space`/`save_space_page`、`propose_skill`、`read_team_roles`/`propose_role` 与 `request_clarification` 的权限与边界，并拒绝内部成员发布及旁听模式提案 |

`agent_settled` 表示执行收尾，不能据此自动生成交付；`disposition: handled` 不等待 settled。
RPC 的 `steer` 等方法也不代表网页已有运行中插话。模型错误不能伪装为空正文成功。

工具调用者的事项、成员与工作区由 [编排核](../orchestrator/README.md)绑定，模型参数不能改写身份。
文档发布参数为 `sourcePath` 或 `content` 二选一：文件来源只允许 `document`，校验后由宿主读取；桥接拒绝同时传两份正文来源，不自行猜测正文对应哪个文件。文件快照与提交校验属于编排模块。
岗位启动时通过握手核查实际工具清单。源码启动与预构建包使用相同的 `pi-extensions/` 入口。

常规本机任务由 Pi 发现已启用的用户资源，以及可信工作区的项目资源。宿主通过 HTTP 调用者和监听范围选择资源策略，并让两种策略使用独立的 Pi 会话。 [资源装配策略](../../../../docs/reference/configuration.md#cli-启动与能力装配)

从仓库根运行 `node --test test/pi-rpc-worker.test.ts test/team-tool-bridge.test.ts`。
它们使用本地受控进程/扩展，不消耗真实模型；整条生产委托路径还需 [continuity 测试](../../../../test/README.md)，有限真实 Pi 验证见 [demo](../demo/README.md)。
