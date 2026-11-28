# P-0908 阶段 0：Tailwind v4 与 React Primitives

| 字段 | 值 |
| --- | --- |
| 状态 | 已完成 |
| 最近更新 | 2026-11-29 |
| 目标版本 | 0.9.x |

返回 [P-0908 总览](README.md)。

## 目标与结果

阶段 0 用 Tailwind v4 与纯 React Primitives 收敛网页样式，减少重复 CSS 和局部前缀堆积。此前全局样式有 22 个文件、11,185 行 CSS；迁移后收敛为 6 个文件、约 830 行，减幅约 92.6%。`@tailwindcss/node` 和 raw hex 门禁约束样式构建与颜色使用。

当前 UI 规范见[设计系统与组件规范](../../../docs/reference/ui-design-system.md)。
