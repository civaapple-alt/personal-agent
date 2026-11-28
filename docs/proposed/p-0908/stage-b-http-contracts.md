# P-0908 阶段 B：HTTP 路由与运行时契约

| 字段 | 值 |
| --- | --- |
| 状态 | 已完成 |
| 最近更新 | 2026-11-29 |
| 目标版本 | 0.10.x |

返回 [P-0908 总览](README.md)。

## 3. 阶段 B（P1/P2 · 已完成）：后端 HTTP 路由与运行时边界校验

### 3.1 问题回顾与设计取舍

1. **手写路由分发线性增长**：原 [packages/server/src/server/routes/](../../../packages/server/src/server/routes/context.ts) 下 15 个路由模块依赖 `handlers` 顺序轮询与手工 `req.method === ...` / `pathname.startsWith(...)` / `decodeURIComponent` 切片，路径参数增多后易产生匹配顺序耦合。
2. **编译期契约与运行时校验割裂**：`@pa/contracts` 统一了 TypeScript DTO，但入口缺少跨端复用的轻量运行时 Schema 与统一 HTTP 错误映射通道。

### 3.2 实际落地架构（`hono` + `valibot` `@pa/contracts/schemas`）

- **零膨胀路由层（`hono` + Node 适配器）**：
  - 在 [router.ts](../../../packages/server/src/server/router.ts) 实现 `createApiRouter`、`dispatchHonoRequest`、`requireAuthMiddleware`、`requireSuperAdminMiddleware` 与 `parseJsonBody`，统一映射 `HttpRequestError`（含 `CodedError`）响应、多值 `Set-Cookie`、`BASE_SECURITY_HEADERS` 与 `x-pa-route-miss` 回退；
  - 在 [http.ts](../../../packages/server/src/server/http.ts) 新增 `HttpRequestError` 并将 `readRawBody` 收敛为按 `IncomingMessage` `WeakMap` 记忆化的 36 MiB 限流读取；
  - 将全部 15 个业务/管理/认证路由模块迁移为声明式 `register*Routes(app)`，在 [app.ts](../../../packages/server/src/server/app.ts) 按 `/api/*` 挂载 `publicApiRouter` 与 `apiRouter` 并移除旧 `handlers` 轮询分发器（`/api/events` SSE 与 `/api/uploads/:filename` 流式读取继续由 `app.ts` 在进入路由前直接处理）。
- **运行时契约单一事实源（`valibot` -> `@pa/contracts/schemas`）**：
  - 在 [packages/contracts/src/schemas/index.ts](../../../packages/contracts/src/schemas/index.ts) 新增子路径导出 `@pa/contracts/schemas`（`common`、`board`、`matter`、`space`、`organization`、`admin`、`skill-trust`），使用无宿主依赖的 `valibot` 描述 Schema 与 `InferSchemaOutput`。
  - **兼容性边界**：为保持既有中文/英文 400 错误文案与现有集成测试及前端行为一致，部分路由优先通过 `parseJsonBody(c, Schema)`（如 `DialogRespondSchema`、`JoinOrgSchema`、`UpdateWorkspaceFolderSchema`、`UpdateWorkspacePiTrustSchema`）做直接校验，其余路由通过 `parseJsonBody(c)` 解析对象后沿用领域级校验，后续新接口默认优先复用 `@pa/contracts/schemas`。

### 3.3 验收结果

- 新增 [test/server-router-schemas.test.ts](../../../test/server-router-schemas.test.ts) 覆盖 `@pa/contracts/schemas` 运行时校验、Hono 路由鉴权/超管中间件、错误映射、多 `Set-Cookie` 透传与 `app.ts` 零遗留 `handle*Routes` 断言；
- 保持单向三环依赖边界与单文件 `< 1000` 行零豁免通过 `npm run check`、`npm run build`、`npm test`（`288/288`）、`npm run check:startup`、`npm run check:docs` 与 `npm run e2e`（`3/3`）。
