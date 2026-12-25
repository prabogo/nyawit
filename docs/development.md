# Development

Conventions and traps for editing this repository. For running the portal see
[`../README.md`](../README.md); for the architecture see [`architecture.md`](architecture.md).

## Tests

Run them per app, not via `make test`:

```bash
cd backend  && bun test && bunx tsc --noEmit
cd frontend && bun test && bunx tsc --noEmit && bun run lint && npx next build
```

## Lint and type-check

`make lint` runs ESLint for every package and shellcheck for `scripts/*.sh`
(shellcheck is installed separately and skipped with a warning when absent).
`make typecheck` runs `tsc --noEmit` in `backend/`, `frontend/`, `runner/` and
`desktop/`.

- Frontend keeps `eslint-config-next` through `frontend/eslint.config.mjs`.
- The root `eslint.config.mjs` covers `backend/`, `runner/`, `desktop/` and
  `electron/` (plain CommonJS in `electron/main.js` and `preload.js`) and uses
  type-aware `typescript-eslint` rules.
- `runner/tsconfig.json` and `desktop/tsconfig.json` exist so those packages are
  type-checked and linted with type information.

- `make test` exports the deployment `.env` into the backend process, so a few
  auth tests can fail under it even on a clean tree. Run `bun test` inside
  `backend/` instead.
- Frontend CI runs `bunx next typegen` **before** `tsc --noEmit` (Next 16 route
  types).
- DB-backed store tests are skipped when `TEST_DATABASE_URL` is unset; they run
  against real PostgreSQL, not a mock.
- Coverage is on by default (`bunfig.toml`, lcov → `coverage/lcov.info` for Sonar).
  Do not lower it by deleting assertions.
- Migrations are plain `backend/migrations/NNN_name.sql` files applied in name
  order at boot. Each table is declared with its complete schema in its first
  `CREATE TABLE`: `001_suites.sql` holds suites, specs, spec versions, runs and
  run tests (including stage, environments, evidence, cycle links, console and
  quarantine fields); `002_e2e_flows.sql` holds flows, per-step delays and flow
  runs; `003_api_tokens.sql` holds API tokens; `004_run_evidence.sql` holds
  screenshots (with content-addressed `sha256`/`storage_path`) and retained
  traces; `005_assets.sql` holds the file library and `spec_assets` join;
  `006_evidence_signoff.sql` holds append-only `run_signoffs`, `audit_events`
  and their triggers; `007_environments.sql` holds the environment catalog
  (seeded Dev, Staging, Prod); `008_test_cycles.sql` holds the
  red-green-refactor ledger; `009_secret_keys.sql` holds wrapped per-suite and
  per-flow DEKs; `010_contracts.sql` holds contracts, contract shots and
  evaluations, and extends sign-off targets to contracts;
  `013_shared_mockup_contracts.sql` adds `contract_specs` (shared mockup bundle
  usages per spec/route) and merges duplicate per-spec mockup contracts. Add
  columns by editing the table's `CREATE TABLE` rather than adding `ALTER TABLE`
  migrations. Store tests skip without `TEST_DATABASE_URL`.
- Runner and desktop code is type-checked through their own `tsconfig.json`
  (`make typecheck`); Bun still bundles `runner/server.ts` for the image.
- UI copy is locked by tests (`ui-render`, `env-editor`, `suite`, `flows`).
  Changing a phrase means updating the test in the same change.
- Test-cycle behaviour is covered by `backend/tests/test-cycle.test.ts`
  (model/service), `backend/tests/test-cycle-store.test.ts` (PostgreSQL only)
  and `frontend/tests/test-cycle.test.ts` (review helpers). One-call change
  verification is covered by `backend/tests/change-verification.test.ts`.
- Flake score and quarantine behaviour is covered by
  `backend/tests/flake.test.ts` and `frontend/tests/flake.test.ts`.
- Contract lifecycle, ingest, validation, diffs, rejection feedback and gates
  are covered by `backend/tests/contracts.test.ts`,
  `backend/tests/contract-feedback.test.ts`, `backend/tests/mcp-tools.test.ts`
  and `frontend/tests/contracts.test.ts`; contract modules follow
  `backend/src/lib/contract-*.ts` and the mockup origin is
  `backend/src/lib/mockup-app.ts`.

## Frontend rules

- **Server components by default.** The only design-system client boundary is
  `src/components/ui.tsx`; import UI primitives from there, never from
  `@radix-ui/themes` directly in a server module.
- Pure helpers live in `src/lib/*.ts` with **no Next/React imports** and are unit
  tested. Row shaping/formatting belongs there (`suite-tables.ts`,
  `flow-tables.ts`), not in cell renderers.
- `DataTable` columns must live in a `"use client"` module (`suite-tables.tsx` …).
  Table filters seed from props at mount, so a scope coming from the URL needs a
  `key` on the table.
- `src/lib/nav.ts` is the single source for sections, sidebar tree and breadcrumbs.
  A new page needs a `PortalSection` + `SECTIONS` entry, not hand-written nav.
- Every dashboard page calls `requirePortalSession()` (`src/server/session.ts`);
  `src/proxy.ts` also gates `/dashboard/:path*`. Keep both.
- Server→API calls use `BACKEND_INTERNAL_URL`; browser-reachable values use
  `NEXT_PUBLIC_BACKEND_URL`. Never expose the internal name to the client.
- ESLint enforces `react-hooks/set-state-in-effect` (don't `setState` synchronously
  in an effect body) and `react-hooks/immutability` (no running offsets mutated
  inside `.map` during render — precompute with `reduce`).
- **Copy style is enforced.** Page headers are one fragment, not a paragraph; no
  "how this works" explainer cards on list pages; no precedence jargon in the UI
  (say "wins over", or "wins over both"); form hints are one clause; placeholders
  are generic field labels (`Key`, `Name`, `URL`, `KEY`, `value`), never an
  example; put examples (`my-suite`, `my-flow`, `https://example.com`, `chromium`)
  in the field hint or info instead.
- Do not reintroduce the removed **Identity** and **Platform (API health)**
  dashboard cards; `getBackendHealth()` was deleted on purpose.

## UI framework

- `src/components/ui.tsx` wraps Radix Themes (`Button`, `Card`, `Badge`,
  `Spinner`, `Table`, `Theme`) and owns the app-specific pieces the framework
  does not ship: `Layout`/`Sidebar` (nested nav), `DataTable` (TanStack Table
  with the portal's search/filter/row-action contract), `Autocomplete`,
  `PageHeader` and `MetricCard`.
- The public API mirrors the previous design system, so pages and tests keep
  their contracts (`variant="outline|danger|ghost"`, `Button asChild`,
  `Card variant="default|filled|elevated"`, `Badge variant`, `Input size`).
- `tests/sidebar-render.test.tsx` renders the real `Layout.Sidebar`; the nested
  group, active-parent propagation and `aria-expanded` live in `ui.tsx`.
- Color tokens (`primary`, `accent`, `secondary`, `success`, `error`, `warning`,
  `info`, `neutral`) are declared in `src/app/globals.css` with Tailwind v4
  `@theme`, and the dark variant follows `[data-theme="dark"]` on `<html>`.
- No private registry is involved: `bun install` uses public npm, and the Docker
  builds do not copy `.npmrc`, patches or a GitHub Packages secret.

## CI

- GitHub Actions runs `.github/workflows/ci.yml` on pushes to `main`/`master`,
  pull requests and manual dispatch.
- `lint` runs frontend ESLint, root ESLint and shellcheck. `typecheck` runs
  `tsc --noEmit` in backend, frontend, runner and desktop; frontend runs
  `bunx next typegen` first.
- `test` runs backend, frontend, runner, desktop database and Electron tests
  against a PostgreSQL 16 service; `build` builds the frontend.
- `security` runs a Trivy secret/misconfiguration scan and dependency audits for
  every package.
- The local test stacks in `backend/docker-compose-test.yml` and
  `frontend/docker-compose-test.yml` build from `Dockerfile.ci` and use the
  public `postgres:16-alpine` image. The backend test stack uses the local
  `nyawit` Postgres role with the `nyawit_test` database.
- The runner builds from the pinned Playwright image. The backend reaches it at
  `RUNNER_URL=http://nyawit-runner`, and both sides share `RUNNER_TOKEN`. Keep the
  image tag, the `@playwright/test` pin in `runner/package.json` and
  `DEFAULT_RUNNER_VERSION` in sync.
- A later prod stage can reuse an image tag only while no browser code reads a
  `NEXT_PUBLIC_*` value (`publicBackendUrl` is a server-side fallback only); the
  first client-side use means passing it as a build arg and rebuilding per env.

## Editing conventions

- TypeScript strict everywhere; backend additionally sets `noUnusedLocals`,
  `noUnusedParameters`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax` (use
  `import type`). Keep it clean — these fail the build.
- Files are kebab-case; backend domain modules follow
  `*-model.ts` / `*-store.ts` / `*-run-service.ts` / `*-validation.ts`. A new surface
  should mirror that layout rather than growing `app.ts`.
- Code carries no comments. Names, types and tests must make intent clear on
  their own; put any explanation that cannot live in code in the docs instead.
- Never inline secrets. `.env` and `.env.authentik` are generated by
  `scripts/init-env.sh`; `.env.example` (portal) and `.env.authentik.example`
  (bundled IdP) are the documented templates — update the right one with any new
  variable.
- When editing a file string-by-string, **do not batch parallel edits to the same
  file** — interleaved replacements have corrupted files here. Edit sequentially,
  or use one multi-replace with distinct, non-overlapping anchors.
