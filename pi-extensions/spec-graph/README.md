# pi-extensions/spec-graph

便携纯 Pi 扩展：将仓库中的分形 `SPEC.md` 索引为派生图谱，向 Agent 提供 8 个 `spec_*` 工具与只读/读写自适应的 `pi-spec-graph` 命名系统提示段。

## 边界

- **零宿主依赖**：`core/` 不依赖 `@pa/*` 也不依赖任何 Pi SDK；扩展入口仅使用标准 Pi Extension API，可直接在原生 `pi`（Node 运行时）中独立加载。
- **文件系统即真相源**：`SpecIndex` 仅维护按 `(mtimeMs, size)` 惰性重验的派生读缓存，不持有权威状态。
- **永不改正文**：`spec_update` 仅无损原地更新 YAML frontmatter（保留原有字段顺序、注释、行尾符与正文）；正文编辑始终使用 Pi 原生 `read`/`edit`/`write`。

## 工具清单

- 只读与校验（5 个）：`spec_search`、`spec_grep`、`spec_get`、`spec_graph`、`spec_validate`
- 管理（3 个）：`spec_create`（写入 `.pa/context/` 时自动写入 `.git/info/exclude`）、`spec_update`、`spec_delete`
