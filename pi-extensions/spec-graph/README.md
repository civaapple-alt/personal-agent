# pi-extensions/spec-graph

便携纯 Pi 扩展：将仓库中的分形 `SPEC.md` 索引为派生图谱，向 Agent 提供 8 个 `spec_*` 工具与只读/读写自适应的 `pi-spec-graph` 命名系统提示段。

## 边界

- **零宿主依赖**：`core/` 不依赖 `@pa/*` 也不依赖任何 Pi SDK；扩展入口仅使用标准 Pi Extension API，可直接在原生 `pi`（Node 运行时）中独立加载。
- **文件系统即真相源**：`SpecIndex` 仅维护按 `(mtimeMs, size)` 惰性重验的派生读缓存，不持有权威状态。
- **永不改正文**：`spec_update` 仅无损原地更新 YAML frontmatter（保留原有字段顺序、注释、行尾符与正文）；正文编辑始终使用 Pi 原生 `read`/`edit`/`write`。

## 工具清单

- 只读与校验（5 个）：`spec_search`、`spec_grep`、`spec_get`、`spec_graph`、`spec_validate`
- 管理（3 个）：`spec_create`（写入 `.pa/context/` 前准备 `.pa/.gitignore`；若该目录已跟踪则跳过追加 `/context/`）、`spec_update`、`spec_delete`


## 跨 Agent 的 Spec 导航

在仓库根目录用 Node.js 22.19 或更新版本运行，无需启动 PA 或 Pi，也无需额外依赖。先按任务检索，阅读命中段落及其所属 Spec；按需查看父节点和关联节点，然后对照代码。行为或边界变化涉及 Spec 时同步更新，最后运行结构校验和 `npm run check:docs`。结构校验不能证明 Spec 与代码一致。

```sh
node pi-extensions/spec-graph/cli.mjs search "Board execution"
node pi-extensions/spec-graph/cli.mjs show submodule-server-orchestrator
node pi-extensions/spec-graph/cli.mjs graph submodule-server-orchestrator --mode ancestors
node pi-extensions/spec-graph/cli.mjs graph submodule-server-orchestrator --mode neighbors --depth 1
node pi-extensions/spec-graph/cli.mjs validate
```

`search` 按核心的章节相关度排序，默认最多 10 条，`--limit` 接受 1 至 50。`show` 按精确 ID 返回元数据，正文用文件工具读取。`graph` 的模式为 `subtree`、`ancestors` 或 `neighbors`，深度默认为 2，范围为 1 至 10；省略 ID 时从顶层节点浏览。图输出最多 200 个节点和 500 条边，截断时标明 `truncated`。默认隐藏已完成 task-spec，显式指定的根节点除外。`validate` 返回全部结构问题，不限制结果数量。

各命令可加 `--root DIR` 指定工作区，默认当前目录；`--json` 输出单个 JSON 对象，搜索结果在 `results` 数组中，空结果为 `[]`。成功与空结果退出码为 0，结构校验不通过为 1，参数、缺失节点或运行错误为 2。错误写入 stderr，JSON 模式下为 `{ "error": "..." }`。`--help` 输出文本帮助。搜索和图谱结果不保证覆盖所有相关规范，图谱也不提供源码路径的权威归属映射。索引遵循核心扫描规则，包含 `.pa/context/` 中的 task-spec，跳过 `.data/`；CLI 不写文件。

如果 Node 或 CLI 不可用，按 [开发导航](../../AGENTS.md) 定位 Spec，用 `rg` 搜索 ID、关键词和 frontmatter 关系，再直接阅读文件。不要从目录位置猜测唯一归属。

创建 task-spec 前，非 Pi 文件工具可运行 `node pi-extensions/spec-graph/prepare-context.mjs <workspace-root>` 准备局部 `.pa/.gitignore`，保留已有规则；普通工作区验证排除，已跟踪 `.pa/context/` 的工作区进入 tracking mode。完整步骤与限制见 [Spec Graph Skill](skills/spec-graph/SKILL.md#non-pi-fallback)。
