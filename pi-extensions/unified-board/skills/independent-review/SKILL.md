---
name: independent-review
description: 安排独立 reviewer 会话通过 invoke_subagent 对当前改动执行只读代码审验与测试核查，并自动向主 Agent 结算汇报
disable-model-invocation: true
---

# 独立审验工作流

当需要用独立上下文与禁内置写工具（`read,grep,find,ls,bash`）复核当前改动时使用：

1. **明确审验范围**：Main Agent 整理改动文件列表、关键契约与验证命令。
2. **异步拉起独立审验者**：调用 `invoke_subagent(profile: "reviewer", instanceName: "reviewer-1", title: ..., task: ...)`，让 `reviewer-1` 在独立会话中阅读仓库规范、复核改动并运行定向检查。
3. **证伪与去重**：`reviewer-1` 对候选问题先尝试证伪、按根因去重、过滤纯风格偏好，将审验报告写入自有 Space 目录并通过 `report_artifacts` 声明成果，结算后由总线自动汇总给 Main。
4. **主 Agent 裁决**：由 Main Agent 结合审验报告（及宿主记录的 `fresh`/`stale` 与 `confirmed`/`unconfirmed` `ReviewEvidence` 元数据）决定收口或返工。
