# 资料空间模型参考

Personal Agent 为正式方案、调研稿、审验报告与交接工件提供**无 Git 目录隔离资料空间（`SpaceFileStore`）**。空间以宿主机普通文件目录存储在 `.data/spaces/`，按 `ownerDir` 强制隔离写权限（每个 Agent 仅可写入自有目录，同项目成员全员可读），彻底消除独立 Git 仓库的索引锁与合并冲突。

存储层边界见 [packages/server/src/storage/SPEC.md](../../packages/server/src/storage/SPEC.md)，索引表结构见 [database-schema.md](database-schema.md)。

## 空间类型与目录隔离

每个空间在 `.data/spaces/` 下对应独立普通目录，并在 SQLite `spaces` 表登记元信息：

| 空间类型 | 目录与标识约定 | 可见性与读写边界 |
| --- | --- | --- |
| **`org`（组织空间）** | `spaces/orgs/<orgId>/` | 所属组织成员可见；有写权限的成员可创建/编辑文档，`org_viewer` 仅可查阅 |
| **`workspace`（工作区空间）** | `spaces/workspaces/<workspaceId>/` | 跟随对应 `WorkspaceFolder` 的组织与受限成员授权名单，存放与该仓库直接相关的方案与验收文档 |
| **`user`（个人空间）** | `spaces/users/<userId>/` | 每个人类用户自动拥有；**严格仅本人可读写**（含超级管理员亦不可越权访问）；子 Agent 绝不触碰用户个人空间 |
| **`custom`（自定义空间）** | `spaces/custom/<spaceId>/` | 按主题或项目共享按需创建的独立空间，按所属组织与成员权限受控 |

## 按 Agent 目录所有权与极简双目录

项目共享空间内部路径固定为 `<ownerDir>/{docs,artifacts}/`：

- **`ownerDir` 归属**：
  - `main`：Main Agent 与人类协作者默认写入目录；
  - `agents/<instanceName>`：具名子 Agent 的独占写目录（同项目下重建同名实例复用同一目录）。
- **双分类目录**：仅保留 `docs/`（方案、调研、设计说明）与 `artifacts/`（审验报告、数据汇总、交接产物）。
- **子代理 → Main 交接**：实质交付应落在子代理 `ownerDir`；Main 采用时汇总卡展示该 `space_doc`，改写/合并时仅在 `main/` 新建文档（详见 [runtime-collaboration.md](runtime-collaboration.md)）。
- **服务端硬门禁**：
  - 读权限：同项目内 Main、全部子 Agent 与人类成员（含 `viewer`）均可读取全部目录；
  - 写权限：每个 Agent 仅允许写入自身 `ownerDir`，越权写入他人目录、路径穿越（`..`）或符号链接（symlink）逃逸均由服务端返回 403/400 拒绝；
  - 并发写保护：同 `<spaceId>/<ownerDir>` 内通过极简内存 Promise 串行队列避免写竞争，不同 Agent 写各自目录天然无冲突。

## 项目关联、不双写与附件预览

- **不与业务代码仓双写**：AI 通过 `write` / `edit` 修改的源码留在业务仓 Git 中；资料空间仅存文档与交付工件，并可经可选字段关联业务仓路径或外部链接。
- **文档目录附件与预览**：支持通过 `/api/spaces/documents/:docId/files` 管理文档配套文件并在 `/api/spaces/documents/:docId/preview/*` 预览；修订号（`revision`）随每次保存递增并做乐观并发冲突校验。
