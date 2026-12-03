# PA Progressive Architecture Map

Follow the owning module from symptom to source:

- **`packages/contracts/`**: Shared wire types and runtime-neutral helpers.
- **`packages/pi-rpc/`**: Pi subprocess lifecycle and RPC protocol.
- **`packages/server/src/storage/`**: SQLite repositories and directory-based Spaces.
- **`packages/server/src/orchestrator/unified/`**: Unified runtime, Pi executor, event bus, subagent scheduler, Space bridge and write queue.
- **`packages/server/src/orchestrator/runtime/`**: Runtime information, session insights and workspace customization discovery.
- **`packages/server/src/server/`**: HTTP routes, authentication, ACL and SSE.
- **`apps/web/`**: Workbench UI and extension renderers.
- **`pi-extensions/`**: Portable Pi extensions, including `ask-user-question`, `visualize`, `next-steps`, `spec-graph` and `unified-board`.
- **`pa-extensions/`**: PA-side tools, rendering and workflow Skills.

Use the owning `SPEC.md` before changing boundaries. Verify with `npm run check:boundaries`.
