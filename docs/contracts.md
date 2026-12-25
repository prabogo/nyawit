# Contracts

A **contract** is an expectation a human froze before the work existed, addressed by
digest and checked by the portal against captured evidence. The UI contract is a mockup
bundle; the API contract is a request/response JSON Schema. Both use the same
lifecycle, approval and gate.

## Lifecycle

```
draft -> in_review -> approved
             |           |
             |           +--> stale (new upload or superseded contract)
             +--> rejected
```

- Approval is a human browser-session action; API tokens cannot approve or reject.
  Desktop/local auth is treated as a human session.
- Rejection requires a note, stored as a contract sign-off. Contract reads expose
  `latestSignoff` (decision, comment, reviewer, timestamp). Uploading a new contract
  for the same subject and kind, or a new UI bundle for a spec route, links the prior
  rejected contract with `supersedes_id` and returns its note as
  `previousRejection`, so the next revision automatically carries the reviewer's
  feedback.
- `approved_digest` is pinned at approval and never mutated. Later uploads create a new
  row. Per-subject contracts mark the previous approved row `stale`; a new shared UI
  bundle leaves the old bundle approved for specs still attached to it and moves only
  the specs attached to the new digest.
- Approval must happen before the implementation run it judges.
- `provenance: derived` schemas come from captured responses and never satisfy the
  gate until a human explicitly promotes them to `authored` during approval.
- `CONTRACTS_ENFORCE` defaults to `enforce`; `off` and `warn` are operator overrides.

## UI contracts (`ui-mockup`)

- Shared by bundle digest: the contract subject is `mockup:<digest>`. Uploading the
  same zip for several specs reuses one contract and records each spec/route usage,
  so the review queue shows one mockup and approving it approves every spec on that
  bundle. Uploading a different zip creates a new bundle contract; the spec moves to
  it while specs still on the old bundle keep using the old one.
- Artifact: zip of static HTML with root `index.html`, a required
  `nyawit-design.json` manifest, allowlisted extensions, and `states` including
  `empty`, `loading` and `error`.
- Ingest rejects zip-slip paths, symlinks, encryption, disallowed extensions and
  archives expanding past 50 MB.
- Bundles are extracted immutably under `MOCKUPS_DIR/<sha256>/` and served from the
  dedicated `MOCKUP_PUBLIC_URL` origin with `sandbox allow-scripts`, explicit origin
  sources, `connect-src 'none'`, `frame-ancestors <portal origin>`, no cookies and
  `nosniff`.
- The manifest `testIds` are the selector contract: scenario selectors must be a
  subset; approval records the reviewed states and reviewer trace.
- Rehearsal runs against the mockup return `rehearsal`, never `green`.

## API contracts (`api-schema`)

- Artifact: a request/response JSON Schema pair or an OpenAPI 3.1 document reduced to
  one contract per operation (`METHOD /path`). Schemas are normalized to JSON Schema
  2020-12 and validated with Ajv.
- Validation runs over stored `HttpCall` records already captured per test: request
  and response bodies, allowlisted headers, content type, and status selection
  (exact -> `2XX` -> `default`). Violations include a JSON Pointer, expected value and
  actual value.
- `[REDACTED]` values are treated as unknown so evidence redaction does not create
  false violations.
- Contract diffs classify changes as `breaking`, `non-breaking` or `identical`.
  By default they compare against the superseded contract, including a rejected
  revision, or the previously approved contract. Breaking changes on an approved
  contract require explicit re-approval with a recorded reason.

## GraphQL contracts (`graphql-schema`)

An SDL document plus optional per-operation response schemas. Operations asserted by
a spec should declare a response schema; captured POST bodies and responses are
validated against it.

## What each contract proves — and does not

| Contract | Proves | Does not prove |
| --- | --- | --- |
| `ui-mockup` | layout regions, hierarchy, spacing, tokens, typography, component inventory, state coverage, selector contract | behaviour, data correctness, accessibility, whether the design is good, real data volume |
| `api-schema` | request/response shape, required fields, types, enums, status classes, no undocumented additions | semantics (a schema-valid `total` can be wrong), authz, idempotency, concurrency, performance |
| `graphql-schema` | operation shape and nullability | resolver behaviour, N+1, authz |
| `test cycle` | behaviour on a real browser | appearance, shape |

A green UI contract says nothing about the API it calls; a green API contract says
nothing about the page that renders it.

## Gates

- `ui-scenario`: approved `ui-mockup` for the spec route with matching bundle digest
  and spec selectors subset of `manifest.testIds`.
- `api` / `graphql`: approved schema for each touched operation and zero
  `contract_violation` results over captured calls.
- Blueprint dispatch is by spec metadata (`builder`); custom specs without blueprint
  metadata do not require a contract. Missing/stale/violating contracts remain
  distinct verdicts and are not collapsed into failed/errored/unavailable.
