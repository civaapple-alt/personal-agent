# Personal Agent

Monorepo: `packages/contracts`, `packages/pi-rpc`, `packages/server`, `apps/web`, `apps/cli`, `pa-extensions/*`, `pi-extensions/*`.

- Verify every change with `npm run check`, `npm run build`, and `npm test`.
- Never mutate `.data/`, `.notes/`, or external user repos during tests (use temp dirs).
- Never push to git remotes or send external messages without explicit approval.
