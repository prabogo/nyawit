# Architecture

How the portal is put together and how a run happens. For the runner's internal
contract see [`runner.md`](runner.md); for env and deployment see
[`configuration.md`](configuration.md).

## Services

| Layer | Stack | Port |
| --- | --- | --- |
| `frontend` | Next.js 16 (App Router) + Auth.js v5 | `3000` |
| `backend` | Bun + Hono; verifies OIDC JWTs; serves REST + MCP | `8080` |
| `mockups` | Dedicated mockup origin served by the backend with a sandboxed CSP | `8081` |
| `runner` | Bun service with Playwright browsers — the only container with a browser | `8090`; `6080` noVNC |
| `postgres` | PostgreSQL 16 — suites, specs, runs | `5432` |
| `authentik` | Bundled IdP (optional) + PostgreSQL + Redis | `9000` |

## The run path

1. You press **Run**. The browser calls the frontend, which calls the backend.
2. The backend **generates a throwaway workspace** around the spec: Playwright
   config, the spec source, the evidence fixture, merged env with dynamic values
   resolved.
3. The backend admits the run behind `RUNNER_CONCURRENCY` (excess runs wait on
   the API, then the runner), then **POSTs that workspace to the runner**
   (`RUNNER_URL`) with a shared secret in `X-Runner-Token`. The runner answers
   `202` with the `runId` as soon as the run is queued.
4. The runner boots Playwright once a slot is free, executes the spec, and the
   API polls `GET /run/:runId` until the report is ready. The execution timeout
   starts after the slot is acquired, never while queued.
5. The backend stores the run, one row per Playwright test, every captured HTTP
   call, console output and page errors, screenshot metadata (UI specs only) with
   content-addressed objects on the `screenshots` volume, and retained failure
   traces.
6. The same backend request returns the finished run, so the UI lands directly on it.

The backend image stays `oven/bun:1.4-slim` — no browser and no Docker socket. If
`RUNNER_URL` is empty, runs are recorded as `unavailable` instead of failing.

Every browser request and response — method, URL, status, headers and full
bodies — is captured by a generated fixture, together with console output, page
errors and UI screenshots (API and GraphQL specs skip screenshot capture). A
failed test also retains a Playwright trace. The fixture records evidence without
changing the response a test receives, so a spec behaves the same here and in CI.

### Why it is shaped like this

- **One container has a browser.** Keeping browsers out of the API keeps the
  image small and the attack surface down, and makes the runner swappable.
- **Runs are synchronous to the caller.** Pressing Run returns the finished run,
  which keeps the UI and the public API simple. Queueing and runner polling are
  internal, so time waiting for a slot is not mistaken for a harness timeout.
- **Failure is classified, never collapsed.** `failed` vs `errored` vs
  `unavailable` is the difference between "the app is broken", "the harness is
  broken" and "we did not run it".

## Live browser view

While a run is in flight, the spec page shows a **live browser pane**. The runner
renders a headed browser on one shared Xvfb display, exposes it with `x11vnc`, and
serves noVNC on `6080`; the dashboard embeds that viewer in an iframe. It is
view-only and active only during a run. Disable it with `LIVE_ENABLED=false`.

The stream is not evidence — the per-test results, captured HTTP bodies, console
output and retained traces are the durable record.

## Recording and the file library

Recording reuses the same display through a second, input-enabled noVNC viewer.
The runner injects a recorder into the page and emits the portal's
`ScenarioStep` JSON; the backend validates it with the same schema as the
builder and generates the Playwright source, so a recorded spec and a
hand-built one are indistinguishable. The pause before each action is stored as
`delaySeconds` and replayed as a wait, so a recording keeps its pacing. On the
desktop runner the browser is a dedicated window, so the portal hides the
embedded live section. The runner is never given a machine path.

Uploaded fixtures live in a **global file library**: bytes on the `assets`
volume, metadata in Postgres, and a `spec_assets` join that blocks deleting a
file while a spec references it. A run ships only the spec's referenced files
into its throwaway workspace (`qa-assets/` + a manifest), so the runner needs no
access to the volume and a spec stays portable by asset id.

Run screenshots follow the same split: content-addressed bytes on the
`screenshots` volume, metadata and `sha256` in `run_screenshots`. Retention and
run deletion remove unreferenced objects while keeping the run metadata/digest.

## E2E flows

A flow composes the run service: each step is a real spec and produces a real
`runs` row. Each step waits its own configurable delay (one second by default)
before running, stops at the first non-passing step, shares one env and one set
of resolved dynamic values across steps, and its verdict is that first non-passing
step's verdict. Details: [`e2e-flows.md`](e2e-flows.md).

## Test cycles

A test cycle links the runs that prove test-first work in order: a failing red
run, a passing green run on the same spec version, and an optional refactor. The
service refuses green until red failed and marks the cycle `stale` when the spec
changes after red. The dashboard's review queue groups cycles by the next human or
agent action. The MCP `verify_change` tool collapses a commit or diff into one
call: it resolves the touched specs and flows, drives red through green, runs
touched flows and returns verdicts, evidence digests, failing HTTP calls and next
actions. Details: [`test-cycles.md`](test-cycles.md).

## Contracts

UI mockup bundles and API schemas are frozen by human approval before implementation
and checked by the per-kind gate. UI mockup contracts are shared by bundle digest
(`mockup:<digest>`) and linked to specs/routes in `contract_specs`, so one approval
covers every spec using that bundle. Mockups are served from a dedicated origin with
a sandboxed CSP; API schemas validate the full `HttpCall` bodies already captured per
run. Details: [`contracts.md`](contracts.md).

## Flake intelligence

Flake data is the counterpart to test cycles. Each spec derives a flake score
from its last N completed runs (passed/failed only; default 20): the share that
failed, plus a `flaky` flag when both outcomes appear in the window. A spec can
be tagged quarantined with a reason, and its page charts the recent run history.
Details: [`flake-intelligence.md`](flake-intelligence.md).

## Authentication

```mermaid
sequenceDiagram
    participant B as Browser
    participant F as Frontend (Next.js + Auth.js)
    participant A as OIDC IdP
    participant P as Backend (Bun + Hono)

    B->>F: GET /dashboard
    F-->>B: 307 → /login (no session cookie)
    B->>F: POST /api/auth/signin/oidc
    F-->>B: 302 → IdP /authorize/ (PKCE + state + nonce)
    B->>A: user authenticates
    A-->>B: 302 → /api/auth/callback/oidc?code=…
    B->>F: callback with code
    F->>A: POST /token (server-to-server, client secret + PKCE)
    A-->>F: id_token + access_token
    F-->>B: session cookie, 302 → /dashboard
    B->>F: GET /dashboard
    F->>F: groups claim must include nyawit-admins (else 307 → /unauthorized)
    F->>P: GET /api/{suites,e2e-flows}/… (server-to-server)
    F-->>B: rendered dashboard
```

The backend is a **pure resource server**: it fetches the IdP's JWKS once (cached,
refreshed on key rotation) and verifies the signature, `iss`, `aud` and `exp` of
each bearer token locally. There is no per-request call to the IdP.

A failed verification answers `401` with a problem `reason`:
`token_expired`, `unknown_signing_key` (the token's `kid` is no longer in the
JWKS, e.g. after a rotation), `jwks_unavailable`, `invalid_token`,
`malformed_token` or `missing_token`. The portal treats every one of these as a
dead session: server-side API calls redirect to `/logout`, which clears the
Auth.js session and ends the IdP session, and the login page explains that the
session expired. The Auth.js `jwt` callback also flags the session once the
stored access token's `expiresAt` has passed, so navigation logs out before the
next API call. A `403 not_a_portal_member` is an authorization failure, not a
dead session, and keeps the user on `/unauthorized`.

Access is decided by **group membership**, not just a valid token. Every guarded
route requires the caller to be in `PORTAL_GROUPS` (default `nyawit-admins`); a
valid IdP account without the group gets `403 not_a_portal_member`. A blank
`PORTAL_GROUPS` falls back to the default, so it can never admit everyone. By
default `aud` must equal `OIDC_CLIENT_ID`; set `OIDC_AUDIENCE=` (empty) to skip
that check.

### The two network views (bundled Authentik)

The browser uses the public issuer; containers use internal URLs:

| Variable | Used by | Value in Docker |
| --- | --- | --- |
| `OIDC_ISSUER` | browser + `iss` claim | `http://localhost:9000/…/nyawit/` |
| `OIDC_AUTHORIZATION_URL` | browser redirect | `http://localhost:9000/application/o/authorize/` |
| `OIDC_TOKEN_URL` | container token exchange | `http://authentik-server:9000/application/o/token/` |
| `OIDC_USERINFO_URL` | container userinfo | `http://authentik-server:9000/application/o/userinfo/` |
| `OIDC_JWKS_URL` | API key fetch | `http://authentik-server:9000/…/jwks/` |

Two Authentik behaviours are easy to trip over, and both are handled in
`frontend/src/auth.ts`:

1. **The OAuth2 endpoints are global.** `authorize`, `token` and `userinfo` live
   under `/application/o/`, *not* `/application/o/<slug>/`. Only discovery, JWKS
   and end-session are per-application. Using the slug with `authorize` produces a
   404 right after the login form is submitted.
2. **`iss` follows the Host header.** Authentik builds absolute URLs from the
   incoming request host, so over the compose network that would be
   `authentik-server:9000`. The frontend forwards the public host in
   `X-Forwarded-Host`; the API fetches JWKS internally but validates `iss` against
   the public issuer.

## Repository layout

```
.
├── docker-compose.yml              # postgres + backend + frontend + runner
├── docker-compose.authentik.yml    # Authentik, PostgreSQL, Redis
├── blueprints/nyawit.yaml          # Authentik OAuth2 provider + app + group + seeded user
├── .env.example                    # portal config template
├── .env.authentik.example          # bundled Authentik stack config template
├── scripts/init-env.sh             # generates both env files with random secrets
├── runner/                         # the container that executes a spec (Playwright)
├── docs/                           # this documentation
├── frontend/
│   └── src/
│       ├── auth.ts                 # Auth.js / OIDC wiring
│       ├── app/dashboard/          # the portal (server components)
│       ├── lib/backend.ts          # server-side API client (suites)
│       ├── lib/nav.ts              # portal sections + header breadcrumbs
│       ├── lib/suite.ts            # pure helpers for the suite pages
│       ├── lib/contracts-api.ts    # server-side API client for contracts
│       ├── lib/contracts.ts        # pure helpers for contract review
│       ├── lib/flow-api.ts         # server-side API client for E2E flows
│       ├── lib/flows.ts            # pure helpers for the E2E flow pages
│       ├── lib/dashboard.ts        # the dashboard's numbers
│       ├── components/ui.tsx       # client boundary for the Radix Themes primitives
│       └── app/api/auth/[...nextauth]/route.ts
└── backend/
    ├── migrations/                 # SQL schema, applied at boot
    └── src/
        ├── index.ts                # migrate, then Bun.serve + shutdown
        ├── app.ts                  # Hono wiring, error → problem+json
        ├── config.ts               # env contract, validated once at boot
        ├── oidc.ts                 # JWKS cache + local token verification
        ├── lib/api-token-store.ts   # hashed portal API tokens for MCP/scripts
        ├── lib/credential.ts        # accepts an OIDC JWT or a portal token
        ├── lib/mcp-server.ts        # MCP tools over the same stores/run services
        ├── lib/change-verification.ts # commit/diff → touched specs/flows → one-call verification
        ├── lib/contract-model.ts   # contract kinds, statuses, verdicts, subjects
        ├── lib/contract-service.ts # create/review/approve/reject/feedback/validate
        ├── lib/contract-gate.ts    # per-kind gate verdicts
        ├── lib/contract-validator.ts # JSON Schema validation over HttpCall
        ├── lib/contract-diff.ts    # breaking/non-breaking classification
        ├── lib/mockup-app.ts       # sandboxed mockup origin
        ├── lib/groups.ts           # portal group resolution
        ├── lib/suite-model.ts      # suite domain model (statuses, spec paths)
        ├── lib/suite-store.ts      # suites + specs + runs, with version history
        ├── lib/secret-env.ts       # envelope encryption + masking for env secrets
        ├── lib/workspace.ts        # generates the Playwright workspace for one run
        ├── lib/spec-blueprint-model.ts      # recorded scenario model
        ├── lib/spec-blueprint-validation.ts # scenario payload validation
        ├── lib/spec-blueprint-generator.ts  # scenario → Playwright source
        ├── lib/runner.ts           # HTTP/process runner backends
        ├── lib/run-report.ts       # parses the report, HTTP calls, console and traces
        ├── lib/run-service.ts      # orchestrates one run
        ├── lib/flake-model.ts      # spec flake score over recent decided runs
        ├── lib/test-cycle-model.ts  # red-green-refactor cycle model
        ├── lib/test-cycle-store.ts  # cycles + the runs they anchor
        ├── lib/test-cycle-service.ts # starts and advances one cycle
        ├── lib/e2e-flow-model.ts   # E2E flow domain model (steps, verdicts)
        ├── lib/e2e-flow-store.ts   # flows + ordered steps + runs
        ├── lib/e2e-flow-run-service.ts # runs a flow through the run service
        └── routes/                 # health, me, admin, suites, e2e-flows, contracts, api-tokens, mcp
```