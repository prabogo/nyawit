# Test cycles

A run records one verdict. A **test cycle** records the order that makes the
verdict trustworthy: a failing test first, then a passing one on the same spec
version, with an optional refactor. It is the portal's substrate for
agent-driven, test-first work and fast human review.

Stage (`red`/`green`/`refactor`) is still a per-spec declaration. A test cycle is
the proof: it links real run rows and refuses to call a cycle complete unless a
red run happened first on the same source.

```
test cycle
  ├─ red run      (expected: failed)
  ├─ green run    (expected: passed, same spec version)
  └─ refactor run (optional, expected: passed)
```

| Table | Holds |
| --- | --- |
| `test_cycles` | one cycle: `spec_id`, anchored `spec_version`, status, the red/green/refactor run ids |
| `runs.cycle_id` | the cycle a run belongs to |

## The rules

1. **Red comes first.** A cycle starts at `red_expected`. Only a `failed` run
   advances it to `green_expected`. A red run that `passed` leaves the cycle
   `red_expected` with verdict `unmet` — the test did not prove a missing
   behaviour.
2. **Green must match the red spec version.** The red run anchors `spec_version`.
   Editing the spec afterwards marks the cycle `stale`; a green run is refused
   with `409` and the UI asks for a fresh red run.
3. **Only a pass completes a stage.** `errored`, `unavailable`, `cancelled` and
   in-flight runs never advance the cycle. `unavailable` is never a pass.
4. **A cycle is complete when green passed** on the anchored version. Set
   `TEST_CYCLE_REQUIRE_REFACTOR=true` to require a passing refactor run too.
5. **One active cycle per spec.** Starting while one is active returns that cycle
   (`created: false`) instead of creating a duplicate.
6. **Sign off the last passing run.** The sign-off target is the refactor run when
   it passed, otherwise the green run.

| Status | Expected next stage |
| --- | --- |
| `red_expected` | `red` |
| `green_expected` | `green` |
| `refactor_expected` | `refactor` |
| `stale` | `red` (restart) |
| `complete` / `abandoned` | none |

## Definition of done

Every read returns `signoffRunId` (the final passing run a human signs off) and
`definitionOfDone`, a checklist the agent can act on:

- a failing red run was recorded;
- a passing green run exists on the same spec version;
- the red and green versions match the cycle anchor;
- a refactor run passed when required;
- the cycle is closed.

## API

```
POST /api/specs/:specId/test-cycles      start (reuses an active cycle)
GET  /api/specs/:specId/test-cycles      history for one spec
GET  /api/specs/:specId/test-cycle       current cycle + next step
GET  /api/test-cycles                    list (?status=&spec=&limit=)
GET  /api/test-cycles/:id                one cycle with its runs
POST /api/test-cycles/:id/run            { stage: red|green|refactor, environment?, env?, baseUrl? }
POST /api/test-cycles/:id/abandon        close an active cycle
```

`POST /test-cycles/:id/run` is synchronous like a normal run and answers `201`
with `{ cycle, run }`. A spec-version change answers `409` and marks the cycle
`stale`; an out-of-order stage answers `422`.

## MCP

`verify_change` is the single MCP entry point for test cycles. Given a commit
or diff (or explicit `specs`/`flows`) it resolves the touched specs and flows,
starts or reuses each spec's cycle, drives red through green (and refactor when
required), runs touched flows, and returns verdicts, evidence digests, any
failing HTTP call, the definition of done and the next action in one envelope.
Repeat it until the verdict is `met` and `definitionOfDone.passed` is true.
Manual cycle administration stays in the dashboard and REST API; sign-off stays
a human browser-session action and is not exposed over MCP.

## Human review queue

`/dashboard/review` groups cycles by the action they need: record a red run,
implement green, refactor, restart a stale cycle, or sign off a completed
cycle's final passing run. Opening a cycle shows the red/green/refactor runs
side by side, the definition of done, and the actions. The dashboard's **Review queue** block
mirrors those buckets with a count per action plus contracts awaiting review, and
**Needs attention** also calls out stale cycles and completed cycles awaiting sign-off.

## Contracts

Before a green run can complete a cycle, the spec's blueprint contract must be
approved and satisfied. UI specs need an approved `ui-mockup` covering the spec's
route and selectors (a shared bundle approval covers every linked spec); API and
GraphQL specs need an approved schema for each touched operation and zero contract
violations over the run's captured HTTP calls. `contract_missing`,
`contract_stale`, `contract_violation` and `rehearsal` stay distinct verdicts.
`CONTRACTS_ENFORCE` defaults to `enforce` (`off` and `warn` are operator
overrides), and existing blueprint specs without an approved contract fail with
`contract_missing`. See [`contracts.md`](contracts.md).

## Enforcement

`TEST_CYCLE_ENFORCE` controls the sign-off gate:

| Value | Effect |
| --- | --- |
| `off` (default) | cycles are advisory; safe on an existing deployment |
| `warn` | the sign-off policy shows an advisory check, but approval is allowed |
| `enforce` | approving a `passed` run requires a complete cycle whose final passing run is that run |

`TEST_CYCLE_REQUIRE_REFACTOR` (default `false`) adds the refactor stage to the
definition of done.

## Flake data

Test cycles prove test-first work; flake intelligence is the counterpart for
repeatability. Specs expose a flake score over the last N completed runs, and can
be tagged quarantined. See [`flake-intelligence.md`](flake-intelligence.md).

## Non-goals

- Flow-level cycles: a flow composes specs, so each spec can hold its own cycle.
- Git or commit binding: specs live in the portal, not a checkout.
- Automatic code generation or failure summarising.
