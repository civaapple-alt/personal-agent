# 本机 Pi 实机冒烟脚本

这些脚本调用本机 `pi` CLI 与真实模型，在隔离临时目录与临时数据库中运行，不触碰 `.data/`。

| 脚本 | 说明 |
| --- | --- |
| [rpc-smoke.ts](rpc-smoke.ts)，根命令 `npm run demo:rpc` | 验证本机 `PiRpcWorker` 与真实模型的最简 JSONL RPC 通信 |
| [unified-smoke.ts](unified-smoke.ts)，根命令 `npm run demo:unified` | 验证 `0.10.1` 单轨 `UnifiedChatRuntime` + 真实 Pi RPC 会话执行、流式增量与持久会话闭环 |
| [model-selection.ts](model-selection.ts) | 实机冒烟脚本共用的 `--provider` / `--model` / `--thinking` 解析与供应商白名单校验 |
