# Runs in Nyawit

The portal runs Playwright specs you store in it and shows the result — including
the request and response of every call a test made — method, URL, headers,
status and bodies.

It is the automated counterpart to a manual test run: a manual run is a human
recording "I executed this recipe"; a stored run executes a `.spec.ts` file and
reports each Playwright test.

---

## 1. The model

```
suite                    spec                    run                    test result
demo                 →  e2e/ReserveStock.spec.ts → run_…              → test("…")
                                                       │                     ├ state: passed|failed
                                                       ├ status: passed       ├ error message/stack
                                                       ├ counts, duration     ├ HTTP calls
                                                       ├ Runner output        │  (method, url, status,
                                                       └ who pressed Run      │   headers and full bodies)
                                                                              ├ console + page errors
                                                                              └ retained failure trace
```

| Concept | Table | Notes |
|---|---|---|
| **Suite** | `suites` | One suite. `key` is its short folder name (`demo`). Holds the baseline env values. |
| **Spec** | `specs` | One `.spec.ts` file. The **source lives in the row**, so it is editable and runnable without a git checkout. |
| **Version** | `spec_versions` | Bumped only when the source changes (a rename is not a new version). |
| **Run** | `runs` | One execution. **Snapshots** spec name/path, suite key and base URL, so deleting a spec never rewrites history. |
| **Result** | `run_tests` | One row per Playwright test, with the HTTP calls and console output it produced. |
| **Evidence** | `run_screenshots` | One image per test boundary and UI action, linked to its test when known. The row keeps metadata and `sha256`; bytes live in content-addressed screenshot storage. |
| **Trace** | `run_traces` | A Playwright trace retained for a failed test, downloadable alone or in the signed bundle. |

### Run statuses

| Status | Meaning |
|---|---|
| `queued` / `running` | in flight |
| `passed` | every test passed |
| `failed` | at least one test failed — **information about the app** |
| `errored` | the runner itself broke (config error, no report, timeout) — **information about the harness** |
| `unavailable` | no runner configured, so nothing ran |
| `cancelled` | stopped |

`failed` and `errored` are kept apart on purpose: conflating them is how a broken
runner looks like a broken app.

> **`unavailable` is not a pass.** A deployment without a runner records that
> state, with the reason: an unconfigured capability must never look like a
> passing run.

---

## 2. Recording a scenario

Nothing needs a git checkout at run time. `/dashboard/suites` → **New suite**,
then open the suite → **Record scenario** (`/dashboard/specs/builder`).

The recorder is the **only** create mode. There is no code-paste screen: you
order steps (navigate, click, fill, press, select, check, expect …) and the
backend generates the Playwright source. REST and GraphQL checks use the same
form. An AI agent can do the same through the MCP `create_scenario` tool.

### Building a spec from a scenario

The name is the only identity input: it becomes PascalCase, and that one value is
the spec name, the `e2e/<Name>.spec.ts` path and the test title. Neither the path
nor the test title is asked for in the form. `POST /api/specs/blueprint`
validates the scenario, generates the Playwright source and stores it as a normal
spec — editable, versioned and runnable like any other.

A step value reads an env variable with `$KEY`; dynamic tokens belong in env
values, because only env is resolved per run. The recorder does not ask for env:
save the spec first, then set its env on the edit page once the source exists.
The generator emits only `JSON.stringify` literals and fixed `env(...)` calls,
so a value cannot inject code. Generated specs import the evidence fixture from
`../qa/fixture`; the fixture records HTTP calls, console output, page errors and
screenshots without changing the test's behaviour.

### A quick local check

One suite with one spec is enough to exercise the whole path. Create it in the UI
(**Suites → New suite**, then **Record scenario** with the name `Reserve Stock`,
which becomes `e2e/ReserveStock.spec.ts`) then press **Run**. Fill in the suite
env first — an incomplete env fails visibly on the first run, which is the
correct outcome.

### Recording in a real browser

`/dashboard/specs/record` starts a **native capture** session: the runner opens a
headed browser on the shared Xvfb display and injects a recorder, and the portal
embeds a second, **input-enabled** noVNC viewer (`LIVE_RECORD_PORT`, default
6081). On a desktop runner (`RUNNER_DISPLAY_MODE=host`) the browser is already a
real window, so the portal hides the embedded live section entirely. Selecting a
suite and environment prefills the **Start URL**: the environment defaults to
**Shared** (the suite's shared base URL), and picking an environment uses that
environment's base URL instead (falling back to the shared base URL or
`https://`). The field stays editable for deep links. When you stop, the console asks for a
name and description and stores the recorded steps; the spec env is set
afterwards on the edit page. To the runner this is control traffic, not a run:

| Method | Path | Purpose |
|---|---|---|
| POST | `/record/start` | `{ url, browser? }` → `{ sessionId }` |
| GET | `/record/events?since=` | new steps + `pendingFileChooser` |
| POST | `/record/file` | stage a library asset for a waiting file chooser |
| POST | `/record/stop` | close the browser, return the recorded steps |

The recorder emits the same `ScenarioStep` shape the builder uses — clicks,
fills, selects, checks, keys, double-clicks, navigation helpers, uploads and
assertions. It never stores Playwright code. Each step also carries
`delaySeconds`: the whole-second pause before that action (capped at 600), which
the generated spec replays with `qa.wait(...)` before running the step. Blocking an `<input type=file>`
opens a chooser: the portal asks for a library file, the backend stages its bytes
on the runner, and an `uploadFile` step bound to that asset id is recorded.

One browser is shared, so **recording and running exclude each other**: `/run`
answers 409 while a session is active, and `/record/start` answers 409 while a run
is queued or executing. Sessions expire on idle (`RECORD_TIMEOUT_SECONDS`) and cap
their step count (`RECORD_MAX_STEPS`).

### Files in a run

Uploaded files live in the global **file library** (`/dashboard/assets`).
A spec references an asset by id (`metadata.scenario` / `spec_assets`), and the
backend ships only those files into the workspace as `qa-assets/*` plus a
`qa/assets.json` manifest. The fixture resolves the manifest and calls
`setInputFiles`; a missing file is an `errored` run with the id in the message.

---

## 3. Running a spec

Press **Run** on a spec page, or `POST /api/specs/:id/run`.

The call is **synchronous** from the browser's point of view: it answers with the
finished run. A one-spec run takes tens of seconds, which is acceptable for a
button press and far simpler than a job queue. Internally the API admits at most
`RUNNER_CONCURRENCY` runs at a time, submits each run to the runner with a `202`,
and polls until it finishes. Time spent queued does not count against
`RUN_TIMEOUT_SECONDS` (default 300); the deadline starts when the runner actually
starts executing the run.

What happens:

1. the route loads the spec and its suite, and merges env as
   **suite ← spec ← flow ← per-run override** (later wins) — the one precedence
   rule every surface shares (flow > spec > suite), which is how you point one
   script at another tenant `{ "tenant_id": "…" }` without editing it;
2. a throwaway Playwright workspace is generated around the spec
   (`backend/src/lib/workspace.ts`);
3. the runner executes `playwright test <spec>` with the merged env and the
   generated config; headed mode is enabled when the live browser view is up;
4. the JSON reporter's report, captured HTTP calls, console output and any
   retained failure trace are parsed and stored as the run and its per-test rows.

Concurrent presses on the **same spec** join the in-flight run instead of starting
a second container.

### What the portal shows while a run is in flight

Because step 3 blocks, the spec page cannot simply wait: the QA would stare at an
unchanged screen for up to a few minutes and press Run again. So the Run control
(`frontend/src/components/run-button.tsx`) watches the form's submission
state and, while a request is outstanding, renders:

* the button as `Running…` with the design system's own spinner,
* a progress panel with an indeterminate sweep, a phase caption
  (`describeRunProgress`) and an `m:ss` elapsed clock (`formatElapsedClock`),
* a **Stop** button that immediately cancels the runner process.

Pressing Stop sends a cancel request through the portal's own route (the browser
never holds the API token). The backend targets the exact `runId` it gave the
runner, removing it from the backend or runner queue or killing its process
group — Playwright and every browser it launched — and the run resolves with
`cancelled: true`. The run is stored as `cancelled` with whatever output and
evidence it had produced so far, and the page redirects to that report just as
it would for a finished run.
Closing the tab still does **not** cancel: the Stop button is the explicit
control.

The panel deliberately shows **no percentage**: the request has no intermediate
milestones the browser can observe, so a fabricated bar would be a lie. When the
action returns, the redirect to `/dashboard/runs/:id` replaces the page —
that is the "go to the result" step, and it needs no client navigation.

Flow runs are the exception: the portal sequences their steps, so the flow run
service publishes the current step and a completed-step percentage while the
request is open. It also waits each step's own delay (one second by default)
before that step runs. The spec-run panel above stays indeterminate because a single
Playwright process gives the portal no such milestones.

### What gets generated

| File | Purpose |
|---|---|
| `playwright.config.js` | A plain config object: one worker, JSON reporter to `.qa-run/report.json`, base URL and browser from `QA_*` env. The workspace has no `node_modules`, so the config does not require the Playwright package. |
| `qa/fixture.ts` | A generated fixture that records every request/response (headers and full bodies), captures console output and page errors, captures the page before/after each test and after every UI action, and exposes the `qa` helpers used by generated specs. Instrumentation must never turn a green test red. |
| `e2e/<path>` | The spec itself, at its stored path (so `../pages/…` imports still resolve if you uploaded those files too). |

Results are files, not stdout: Playwright's JSON reporter writes
`.qa-run/report.json` (including the trace attachment of a failed test), and the
fixture appends calls to `.qa-run/http-calls.json`, console and page errors to
`.qa-run/console.json`, and screenshots metadata to `.qa-run/screenshots.json`.
HTTP bodies are stored in full and redacted before persistence; the portal only
truncates them for display.

`trace: "retain-on-failure"` means a failed test leaves a Playwright trace with
its DOM snapshots, actions and network timeline. The runner copies the trace into
the evidence bundle, and the portal serves an embedded timeline plus the raw
`.zip` for the official Playwright trace viewer.

### Visual evidence

A verifier should not have to trust a green row. Every UI run also leaves images
(API and GraphQL specs skip screenshot capture, and the run report hides
screenshots for those surfaces):

* one **before** each test, one **after** each test (labelled **failure** when
  the test failed), and one after every UI action the generated `qa` helpers
  perform;
* screenshots live in `.qa-run/screenshots/` and a sidecar
  `.qa-run/screenshots.json` names each one (phase, command, test title path);
* the runner returns them as base64 with the run, and the portal writes them to
  content-addressed object storage (`SCREENSHOTS_DIR`) while keeping metadata,
  `storage_path` and `sha256` in `run_screenshots`; the portal serves each image
  separately at `GET /api/runs/:id/screenshots/:screenshotId`;
* the portal renders them as a gallery, and clicking a frame opens an in-page
  viewer with the caption and counter, previous/next buttons, a thumbnail strip
  when there is more than one frame, and Escape/arrow-key navigation. Each frame
  still links to the full image so it can be opened in its own tab.

The cap (default 160 images, 60 MB per run) keeps a runaway spec from filling
the disk; a failure frame is never dropped for the cap. Traces have their own
caps (default 20 files, 30 MB per run). Browsers that render the
spec headed under the live view produce the same screenshots, so a headless and
a watched run leave comparable evidence.

Two details in that generated fixture are load-bearing:

* **Evidence is best-effort.** A capture failure is swallowed; losing an image is
  far better than turning a passing spec red.
* **Calls are attributed by the active test's title path**, not by order, so a
  retry or a reordered test cannot inherit another test's requests.

Playwright's JSON report shape is nested (`suites[].specs[].tests[].results[]`).
The parser walks that tree and maps Playwright's `expected` / `unexpected` /
`flaky` / `skipped` vocabulary onto the portal's `passed` / `failed` / `pending`
/ `skipped`. An unrecognised report yields **no** tests, which resolves to
`errored`, never `passed`.

---

## 4. The runner service

`runner/` is a Bun service that owns Playwright and its browsers. The API
container stays `oven/bun:1.4-slim` — no browser, no Playwright, no Docker
socket — so a crashed browser cannot take the portal down.

```
POST /run                    { runId, files, spec, env, browser, baseUrl, timeoutMs }
     -> 202                  { runId, status: "queued" }
GET  /run/:runId             ->                        { runId, status, queuedAt, startedAt, finishedAt,
                                                        result? }
                                                       result = { exitCode, output, report, httpCalls,
                                                                  console, screenshots, traces,
                                                                  timedOut, cancelled, error }
POST /run/:runId/cancel      -> { ok, cancelled }
GET  /health                 -> { status, ready, running, queued, concurrency, live }
```

`POST /run` returns as soon as the run is queued; the API polls `GET /run/:runId`.
The runner's execution timer starts after the run acquires a slot, so queue time
cannot be reported as a timeout. `runId` is generated by the API before the first `await`, so a Stop pressed
immediately after Run can target the execution even if the runner has not spawned
Playwright yet. A cancel for a queued run removes it from the line; a cancel that
races ahead of `/run` is remembered briefly and cancels the launch when it
arrives. Killing uses the child's process group on POSIX (detached spawn) and
`taskkill /T` on Windows, so browser subprocesses do not survive the stop.

Compose starts it automatically; `make up` is all you need. Configuration:

| Variable | Effect |
|---|---|
| `RUNNER_URL` (API) | Where the API posts. Empty → runs record `unavailable`. |
| `RUNNER_TOKEN` (both) | Required shared secret (`X-Runner-Token`), generated by `scripts/init-env.sh`. The runner refuses to start without it unless `RUNNER_LOCAL_MODE=true`. |
| `RUNNER_LOCAL_MODE` (runner) | `true` only for the local desktop build; allows startup without a token on loopback. |
| `RUN_TIMEOUT_SECONDS` (API) | Hard limit for one run, measured from execution start. |
| `RUNNER_CONCURRENCY` (API + runner) | Concurrent runs. The API admits this many and queues the rest before submitting; each browser is hundreds of MB, so raise only with memory to back it. Live view clamps the runner to 1. |
| `RUNNER_MAX_SCREENSHOTS` | Screenshots kept per run (default 160). |
| `RUNNER_MAX_SCREENSHOT_BYTES` | Total screenshot bytes kept per run (default 60 MB). |
| `RUNNER_MAX_TRACES` | Failure traces kept per run (default 20). |
| `RUNNER_MAX_TRACE_BYTES` | Total trace bytes kept per run (default 30 MB). |
| `LIVE_ENABLED` (runner) | Render headed on Xvfb and serve noVNC. Off keeps runs headless. |
| `RUNNER_DISPLAY_MODE` (runner) | `host` renders on the desktop session with no Xvfb/noVNC (desktop build); unset keeps the container `vnc` shape. |
| `LIVE_PORT` (runner) | Port websockify/noVNC listens on (default `6080`). |
| `LIVE_PUBLIC_URL` (API) | Browser-reachable noVNC base URL embedded by the dashboard. Empty hides the pane. |
| `LIVE_VNC_PASSWORD` (both) | Optional VNC password; passed to x11vnc and appended to the iframe URL. |
| `LIVE_BIND` / `LIVE_PORT` (compose) | Host bind for the published viewer port (default `127.0.0.1:6080`). |

### Runner authentication and trust boundary

`RUNNER_TOKEN` is the service-to-service credential between the API and the
runner. `scripts/init-env.sh` generates a random value; the runner fails closed
at startup when it is empty, except in the local desktop build
(`RUNNER_LOCAL_MODE=true`, where the orchestrator also generates a per-launch
token). Every runner route except `/health` requires `X-Runner-Token`.

The token is a code-execution capability, not just an API key: anyone who can
reach the runner with the token can submit arbitrary Playwright/Node/Bun specs
that run in the runner environment and can reach network services visible to
it. Portal membership is effectively the same capability because members can
run specs through the backend. Keep the runner API port on a private network,
never expose it to browsers or untrusted hosts, treat the token as a secret, and
rotate it (restarting both API and runner) if it leaks. The token does not
sandbox spec code.

The runner's API port (`8090`) is still internal — only the API reaches it. The
**viewer** port is the one exception: a browser cannot render a noVNC canvas it
cannot reach, so `LIVE_PORT` is published to the host.

The generated fixture resolves Playwright through `QA_PLAYWRIGHT_MODULE`, which
the runner sets from its own install. That is why the throwaway workspace can
stay package-free.

### Live browser view

When `LIVE_ENABLED=true`, the container also runs:

```
Xvfb :99                 a virtual display, 1280x800
x11vnc -display :99      exposes it as VNC (view-only, localhost-only)
websockify 0.0.0.0:6080  serves noVNC + proxies the WebSocket to x11vnc
```

The runner sets `QA_HEADED=1` and `DISPLAY=:99`, so Playwright launches a real
browser window on the virtual display. The dashboard gets `liveViewUrl` from
`/api/runner/status` and embeds it in an iframe **while a run is in flight**;
outside a run the pane shows an idle placeholder. The same pane appears on a
flow, where it shows the browser during steps.

Deliberate limits, all consequences of sharing one display:

* **Concurrency is 1.** Two headed browsers would overlap on `:99`, so live mode
  clamps `RUNNER_CONCURRENCY` to one and queues the rest.
* **The viewer is view-only.** x11vnc refuses input, so a QA cannot click the
  application while the spec is driving it.
* **The viewer is not authenticated beyond the optional VNC password.** Treat
  `LIVE_PUBLIC_URL` as an internal address; bind it to `127.0.0.1`
  unless the portal is reached remotely.
* **A missing Xvfb/x11vnc/websockify** disables the live pane and logs the
  reason; runs fall back to headless rather than becoming `errored`.

The stream is intentionally not recorded. Durable evidence stays where it was:
per-test results, every captured HTTP call, console and page errors, screenshots
and retained failure traces in the run report and signed bundle.

### Without Docker (local development)

Run Playwright from the API process instead:

```bash
# in .env
RUNNER_MODE=local
RUNNER_BIN=./node_modules/.bin/playwright   # any working Playwright install
RUNNER_WORK_DIR=/tmp/qa-run
QA_PLAYWRIGHT_MODULE=./node_modules/@playwright/test
```

This needs a runner binary and browsers in the API container, so it is a
development convenience, not a deployment shape.

### Upgrading Playwright

The version is the `mcr.microsoft.com/playwright:<tag>` base image and the
`@playwright/test` pin in `runner/package.json`. Pin both: the bundled browser
build is what a stored spec is executed against, so an upgrade should be a
deliberate change. Keep `DEFAULT_RUNNER_VERSION` in
`backend/src/lib/suite-model.ts` in sync.

---

## 5. What the dashboard shows

Every collection is a **data table** — searchable, sortable, paginated, with
column filters and a row-action menu — and every create or edit has its own page.
Suites, specs, integration runs, the review queue and sign-offs live under the
**Integration** sidebar group, so any of them is one click away.

**`/dashboard`** — the portal's own state, in six blocks:

1. **Pass rate.** A donut over *decided* runs — passed, failed, errored — with the
   outcome mix beside it. A run that never executed (`unavailable`, `cancelled`)
   is counted separately and never in the denominator, because a missing runner
   is not a failing application. With no verdict yet the rate renders as `—`,
   not `0%`.
2. **Needs attention.** One line per fact, worst first: no runner configured, red
   specs and flows, quarantined specs, flaky specs, stale test cycles, completed
   cycles awaiting sign-off, specs that have never run. Each line links to the
   page that fixes it.
3. **Review queue.** Contracts awaiting review and test cycles waiting for a red
   run, a fix, a refactor or a human decision, grouped by the same buckets as
   `/dashboard/review`, each with a count and a link to the queue.
4. **One row per surface** (Suites, E2E flows): collection counts, a proportional
   outcome bar, pass rate, median duration, last run and how many runs never
   executed.
5. **Runs per day**, stacked by outcome over the last fortnight. A day with no
   run keeps its column — a gap in a chart is information.
6. **How a run happens** — a diagram, not a paragraph: suites hold specs, flows
   order specs, the env precedence (`flow > spec > suite`, plus a per-run
   override), and the five steps from pressing Run to a stored verdict with its
   evidence.

All of it is derived from the same lists the table pages render, so the dashboard
cannot drift from them: there is no aggregate endpoint and no cached number.

**`/dashboard/suites`** — every suite as a table: name/key, base URL
(shared or per environment, flagged when unset), spec count, browser, last
update. Search plus a base-URL (Set/Missing) and browser filter. Row actions open
the suite, edit it, or jump to its specs.

**`/dashboard/suites/new`** — the create form.

**`/dashboard/suites/:suiteId`** — one suite, read-only: its env
checklist (which keys are still blank), its specs table, its runs table and its
configuration. Secret-like env values are encrypted at rest and shown masked as
`[REDACTED]`; editing a masked value leaves the stored secret untouched. Editing
and deleting have their own page so that inspecting and changing are separate
intents.

**`/dashboard/suites/:suiteId/edit`** — the configuration form, the
current suite env and the delete action.

**`/dashboard/specs`** — every spec across suites as a table: name, suite,
last-run status, flake score and quarantine tag. Search plus suite, last-run
status (including *Never run*) and quarantine filters. `?suite=<id>` scopes the
view and is what the suite page links to.

**`/dashboard/specs/builder`** — the scenario recorder: ordered steps that become
a Playwright spec (`?suite=` preselects a suite). This is the only create mode;
the spec env is set on the edit page after the source is generated.

**`/dashboard/specs/:specId`** — one spec, read-only: its last-run status,
Run button, its flake score over the last N runs, a
spec-level run history chart, quarantine controls, its runs table, and its
configuration. The source itself is on the edit page — mixing an editor with a
run history made both hard to scan.

**`/dashboard/specs/:specId/edit`** — the source editor, the spec env and
its version history.

**`/dashboard/runs`** — the integration run history as a table: spec, status, test
counts, duration, start time and who triggered it. Search plus status, spec and
started-date-range filters. `?suite=` and `?spec=` scope the view.

**`/dashboard/runs/:runId`** — one full report.

The report shows, per test: state, duration, the failure message and stack,
**visual evidence** screenshots in a gallery with an in-page viewer (previous/next
controls, bottom thumbnail navigation and keyboard support when there are several
frames), **every HTTP call it made** (method, URL, status, duration, headers and
full request/response bodies), the browser **console and page errors**, and any
**retained Playwright trace**. Full bodies are stored in the evidence bundle; the
portal only truncates them for display. The trace opens in an embedded timeline
and can be downloaded for the official Playwright trace viewer. That is the thing
a plain "expected 200, got 500" cannot tell you. A run linked to a test cycle also
shows a **Test cycle** button back to that cycle.

**`/dashboard/review`** — the test-cycle queue, grouped by the action it needs:
sign off a completed cycle's final passing run, restart a stale cycle, implement
green, refactor, or record a red run. Each row links to the cycle and, when
ready, the final passing run.

**`/dashboard/cycles/:cycleId`** — one cycle: its red, green and refactor runs, the
definition-of-done checks, and the next-stage and abandon actions. See
[`test-cycles.md`](test-cycles.md).

---

## 6. API

All routes require a portal-member bearer token.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/catalog` | status/browser vocabularies |
| GET | `/api/runner/status` | is a runner configured, and how |
| GET | `/api/suites` | list suites (`?search=`) |
| POST | `/api/suites` | create a suite |
| GET | `/api/suites/:id` | one suite **with its specs** (accepts an id or a key) |
| PUT | `/api/suites/:id` | update (partial, merged) |
| DELETE | `/api/suites/:id` | delete a suite and its specs |
| GET | `/api/specs` | list specs (`?suite=&search=&status=&quarantined=&window=`) |
| POST | `/api/specs` | create/import a spec |
| POST | `/api/specs/blueprint` | create a spec from a scenario payload (derives the name, path and title) |
| GET | `/api/specs/:id` | one spec, with source, versions, flake score and quarantine tag |
| PATCH | `/api/specs/:id` | update (partial; bumps a version if the source changed, accepts quarantine fields) |
| PATCH/POST | `/api/specs/:id/quarantine` | tag a spec quarantined (`{ quarantined, reason? }`) |
| DELETE | `/api/specs/:id/quarantine` | clear a spec's quarantine tag |
| GET | `/api/specs/:id/flake` | flake summary over the last N completed runs (`?window=`) |
| DELETE | `/api/specs/:id` | delete a spec |
| GET | `/api/specs/:id/versions/:v` | one version's source |
| POST | `/api/specs/:id/run` | **run now** (body optional) |
| POST | `/api/specs/:id/cancel` | **stop** the in-flight run for a spec |
| POST | `/api/runs` | run now (spec id in the body) — the CI/script entry point |
| GET | `/api/runs` | run history (`?spec=&suite=&status=&limit=`) |
| GET | `/api/runs/:id` | one run with per-test results |
| DELETE | `/api/runs/:id` | delete a run |
| GET/POST | `/api/specs/:id/test-cycles` | list or start a test cycle for a spec |
| GET | `/api/specs/:id/test-cycle` | current cycle, next step and definition of done |
| GET | `/api/test-cycles` | list test cycles (`?status=&spec=&limit=`) |
| GET | `/api/test-cycles/:id` | one cycle with its runs |
| POST | `/api/test-cycles/:id/run` | run the next stage (`red`, `green` or `refactor`) |
| POST | `/api/test-cycles/:id/abandon` | close an active cycle |

`POST …/run` answers **201 for every outcome that was recorded**, including
`unavailable` and `errored`: a run that could not execute is a fact with a reason
attached, not a request failure. Only an unknown spec is a 404.

### Triggering from CI

```bash
curl -fsS -X POST "$QA_PORTAL/api/runs" \
  -H "authorization: Bearer $QA_TOKEN" \
  -H "content-type: application/json" \
  -d '{"specId":"spec_…","env":{"tenant_id":"qa"},"baseUrl":"https://demo.staging"}'
```

The response is the finished run, so `status` is the exit signal:
`passed` → 0, anything else → non-zero.

---

## 7. Relation to `source repository`

| `source repository` | Portal |
|---|---|
| one folder per app | a **suite** with the same `key` |
| `e2e/*.spec.ts` | a **spec** at `e2e/*.spec.ts` |
| exported env for `playwright test` | the suite/spec/per-run env merge |
| Jenkins/Buildkite + the runner service | the runner service + the portal's run history |
| a JSON/HTML reporter | stored per test, locally |

The CI pipelines are unchanged and still work — the portal is the "run this one
script now and show me what happened" path, not a replacement for a nightly suite.

A **test cycle** groups the runs that prove red→green→refactor order for one spec
and binds them to a spec version. It sits on top of the run model, so the runner
contract is unchanged: the cycle service calls the same run path and only records
which run was red, green or refactor. See [`test-cycles.md`](test-cycles.md).