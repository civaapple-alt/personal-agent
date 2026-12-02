# 0.10.0 统一引擎与核心链路真实模型验证记录

- **日期**：2026-12-02
- **运行环境**：macOS / Node.js 26.10.0 / 本机 `pi 1.7.0`
- **授权配置**：依据 [live.config.example.json](../../e2e/live.config.example.json) 默认档与跨模型档：
  - 主模型：`kimi-coding/kimi-for-coding`（`thinkingLevel: high`）
  - 独立审验子模型：`opencode-go/deepseek-v4.1-flash`（`thinkingLevel: high`）

## 1. 核心运行时 `e2e:live` 真实模型结果

| 场景 | 命令 | 模型 | 耗时 | 结论 | 关键观察 |
| --- | --- | --- | --- | --- | --- |
| `rpc` | `npm run e2e:live -- --scenario rpc` | `kimi-coding/kimi-for-coding` (`high`) | 4,250 ms | **PASS** | 真实 Pi RPC 子进程握手、调用 `read` 工具并干净退出 |
| `pi-native` | `npm run e2e:live -- --scenario pi-native` | `kimi-coding/kimi-for-coding` (`high`) | 14,690 ms | **PASS** | `[docs]` 通过 `<pa_docs>` 原生读取 `examples/README.md` 报告全部 3 个示例；`[ux]` 完成 `visualize` 与 `suggest_next_steps`（持久化 3 个 chip） |
| `rsi` | `npm run e2e:live -- --scenario rsi` | `kimi-coding/kimi-for-coding` (`high`) | 17,333 ms | **PASS** | 四步信任闭环（`propose_skill` → 首次 `bash` 触发 `confirm` 对话框并晋级 → 再次运行 0 对话框自主放行，共 6 次工具调用、0 异常） |

## 2. `0.10.0` 统一引擎真实模型协作样本（直做 vs 跨模型独立审验）

通过 `createPiRpcUnifiedExecutor` + `runUnifiedTurn` 在隔离临时仓库与 SQLite（`PA10`）中运行两组样本：

| 样本 | 路径 | 耗时 | 公告板帖数 | `TaskRun` 数 | 实测结论 |
| --- | --- | --- | --- | --- | --- |
| Direct（直做） | Main (`kimi-coding/kimi-for-coding`) | 1,576 ms | 0 | 1 | `usedBoardCollaboration: false`，直接回复 `17 乘以 23 等于 391。`，零调度开销 |
| Board + 独立审验 | Main (`kimi-coding/kimi-for-coding`) + `reviewer-calc` (`opencode-go/deepseek-v4.1-flash`, `high`) | 75,346 ms | 4 | 4（2 Main + 2 Reviewer） | `usedBoardCollaboration: true`、`circuitBroken: false`；Main 正确调用 `board_add` 拉起只读 `reviewer`（`tools: read,grep,find,ls,bash`，无 `edit`/`write`），`reviewer-calc` 经 `runtime_ready` 记录真实模型 `opencode-go/deepseek-v4.1-flash (high)`，定位出 `calc.ts:4` `/10` 替代 `/100` 的严重缺陷并通过 `board_post` 向 `@main` 汇报；宿主自动记录 `review_evidence`（`freshnessStatus: fresh`、`independenceStatus: unconfirmed`、含非沙箱声明），最终由 Main 汇总收口 |

## 3. 实机发现与顺手修复

- **实机暴露的问题**：在首轮统一引擎实机样本中，子 Agent 的 `TaskRun.actualModel` 已正确记录 `opencode-go/deepseek-v4.1-flash (high)`，但 `unified-runner.ts` 在 Main 回合调用 `transitionTaskRunStatus` 时遗漏透传 `actualModel: outcome.actualModel`，导致 Main 的 `actualModel` 显示为 `null`。
- **修复与复测**：已在 [unified-runner.ts](../../packages/server/src/orchestrator/unified/unified-runner.ts) 为 Main 回合的全部终态转换补齐 `actualModel: outcome.actualModel`；复跑真实模型校验（2,210 ms）确认 Main `TaskRun.actualModel` 正确记录 `{ provider: "kimi-coding", model: "kimi-for-coding", thinkingLevel: "high" }`。

## 4. 验证边界

上述结果证明本机 `pi 1.7.0` 下 `0.10.0` 统一引擎的 2 工具面、跨供应商模型调度、宿主审验元数据与四步信任链路在单次受控样本中可真实闭环；不构成对外部模型在任意复杂仓库下的长期无人值守可靠性保证。
