# 设计思路

本文补充 Personal Agent（PA）在协作模型、资产沉淀与运行边界上的核心取舍。产品定位、原则与非目标见根目录 [goal-and-requirements.md](../../goal-and-requirements.md)，顶层架构与三环硬边界见 [architecture.md](../../architecture.md)。

## 1. 单会话起手，按需拉起专家协作

日常开发、探索与排查需要低摩擦的单会话直连；复杂需求、跨领域评估与独立验收又需要多视角并行和不同模型交叉校验。PA 采用单一执行底座 `UnifiedChatRuntime`：

- **默认轻盈**：每条 `Chat` 对应一条持久 Pi RPC 会话（`--session` + `session_compact`），零额外编排开销。
- **按需扩展**：当任务需要分工或独立把关时，主会话按需通过 `board_spawn` 基于 `AgentProfile` 派生分身在 `UnifiedBoard` 上协作，经 `board-scheduler` 与 `workspace-write-queue` 保证异仓/只读并行、同仓写串行，并生成可回溯的跨模型 `ReviewEvidence`。
- **不强加流程**：不需要多专家时，无需配置阵型或切换模式。

## 2. 用 Git 资产实现“越用越好”

PA 不在数据库里构建黑盒记忆表，而是把经验复利拆解为三层人类可审阅、可版本化的真实资产：

| 层次 | 载体 | 作用 |
| --- | --- | --- |
| **意图与方案资产** | **Git Spaces**（`.data/spaces/` 独立 Git 仓库）与代码旁分形 **`SPEC.md`** | 承载正式方案、验收结论、提交历史、Unified Diff 与版本反馈，避免重要决策淹没在聊天流中 |
| **方法与脚本资产** | 磁盘标准 Pi **`SKILL.md` + `scripts/*`**（经 `propose_skill` 沉淀） | 跑通的流程与确定性脚本经人工确认落盘，下一轮由 Pi `--skill` 原生发现，由 `skill_trust_policies` 四步信任门禁治理 |
| **运行摩擦证据** | 确定性 **`Session Insights`** | 零模型成本扫描真实 Pi `.jsonl` 会话日志，暴露反复失败的命令、返工热点与高成本调用，为改进 Skill 与工作流提供事实依据 |

## 3. 顺着 Pi 纹理生长（喂养而不自造）

PA 坚持不在 Pi 之外另建平行 Agent 框架：

- **精确喂养**：通过标准 Skills、便携 `pi-extensions`、Space 上下文和精确 `--tools` 传参塑造能力。
- **保护 Prompt Cache**：绝不动态拼接 `Active tools:` 清单或随意覆写完整 `systemPrompt`，避免无谓的缓存失效。
- **能力边界靠结构落实**：工具白名单、脚本 `tool_call` 门禁、`DialogBroker` 人机确认、组织与工作区 ACL 均由服务端与 Pi 扩展钩子强制执行，不靠提示词声明替代。
- **诚实面对安全边界**：应用层工具白名单与组织 ACL 不构成操作系统级沙箱；Pi 及其工具以宿主机系统账号权限运行（详见 [SECURITY.md](../../SECURITY.md)）。
