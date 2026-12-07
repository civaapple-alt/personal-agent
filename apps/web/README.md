# 本地网页工作台（`@pa/web`）

前端是三环架构中的 **UI Client 环**，使用 React 19、Tailwind CSS v4、Zustand、TanStack Query 与 `esbuild` 构建（输出至 `apps/web/dist/`）。模块职责、核心视图、依赖边界与不变量统一维护在 [architecture.md](../../architecture.md)。

- 前端源码入口：[src/README.md](src/README.md)
- UI 设计系统与组件规范：[docs/reference/ui-design-system.md](../../docs/reference/ui-design-system.md)

从仓库根运行：

```bash
npm run build:web
npm run start:web
```
