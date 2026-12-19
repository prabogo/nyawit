# E2E flows

A spec runs one scenario. A real journey often spans several specs that must run
in a fixed order and share one environment. An **E2E flow** is that ordered
sequence. It composes the suite surface rather than replacing it: every step
points at a real spec and produces a real `runs` row, with its own configurable
pause before it runs.

```
flow (checkout) → step 1 (spec) → step 2 (spec) → run → one row per step
```

| Table | Holds |
| --- | --- |
| `e2e_flows` | a flow: its `key`, name, **stage** and **flow env** |
| `e2e_flow_steps` | the ordered steps — a suite-scoped spec id and its own delay |
| `e2e_flow_runs` | one execution, **snapshotting** name, env and step labels |
| `e2e_flow_run_steps` | one row per configured step, including its delay and skipped ones |

A flow run stores `passed` / `failed` / `errored` / `unavailable` / `cancelled`.
There is no stored `queued`/`running`: a flow run is one synchronous request that
executes every step and answers with the finished record. Live progress comes
from a separate, memory-only read while that request is open.

## The rules

1. **A flow stops at the first non-passing step.** Later steps are recorded as
   `skipped` with the reason, never attempted. Steps usually depend on the ones
   before them, so continuing past a failure only adds noise.
2. **Env precedence is the same everywhere: flow > spec > suite.** One flow can
   run against staging and then dev without editing a single spec: pick the
   environment on the run, and each layer uses its values for that environment
   (a per-environment override wins over the shared value). A per-run override
   wins over the flow. Dynamic values resolve once per run, after the merge, so
   every step sees the same number.
3. **Each step waits its own `delaySeconds` between consecutive specs.** The
   default is **1 second**; set it to `0` for no pause. Different steps can wait
   different amounts. The wait happens only between steps that run — never before
   the first spec, and never after a failure, because the remaining steps are
   skipped.
4. **The flow's verdict is the first non-passing step's verdict.** `failed` means
   a step ran and did not pass; `errored` means a step produced no readable result
   (including "its spec was deleted"); `unavailable` means a step had nothing to
   execute with; `cancelled` means a Stop ended the journey. **`unavailable`
   never reads as green.**

## Environments

A flow, its steps and their suites/specs each keep shared env values plus
per-environment overrides. The run request names one environment (the default
is preselected); every step resolves that same environment, the flow run
snapshots it, and each inner spec run snapshots it too. Secret-like flow env
values use the same at-rest encryption and `[REDACTED]` portal masking as suite
and spec env. Add or rename environments on the **Environments** page; the
seeded Dev, Staging and Prod entries are ordinary records.

## Stages

Every spec and every flow carries a **stage** — `red`, `green` or
`refactor`, default `green`. The stage is what the run is expected to do, so the
same verdict can read as a success or a regression:

| Stage | Expected outcome | What it means |
| --- | --- | --- |
| `red` | `failed` | the test is written first and is supposed to fail |
| `green` | `passed` | the test passes; the business flow may still be incomplete |
| `refactor` | `passed` | the test passes and the behaviour matches the plan |

A run **snapshots** the stage it ran under (`runs.stage`,
`e2e_flow_runs.stage`), so editing a spec or flow later does not rewrite
what an old run was expected to prove. Runs expose `stage` and a derived
`expectation` (`met`, `unmet` or `not_applicable`). Only a genuine
`passed`/`failed` verdict counts; `errored`, `unavailable`, `cancelled`,
`queued` and `running` are never a pass. A red run that passes is `unmet` — that
is the signal to move the stage to `green`.

Flow steps are specs, so each inner run keeps the spec's own stage; the flow
run itself is judged against the flow's stage. Keep the two aligned when a
flow's red/green boundary matters.

A **test cycle** records that same red→green→refactor order across real runs and
binds them to one spec version. It is the stronger, per-spec companion to the
declared stage: see [`test-cycles.md`](test-cycles.md).

## Running a flow

Pressing **Run flow** is synchronous: the API executes each step through the
existing run service, waits that step's delay before it runs, stops on the first
failure, and stores the run plus one row per step. Because each step boots a
browser and the pauses add up, the timeout is sized for a multi-step journey. The
run snapshot records the step delays in its metadata and on each run step, so a
later flow edit does not rewrite what an old run actually did.

While the request is open the run service publishes a memory-only step position.
The client polls `GET /api/e2e-flows/:flowId/progress` and shows the running step,
`completed / total` as a percentage, and the elapsed clock. The percentage counts
processed steps, so a skipped tail still reaches 100% when the flow stops; the
finished run row remains the durable record.

**Run flow** also offers a **Stop** button. Pressing it sets a stop flag, wakes an
inter-step pause instead of waiting out the delay, and cancels the spec run that
is currently executing (same mechanism as stopping a spec). The stopped step is
recorded as `cancelled`, every step after it as `skipped` ("Not run: the flow was
stopped before this step."), and the flow itself as `cancelled`. The report opens
as usual. A cancel for an idle flow answers `cancelled: false` and changes
nothing.

A step whose spec was deleted is kept on the flow (`ON DELETE SET NULL`) and
reported as `errored`, because a flow that silently shrinks is worse than one that
says "this step's spec is gone".

## Creating and updating steps

The step editor selects a **suite first**, then filters the **spec** options to
that suite, so a flow step is always chosen from a real suite/spec pair.
`GET /api/e2e-flows/candidates` returns both `suites` and `specs` (each spec
carries its `suiteId`).

`PUT /api/e2e-flows/:id` with `steps` is all-or-nothing: it replaces the whole
ordered list. A partial list would silently drop the steps it omits. A flow with no
steps, or a step with no spec, is refused with `422` naming the step index
(`steps.1.specId: …`); a duplicate flow key answers `409`. Step order is the array
order on the wire — there is no `ordinal` a client could duplicate or skip. Each
step carries its own `delaySeconds`, a whole number of seconds (`0`–`600`,
default `1`); omitting it on a new step uses the default.