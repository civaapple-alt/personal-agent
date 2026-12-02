# Engine Host 后端源码入口

`@pa/server` 的模块职责、子模块依赖边、公开面与不变量统一维护在 [packages/server/SPEC.md](../SPEC.md)。

- 单轨编排引擎：[orchestrator/SPEC.md](orchestrator/SPEC.md)
- SQLite 与 Git 资料空间存储：[storage/SPEC.md](storage/SPEC.md)
- HTTP 路由、鉴权与 SSE：[server/SPEC.md](server/SPEC.md)
- Pi RPC 宿主适配：[rpc/SPEC.md](rpc/SPEC.md)
- 服务端扩展注册表：[extensions/SPEC.md](extensions/SPEC.md)
- 实机演示脚本：[demo/README.md](demo/README.md)
