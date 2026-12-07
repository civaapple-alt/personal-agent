# Web Access 的 PA 集成

PA 通过本机 Pi 安装 npm 包 `pi-web-access`，并在运行期为具备权限的会话装配网页检索与抓取能力（安装与配置见 [为 AI 岗位启用网页检索](../../../../../docs/guides/web-search.md)，管理路由见 [web-access.ts](../../server/routes/web-access.ts)）。

- `package.ts`：通过 `pi list --no-approve` 查找服务账号的用户包，解析清单并校验入口位于实际安装目录内。
- `runtime.ts`：装配 `web_search`、`get_search_content` 与 `fetch_content` 扩展入口及调用参数限制。
- 宿主注册表与边界规范见 [architecture.md](../../../../../architecture.md) 与 [architecture.md](../../../../../architecture.md)。
