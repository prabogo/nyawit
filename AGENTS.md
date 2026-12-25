# AGENTS

Guidance for automated agents working in this repository. Read
[`docs/development.md`](docs/development.md) for conventions and traps.

## Quality checks

Run these before finishing a change:

```bash
make lint       # ESLint (frontend + backend/runner/desktop/electron) + shellcheck
make typecheck  # tsc --noEmit in backend, frontend, runner, desktop
make test       # backend + frontend tests
```

- `make lint` needs `shellcheck` on `PATH` for the shell-script check; it is
  skipped with a warning when missing.
- Tests are best run per app (`cd backend && bun test`) because `make test`
  exports the deployment `.env`, which can make a few auth tests fail on a clean
  tree.
- Do not lower coverage by deleting assertions.

## Layout

- `frontend/` — Next.js app, own ESLint config (`eslint-config-next`).
- `backend/` — Bun + Hono API, tests under `backend/tests/`.
- `runner/` — Playwright runner, own `tsconfig.json`.
- `desktop/` — local orchestration scripts and embedded PGlite, own `tsconfig.json`.
- `electron/` — Electron shell (`main.js`, `preload.js` are plain CommonJS).
- Root `eslint.config.mjs` lints everything except `frontend/`.

## Contracts

- Contract feature docs live in `docs/contracts.md`; contracts gate blueprint
  specs by default (`CONTRACTS_ENFORCE=enforce`) and connect to test cycles,
  sign-off, `verify_change` and MCP contract tools.
- Backend implementation lives in `backend/src/lib/contract-*.ts`,
  `backend/src/routes/contracts.ts` and the dedicated mockup origin in
  `backend/src/lib/mockup-app.ts` (port `MOCKUP_PORT`, default `8081`).
- Contract approval and rejection are human browser-session actions; they are
  deliberately not exposed over MCP. Contract reads return `latestSignoff` and
  `previousRejection` so an agent can act on the reviewer's rejection note.
  UI mockup contracts are shared by bundle digest (`mockup:<digest>`) and linked
  to specs/routes through `contract_specs`, so one approval covers every spec on
  that bundle. Mockup bundles are untrusted input served with a sandboxed CSP and
  never from the portal origin.