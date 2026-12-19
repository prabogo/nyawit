# Flake intelligence

Flake data is the counterpart to [`test-cycles.md`](test-cycles.md): cycles prove
test-first order, flake intelligence shows whether a spec gives the same answer
when nothing about the source changed.

## Flake score

Each spec reports a flake score over its **last N completed runs**. Only `passed`
and `failed` runs are counted; `errored`, `unavailable`, `cancelled` and in-flight
runs have no app verdict and are ignored.

```
score = failed / (passed + failed)   over the most recent N decided runs
flaky = passed > 0 && failed > 0
```

N defaults to **20** and can be set per request with `window` (`GET /api/specs` or
`GET /api/specs/:id/flake`) or in MCP tool calls. A spec with no decided runs has
`score: null`. A consistently failing spec has `score: 1` but `flaky: false`; a
spec that alternates has both outcomes in the window and is flagged flaky.

Specs carry these fields on list/detail responses:

- `flakeScore`, `flakeSampleSize`, `flakePassed`, `flakeFailed`, `flakeWindow`
- `flaky` (both passed and failed in the window)
- `quarantined`, `quarantineReason`, `quarantinedBy`, `quarantinedAt`

## Quarantine tagging

A spec can be tagged quarantined with a reason without changing its source or
history. Quarantined specs are called out on the dashboard, badged and filterable
in the specs table, and shown on the spec page. They are not hidden or skipped
automatically — the tag is an explicit human signal.

```
PATCH  /api/specs/:id/quarantine   { quarantined: true, reason? }
POST   /api/specs/:id/quarantine   same
DELETE /api/specs/:id/quarantine   clear the tag
PATCH  /api/specs/:id              { quarantined, quarantineReason } is also accepted
```

MCP: `update_spec` takes `quarantined` and `reason`.

## Spec-level history chart

The spec page shows a doughnut chart of the exact runs counted in its flake
window, split into passed and failed segments with the passed ratio in the
centre and a pass/fail legend beside it. The doughnut is paired with a failure
breakdown grouped by failed test name (with a link to the latest failing run),
the latest pass/fail streak, and a small-sample warning when fewer than five
decided runs exist. Per-spec charts are independent of the dashboard's global
14-day activity chart. The pure helpers are `buildFlakeHistory`,
`summariseFlakeFailures` and `flakeStreak` in `frontend/src/lib/dashboard.ts`;
the chart is `FlakeDonut` in `frontend/src/components/dashboard-charts.tsx`.

## Data model

The schema defines `quarantined`, `quarantine_reason`, `quarantined_by` and
`quarantined_at` on `specs`. Flake scores are derived from
`runs` at read time — there is no stored aggregate to drift from run history.
