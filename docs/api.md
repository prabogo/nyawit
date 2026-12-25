# API

Every route except the probes requires an OIDC bearer token and portal group
membership (see [`architecture.md`](architecture.md)). The MCP endpoint accepts
either an OIDC JWT or a portal API token; see [`mcp.md`](mcp.md).

An authentication failure answers `401` with a problem `reason`:
`token_expired`, `unknown_signing_key`, `jwks_unavailable`, `invalid_token`,
`malformed_token` or `missing_token`. The portal treats these as a dead session
and logs the user out. `403 not_a_portal_member` is an authorization failure,
not an authentication failure, and keeps the session.

```
GET  /health                  no auth — liveness probe
GET  /ready                   no auth — readiness probe (pings PostgreSQL)
GET  /api/me                  bearer token + portal group → identity
GET  /api/me/claims           bearer token + portal group → raw claims (non-production only)
GET  /api/admin/ping          bearer token + portal group

GET    /api/tokens            list portal API tokens (browser session only)
POST   /api/tokens            create a token → 201 with the one-time secret
DELETE /api/tokens/:id        revoke a token (immediate; the next use is 401)

POST   /mcp                   MCP (Streamable HTTP, stateless); bearer token is an
                              OIDC JWT or a portal API token

GET    /api/catalog                the run status/browser vocabularies
GET    /api/environments           list environments + the default key
POST   /api/environments           create an environment (seeded: dev, staging, prod)
PATCH  /api/environments/:id       update an environment (setting a default clears the old one)
DELETE /api/environments/:id       delete a non-default environment
GET    /api/runner/status                 whether a runner is configured, and how
GET    /api/suites               list suites (?search=)
POST   /api/suites               create a suite
GET    /api/suites/:id           one suite + its specs (accepts an id or a key)
PUT    /api/suites/:id           update a suite (partial, merged)
DELETE /api/suites/:id           delete a suite and its specs

GET    /api/specs                  list specs (?suite=, ?search=, ?status=, ?quarantined=, ?window=)
                                    the flake score uses the last 20 completed runs by default
POST   /api/specs                  create/import a spec (body carries its source)
POST   /api/specs/blueprint        create a Playwright spec from a recorded scenario payload
GET    /api/specs/:id              one spec, with source, versions, flake score and quarantine tag
PATCH  /api/specs/:id              update a spec (partial; bumps a version on a source change)
PATCH  /api/specs/:id/scenario     replace a UI scenario and regenerate its source
PATCH  /api/specs/:id/quarantine   tag a spec quarantined (`{ quarantined, reason? }`)
POST   /api/specs/:id/quarantine   same as PATCH
DELETE /api/specs/:id/quarantine   clear a spec's quarantine tag
GET    /api/specs/:id/flake        flake summary over the last N completed runs (?window=)
DELETE /api/specs/:id              delete a spec
GET    /api/specs/:id/versions/:v  one version's source

GET    /api/assets                 list the global file library (?search=)
POST   /api/assets                 upload a file (`{ fileName, name?, contentType?, dataBase64 }`)
GET    /api/assets/:id             one asset's metadata
GET    /api/assets/:id/content     stream the file bytes
DELETE /api/assets/:id             delete an asset → 409 while a spec references it

GET    /api/recordings             recording availability and this user's sessions
POST   /api/recordings             start a browser recording (`{ suiteId, url, browser? }`)
GET    /api/recordings/:id         poll recorded steps (?since=)
POST   /api/recordings/:id/stop    close the browser, return the steps
POST   /api/recordings/:id/file    attach a library asset to a waiting file chooser
POST   /api/recordings/:id/save    validate and store the recorded steps as a spec (no env)

Each recorded step carries `delaySeconds`, the whole-second pause before the
action (0–600). The generator replays a non-zero delay before the step. Saving a
recording creates the spec without a spec env; set the env on the spec edit page
once the script exists.

POST   /api/specs/:id/run          run one spec now (body optional) → 201 with the finished run
POST   /api/specs/:id/cancel       stop the in-flight run for a spec → { ok, cancelled }
POST   /api/runs                   run a spec (id in the body) — the CI/script entry point
GET    /api/runs                   run history (?spec=, ?suite=, ?status=, ?limit=)
GET    /api/runs/:id               one run with every per-test result, its HTTP calls (request/response
                                   headers and full bodies), console output, screenshot and trace metadata
GET    /api/runs/:id/screenshots/:screenshotId
                                   the PNG bytes for one screenshot
GET    /api/runs/:id/traces/:traceId
                                   the Playwright trace ZIP for one failed test
DELETE /api/runs/:id               delete a run

GET    /api/specs/:specId/test-cycles      test cycle history for one spec
POST   /api/specs/:specId/test-cycles      start a test cycle (reuses an active one)
GET    /api/specs/:specId/test-cycle       current cycle, next step and definition of done
GET    /api/test-cycles                    list test cycles (?status=&spec=&limit=)
GET    /api/test-cycles/:id                one test cycle with its runs
POST   /api/test-cycles/:id/run            run the next stage (`{ stage: red|green|refactor }`)
POST   /api/test-cycles/:id/abandon        close an active cycle

GET    /api/e2e-flows/catalog              step kinds and run/step status vocabularies
GET    /api/e2e-flows/candidates           suites and suite-scoped specs a step may point at

GET    /api/e2e-flows                      list flows (?search=)
POST   /api/e2e-flows                      create a flow, with its ordered steps
GET    /api/e2e-flows/:id                  one flow + its ordered steps (accepts an id or a key)
PUT    /api/e2e-flows/:id                  update a flow (partial; `steps` replaces the whole list)
DELETE /api/e2e-flows/:id                  delete a flow and its steps

POST   /api/e2e-flows/:id/run              run a flow now (body optional) → 201 with the finished run
POST   /api/e2e-flows/:id/cancel           stop the in-flight flow, including its current step
GET    /api/e2e-flows/:id/progress         live step + completed-step percentage (memory-only)
POST   /api/e2e-flows/runs                 run a flow (id in the body) — the CI/script entry point
GET    /api/e2e-flows/runs                 run history (?flow=, ?status=, ?limit=)
GET    /api/e2e-flows/runs/:id              one run with every step's result
DELETE /api/e2e-flows/runs/:id              delete a run

GET    /api/contracts                       list contracts (?kind=&status=&subject=&limit=)
POST   /api/contracts                       create a draft contract (mockup zip or schema)
GET    /api/contracts/:id                   one contract with shots, subject history and latest decision/rejection note
GET    /api/contracts/:id/diff              classify changes vs the superseded or previous approved (?against=)
POST   /api/contracts/:id/request-review    move a draft contract into review (idempotent in review/approved)
POST   /api/contracts/:id/approve           approve a contract (human browser session only)
POST   /api/contracts/:id/reject            reject a contract with a comment (human session only)
POST   /api/contracts/:id/validate          retroactively validate stored runs ({ limit?, runIds? })

GET    /api/runs/:id/evidence               manifest, digest and signed/verified state
GET    /api/runs/:id/evidence/bundle        signed ZIP of the evidence bundle
GET    /api/evidence/public-key             the Ed25519 signing key(s)
POST   /api/evidence/verify                 verify a digest/manifest signature

POST   /api/runs/:id/signoff                record a per-run QA sign-off
GET    /api/signoffs                        list sign-offs (?target=&decision=&limit=)
GET    /api/signoffs/:id                    one sign-off with its verification state
POST   /api/signoffs/:id/supersede          replace a sign-off (append-only)
```

## Errors

Errors are **problem+json** (`type`, `title`, `status`, `detail`, plus extensions).
Management writes are validated (`422` with a readable field list), and a duplicate
suite key or spec path answers `409`.

A run answers **`201` for every outcome it recorded** — including `unavailable` and
`errored` — because a run that could not execute is a fact with a reason, not a
request failure. Only an unknown id is a `404`. The same applies to a flow run.
Runs are admitted at most `RUNNER_CONCURRENCY` at a time; excess runs queue on the
backend and then on the runner, and queue time does not count toward
`RUN_TIMEOUT_SECONDS`.

A sign-off is separate from the run status: `POST /api/runs/:id/signoff` answers
`201` with the immutable decision, `422` for an `unavailable`/`cancelled` run or a
non-passing approval without an override, and `409` while the run is still
executing or already has an active sign-off (supersede it instead). Recording or
superseding a sign-off requires a human browser session: an API token gets
`403` (`api_token_not_allowed`). Deleting a signed-off run answers `409`. See
[`evidence.md`](evidence.md).

UI mockup contracts are shared by bundle digest (`subject: mockup:<digest>`);
creating the same zip for several specs returns the same contract and records each
spec/route usage in `usages`, so one approval covers all of them.
Contract approval and rejection require a human browser session: an API token gets
`403` (`api_token_not_allowed`). Only an `in_review` contract can be approved or
rejected (`409` otherwise), and approving a `passed` run answers `422` when
`CONTRACTS_ENFORCE=enforce` and the spec's contract gate is not met. Contract
responses include the latest decision summary (`latestSignoff`) and, when this
revision supersedes a rejected contract, that note as `previousRejection`. See
[`contracts.md`](contracts.md).

Spec flake score is `failed / (passed + failed)` over the most recent N decided
runs (`passed`/`failed` only, default 20); `flaky` is true when both outcomes
appear in that window. Quarantined specs are tagged with a reason but remain
visible and runnable. See [`flake-intelligence.md`](flake-intelligence.md).

A run's JSON carries screenshot and trace **metadata** (`phase`, `command`,
`byteSize`, `fileName`, …) on the run and on each test, never the bytes;
`GET /api/runs/:id/screenshots/:screenshotId` serves one image and
`GET /api/runs/:id/traces/:traceId` serves one trace. A deleted run deletes its
screenshot objects and traces with it.

Flow-specific validation (`422` step index, duplicate key `409`, all-or-nothing
`steps`, per-step `delaySeconds`) is described in [`e2e-flows.md`](e2e-flows.md).
Each step's `delaySeconds` is whole seconds before that step, default `1`, `0`
disables the pause.

Spec and flow payloads accept a `stage` of `red`, `green` or `refactor`
(default `green`). A run and a flow run return the snapshotted `stage` plus a
derived `expectation` (`met`, `unmet`, `not_applicable`) computed from that
stage and the run status. See [`e2e-flows.md`](e2e-flows.md#stages).

Test cycles are separate from the stage field: a cycle records the order red →
green → refactor across real runs and binds them to one spec version. A
`/test-cycles/:id/run` request answers `201` with `{ cycle, run }`, `409` when
the cycle is stale or closed, and `422` when the stage is out of order. Each
cycle reports `signoffRunId` — the refactor run when it passed, otherwise the
green run — and `signedOff` reflects an approval on that run. See
[`test-cycles.md`](test-cycles.md).

Suite payloads accept a shared `baseUrl` plus `baseUrlByEnvironment`, a map of
environment key to URL, e.g.
`{ "staging": "https://staging.example", "prod": "https://example.com" }`. A run
uses an explicit run `baseUrl` first, then `BASE_URL` in the merged env, then the
selected environment's suite URL, falling back to the shared `baseUrl`.

Suite, spec and flow payloads also accept two env fields:

- `env` — shared values that apply to every environment.
- `envByEnvironment` — per-environment overrides keyed by environment key, e.g.
  `{ "staging": { "BASE_URL": "https://staging.example" } }`. An override wins
  over the shared value for that environment only.

Secret-like env keys (passwords, tokens, API keys, credentials) are encrypted
at rest with a per-suite/flow DEK and are returned masked as `[REDACTED]` from
every read endpoint. Sending `[REDACTED]` back in an update keeps the stored
secret; sending a new value replaces it, and an empty value clears it.

Run requests accept an `environment` key (omitted ⇒ `dev`; the run buttons
preselect the environment marked default). The run and flow-run records snapshot the resolved
`environment` alongside the merged `env` they used. See
[`configuration.md`](configuration.md#environments).