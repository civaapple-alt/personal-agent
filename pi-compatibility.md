# Personal Agent — Pi 兼容性与适配移除门禁

本表集中登记 PA 针对本机 **Pi CLI / RPC / 扩展钩子**的宿主侧适配点与**移除条件**（上限 80 行，由 `npm run check:agent-text` 强制执行）。Pi 契约红线由 `npm run check:pi-contract` 静态强制，不在此复述。

| 适配 ID | 现象 / 原因 | 当前宿主处理 | 移除或升级门禁 |
| --- | --- | --- | --- |
| `pi-offline-default` | Pi 启动默认联网检查更新与模型目录，受限环境会拖慢启动 | 统一执行路径未强制 `--offline`；各发现路径需分别核实 | 上游 Pi 提供非阻塞启动检查且不影响离线启动时复评 |
| `pi-local-resources-tristate` | 个人模式期望继承 `~/.pi` / `~/.agents`，团队部署需防止宿主机资源泄漏 | 隔离模式传 `--no-skills --no-prompt-templates --no-context-files --no-approve`，受信任工作区资源显式装配 | 架构级安全边界，长期保留 |
| `pi-pa-local-skill-copies` | 技能组和 Claude 插件非原生 Pi 包，`pi install` 无法发现其中技能 | 添加后复制到 `~/.pi/agent/skills/pa-local/<市场>/<插件>/`，个人模式靠 Pi 递归扫描发现；取消仅删副本 | Pi 能直接安装发现这类目录，或不再递归扫描 `agent/skills` 时移除 |
| `pi-workflow-section-active` | `before_agent_start` 返回整段 `systemPrompt` 会破坏 Prompt Cache | `pa-extensions/workflow/pi` 仅对 `role === "main"` 原地写入 `event.systemPromptOptions.sections["pa-workflow"]` | 长期不变量（上游修改 `sections` 签名时同步更新） |
| `pi-s6-tool-cards` | 需要在运行记录中持久展示结构化工具结果 | 精确装配 `visualize` / `suggest_next_steps` / `ask_user_question`，在 `tool_execution_end` 记录精简展示参数 | Pi 原生提供等价可持久工具展示并支持裁剪时复评 |
| `pi-ask-user-question-batch` | 同一模型消息中混合提问与其他工具调用需隔离批次 | 引入便携 `ask_user_question` 扩展（仅装配于有对话处理器的 Main 会话） | 上游原生提供等价批次语义时复评 |
| `pa-ask-card-inline-other` | Pi `ui.select` 不能携带自由文本，且上游无单题跳过 | 前端内联「其他」经 `followUpInput` 自动应答紧随的 `input` 框；扩展本地增加保留项 `Skip` | Pi 选择框原生支持自由文本或单题跳过时移除 |

## 升级验证

升级本机 Pi CLI 或修改传给 Pi 的 flags/钩子后，依次运行 `npm run check`、`npm test`，涉及真实 RPC/Skill/压缩时补跑 `npm run demo:rpc` 与 `npm run demo:unified`。
