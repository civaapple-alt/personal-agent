# 离线自动化测试

所有离线测试通过根命令 `npm test`（[run-tests.mjs](../scripts/run-tests.mjs)）运行，不调用真实模型、不触碰 `.data/`。运行前可用 `npm run verify:recommend` 获取受影响子集的只读建议。

## 测试目录

| 域 | 测试文件 |
| --- | --- |
| 统一执行、看板与 Pi RPC | [ask-user-question-card.test.ts](ask-user-question-card.test.ts)、[board-model-pool.test.ts](board-model-pool.test.ts)、[pi-rpc-worker.test.ts](pi-rpc-worker.test.ts)、[unified-contracts.test.ts](unified-contracts.test.ts)、[ephemeral-specialist.test.ts](unified/ephemeral-specialist.test.ts)、[project-workspaces.test.ts](unified/project-workspaces.test.ts)、[space-handoff.test.ts](unified/space-handoff.test.ts)、[unified-stage2.test.ts](unified/unified-stage2.test.ts)、[unified-stage3.test.ts](unified/unified-stage3.test.ts)、[unified-stage4.test.ts](unified/unified-stage4.test.ts)、[unified-stage4-s4.test.ts](unified/unified-stage4-s4.test.ts)、[stage5-step1-db-and-routes.test.ts](unified/stage5-step1-db-and-routes.test.ts)、[unified-pi-rpc-protocol.test.ts](unified/unified-pi-rpc-protocol.test.ts)、[unified-f2-runtime.test.ts](unified-f2-runtime.test.ts)、[plugin-agent-dispatch.test.ts](plugin-agent-dispatch.test.ts)、[session-task.test.ts](session-task.test.ts)、[workspace-agent-files.test.ts](workspace-agent-files.test.ts) |
| 存储、空间与工作区 | [database-baseline.test.ts](database-baseline.test.ts)、[scratch-workspace.test.ts](scratch-workspace.test.ts)、[space-file-store.test.ts](space-file-store.test.ts)、[workspace-folders.test.ts](workspace-folders.test.ts) |
| HTTP、鉴权与多租户 | [multi-tenant-auth-admin.test.ts](security/multi-tenant-auth-admin.test.ts)、[multi-tenant-sessions.test.ts](security/multi-tenant-sessions.test.ts)、[multi-tenant-access.test.ts](security/multi-tenant-access.test.ts)、[server-router-schemas.test.ts](server-router-schemas.test.ts) |
| 工作台与前端状态 | [web-queries.test.ts](web-queries.test.ts)、[web-stores.test.ts](web-stores.test.ts)、[web-utils.test.ts](web-utils.test.ts)、[skills-trust-utils.test.ts](skills-trust-utils.test.ts)、[unified-task-run-card.test.ts](unified-task-run-card.test.ts)、[pending-prompts.test.ts](pending-prompts.test.ts)、[space-doc-refs.test.ts](space-doc-refs.test.ts)、[ask-card-options.test.ts](ask-card-options.test.ts)、[agent-tabs.test.ts](agent-tabs.test.ts)、[space-doc-groups.test.ts](space-doc-groups.test.ts)、[spec-tree.test.ts](spec-tree.test.ts)、[time-hints.test.ts](time-hints.test.ts)、[inspect-chat.test.ts](inspect-chat.test.ts)、[customization-catalog.test.ts](customization-catalog.test.ts)、[hash-router.test.ts](hash-router.test.ts)、[run-artifact-view.test.ts](run-artifact-view.test.ts) |
| 扩展、Skill 浏览与运行洞察 | [extension-registries.test.ts](extension-registries.test.ts)、[extension-sdk.test.ts](extension-sdk.test.ts)、[next-steps-extension.test.ts](next-steps-extension.test.ts)、[runtime-settings.test.ts](runtime-settings.test.ts)、[session-insights.test.ts](session-insights.test.ts)、[skill-trust.test.ts](skill-trust.test.ts)、[spec-graph.test.ts](spec-graph.test.ts)、[spec-graph-cli.test.ts](spec-graph-cli.test.ts)、[spec-context-setup.test.ts](spec-context-setup.test.ts)、[visualize-extension.test.ts](visualize-extension.test.ts)、[workflow-extension.test.ts](workflow-extension.test.ts)、[local-resources.test.ts](local-resources.test.ts)、[pi-user-packages.test.ts](pi-user-packages.test.ts) |
| 测试、构建、启动与项目门禁 | [boot-banner.test.ts](boot-banner.test.ts)、[docs-gates.test.ts](docs-gates.test.ts)、[e2e-live-config.test.ts](e2e-live-config.test.ts)、[module-boundaries.test.ts](module-boundaries.test.ts)、[open-source.test.ts](open-source.test.ts)、[pi-contract-gate.test.ts](pi-contract-gate.test.ts)、[subprocess-and-log.test.ts](subprocess-and-log.test.ts)、[test-runner.test.ts](test-runner.test.ts)、[verification-recommend.test.ts](verification-recommend.test.ts) |

## 按具体行为查找

- 仅跑单个测试文件：`node scripts/run-tests.mjs --file test/unified-f2-runtime.test.ts`
- 多租户安全测试夹具：[multi-tenant-fixture.ts](security/multi-tenant-fixture.ts)
- 浏览器端到端测试见 [e2e/README.md](../e2e/README.md)。
