# P-1010 实机真模型验证记录

本文档记录 [P-1010](../proposed/p-1010.md)（S1–S4 全部切片）在本机已登录 `pi` CLI + 真实 LLM API 下的端到端验证结果。所有验证均在隔离临时目录与临时数据库中执行，不触碰 `.data/`。

## 验证环境

- **日期**：2026-12-02
- **代码基线**：`main`（S1 `6892b6f` → S2 `fbdc0a5` → S3 `5a0ecbc` → S4 `74e8cbd` + `appendTaskRunArtifacts` 同 `docId` 去重修正）
- **真实模型配置**（选自 [e2e/live.config.example.json](../../e2e/live.config.example.json) `default` 档位）：
  - `provider`: `kimi-coding`
  - `model`: `kimi-for-coding`
  - `thinkingLevel`: `high`（Pi 实测返回）

## 1. 官方统一冒烟：`npm run demo:unified`

命令：

```bash
npm run demo:unified -- --provider kimi-coding --model kimi-for-coding --thinking low
```

结果（**PASS**）：

- `status`: `completed`
- `actualModel`: `kimi-coding/kimi-for-coding`（`thinkingLevel: "high"`）
- 真实调用 `save_space_page` 落盘至无 Git 目录隔离空间 `main/docs/doc_*.md`（标题 `Unified Smoke Note`，正文含 `UNIFIED_SPACE_OK`）
- SSE 实时推送 60 条增量与状态事件。

## 2. P-1010 三大核心链路真机联调

在隔离临时目录中启动 `UnifiedChatRuntime` + 真实 `pi --mode rpc` 子进程，依次验证 3 个真实模型场景（全部 **PASS**）：

| 场景 | 验证目标 | 真实运行证据 | 结论 |
| --- | --- | --- | --- |
| **场景 1：纯异步委派 + 目录隔离 Space + 成果汇报 + 单批唤醒** | Main 调用 `invoke_subagent` 立即结束首回合；`@scout-1` 读临时仓 `README.md`、写入 `agents/scout-1/artifacts/` 并调用 `report_artifacts`；SQLite `project_events` 单批唤醒 Main 汇总 | `project_events` 记录 `task.dispatched(main->agent:scout-1)` → `task.settled(agent:scout-1->main)`；`scout-1` 落盘至 `ownerDir: "agents/scout-1"`, `docType: "artifacts"`；Main 收到回流后准确汇总 `P1010_LIVE_TOKEN_9981` 与落盘路径 | **PASS** |
| **场景 2：真实 Pi RPC 运行中 `steer` 纠偏合并 + 回流 Main** | 在 `@scout-steer` 运行期间向其子会话直发纠偏消息，验证 `delivery: "steered"`、`task.steered` 事件落盘、同回合合并吸收标记词并回流 Main | 返回 `{ accepted: true, delivery: "steered", notice: "已投递纠偏" }`；`scoutRunCount: 1`（同一 `TaskRun` 内合并吸收）；输出明确包含纠偏标记词 `STEER_MERGED_LIVE_777` | **PASS** |
| **场景 3：真实 `background_command` 工具调用 + `command.settled`** | Main 调用 `background_command(action="start")` 拉起非阻塞 `node -e` 命令，验证截断日志读取与 `command.settled` 事件上报 | 生成 `bgcmd_*`，`status: "completed"`，`exitCode: 0`，`output` 为 `LIVE_BG_CMD_OK_555`，`project_events` 写入 `command.settled` | **PASS** |

## 3. 联调发现与及时修复

- **发现**：场景 1 中 `save_space_page` 回调自动为当前 `TaskRun` 挂接了 `space_doc` 成果，随后 `@scout-1` 又显式调用 `report_artifacts` 携带了略有不同的 `label` 与相同 `docId`，导致 `TaskRun.artifacts` 出现两条同 `docId` 条目。
- **修复**：在 [run-state.ts](../../packages/server/src/orchestrator/unified/run-state.ts) 的 `appendTaskRunArtifacts` 中增加按 `docId`（以及同 `kind` + `path`/`url`/`label`）的原地去重更新逻辑，并在 [unified-stage4-s4.test.ts](../../test/unified/unified-stage4-s4.test.ts) 补齐回归单测。

## 4. 离线与浏览器回归基线

- `npm run check`：PASS（`lint`、`typecheck`、`check:boundaries`、`check:css`、`check:sizes`、`check:pi-contract` 全仓 0 豁免）
- `npm run check:docs` & `npm run check:pi-packages`：PASS
- `npm test`：PASS（165/165）
- `npm run e2e`：PASS（8/8，含 P-1010 S3 三栏与任务动态全链路 Playwright 测试）
