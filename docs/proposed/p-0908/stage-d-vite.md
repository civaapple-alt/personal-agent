# P-0908 阶段 D：前端开发态 Vite HMR

| 字段 | 值 |
| --- | --- |
| 状态 | 暂缓 |
| 最近更新 | 2026-11-29 |
| 目标版本 | 0.10.x |

返回 [P-0908 总览](README.md)。

**暂缓记录（2026-11-29）**：当前 esbuild 构建满足生产与本地开发需要；只有 UI 开发频繁需要保留组件状态热更新时才重新评估。

## 5. 阶段 D（P2 · 按需触发）：前端开发期 Vite HMR

- **现状**：[build-web.mjs](../../../scripts/build-web.mjs) 使用 70 余行 `esbuild` + `@tailwindcss/cli` 直接产生产物 `apps/web/dist/`，冷构建极快、零开发服务器维护成本。
- **演进方向**：只有当 UI 密集开发频繁需要保留 React 组件状态实时热更新（HMR）时，再为开发态评估接入 **Vite Dev Server**（代理 `/api` 与 `/api/events` SSE 到 Node 宿主）；**生产分发仍必须产出静态资源包直接由 `apps/cli` 宿主托管**，不改变单命令启动与桌面发布形态。
