# Ask User Question

This directory contains the portable `@thinkrail/pi-ask-user-question` 0.3.0 source from JetBrains ThinkRail, local checkout `59822621`, under [Apache-2.0](LICENSE). Source formatting follows the PA repository's Biome configuration.

In vanilla Pi, load `index.ts` as an extension. In PA, the unified runtime mounts it only for Main sessions with a dialog handler and exposes `ask_user_question` through an explicit `--tools` allowlist. Pi RPC asks one dialog at a time; the PA dialog card responds through `DialogBroker`.

The extension uses a `message_end` hook to isolate a question tool call from other calls in the same assistant message. See [Pi compatibility](../../pi-compatibility.md) before changing that behavior. P-1012 S1 remains in progress: full question-and-answer integration, prebuilt packaging verification, legacy tool migration, and subagent behavior have not been completed.
