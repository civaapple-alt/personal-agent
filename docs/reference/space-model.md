# 资料空间模型参考

Personal Agent 为正式方案、文档与交付物提供基于 **独立 Git 仓库** 的资料空间（Git Spaces）。每篇文档的保存、编辑与附件变更都会在对应空间的 Git 仓库中生成标准 Commit，支持完整历史、Unified Diff 与按 Commit 维度的版本反馈。

存储层边界见 [packages/server/src/storage/SPEC.md](../../packages/server/src/storage/SPEC.md)，索引表结构见 [database-schema.md](database-schema.md)。

## 空间类型与物理隔离

每个空间在 `.data/spaces/` 下拥有各自独立的 Git 仓库，并在 SQLite `spaces` 表登记元信息：

| 空间类型 | 目录与标识约定 | 可见性与读写边界 |
| --- | --- | --- |
| **`org`（组织空间）** | `spaces/orgs/<orgId>/` | 所属组织成员可见；有写权限的成员可创建/编辑文档，只读访客（`org_viewer`）仅可查阅 |
| **`workspace`（工作区空间）** | `spaces/workspaces/<workspaceId>/` | 跟随对应 `WorkspaceFolder` 的组织与受限成员授权名单，存放与该仓库直接相关的设计、方案与验收文档 |
| **`user`（个人空间）** | `spaces/users/<userId>/` | 每个人类用户自动拥有；**严格仅本人可读写**（含超级管理员亦不可越权访问），从物理 Git 仓库层面保证私有资料隔离 |
| **`custom`（自定义空间）** | `spaces/custom/<spaceId>/` | 按主题或跨项目专题按需创建的独立空间，按所属组织与成员权限受控 |

## 项目关联与业务仓文件引用

- **项目默认共享空间**：每个 `Project` 可绑定一个 `shared_space_id`（通常为关联工作区空间或组织空间）；在项目中通过 `space-tools`（`read_space` / `save_space_page`）读写资料时，服务端同时校验用户对目标空间与当前项目的访问权限。
- **不与业务代码仓双写**：AI 通过 `write` / `edit` 修改的代码留在业务工作区 Git 中；`space_documents` 可通过可选字段关联业务仓组织、工作区与相对路径/外部链接，但不会把业务源码正文双写进资料空间。
- **即时生效与冲突保护**：AI 或用户在资料空间保存文档后立即提交 Git（即使后续对话轮次失败也保留该提交）；多人并发编辑同一文档时，服务端按修订号校验并返回冲突提示，防止静默覆盖。

## 版本历史、附件与版本反馈

- **Commit 与 Diff**：通过 `/api/spaces/documents/:docId/commits` 查看提交列表，展开任意 Commit 查看 Unified Diff。
- **文档目录附件**：支持通过 `/api/spaces/documents/:docId/files` 管理文档配套资源并在 `/api/spaces/documents/:docId/preview/*` 预览。
- **版本反馈（`space_document_feedback`）**：用户可针对当前或任意历史 Commit 填写评分与审阅意见（同一用户重复提交更新其对该 Commit 的反馈）；反馈作为客观审阅记录留存，不会自动触发后台 AI 执行。
