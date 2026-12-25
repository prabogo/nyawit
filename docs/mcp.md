# MCP

The portal exposes a **Model Context Protocol** server so an AI coding agent can
author Playwright specs, verify changes and inspect evidence through the same
stores and run services the browser uses. The toolset is deliberately lean:
discover → author → verify → inspect. Prefer the scenario tool over hand-writing
source: it is the fast path for an agent and keeps evidence capture switched on.

- Transport: Streamable HTTP, stateless, JSON responses
- Endpoint: `POST {backend}/mcp` (`http://localhost:8080/mcp` locally)
- Auth: `Authorization: Bearer nyawit_mcp_…` — a portal-issued API token
- Same portal group rule applies: a token is minted by a member and inherits that
  member's access

The MCP route lives in `backend/src/routes/mcp.ts` and the tools in
`backend/src/lib/mcp-server.ts`. It is a peer of `/api/*`, not a subpath.

## Create a token

1. Sign in to the portal.
2. Open **MCP** in the sidebar (`/dashboard/mcp`).
3. Name the token (for example `ci-agent`) and press **Create token**.
4. Copy the `nyawit_mcp_…` secret immediately. The API stores only its SHA-256 hash,
   so it is not shown again.

The token list shows the prefix, creation time, last use and status. **Revoke**
is immediate: the next request using that token answers `401`. Token management
requires a **browser session**; an API token cannot create or extend another.

Tokens never expire on their own, so revoke a token when an agent or script is
retired.

## Client configuration

Most Streamable HTTP clients accept this shape:

```json
{
  "mcpServers": {
    "nyawit": {
      "type": "http",
      "url": "http://localhost:8080/mcp",
      "headers": {
        "Authorization": "Bearer nyawit_mcp_…"
      }
    }
  }
}
```

Replace the URL with the backend host your deployment exposes. The dashboard is
not the MCP endpoint; a container deployment reaches the backend at its public
`/mcp` path. A self-hosted portal is one shared deployment for many repositories
and agents, so point every repo at the same endpoint and issue each agent its own
token rather than running a separate portal per repository.

## Configure an agent with nyawit-init

`nyawit-init` writes the client config for a supported agent and adds the
spec-to-test workflow to the repository:

```bash
bunx nyawit-init --agents opencode --mcp-url http://localhost:8080/mcp
```

Agent ids: `opencode`, `copilot`, `antigravity`, `claude-code`, `cursor`. The
command prompts for the token (or takes `--mcp-token`) and writes it into each
agent's local config; those config files are added to `.gitignore`, so the
secret is never committed. A fresh clone has no MCP config until you reconnect,
and the injected workflow treats MCP as optional.

Add `--no-mcp` to install only the TDD context, or run `nyawit-init doctor` to
check the result.

The recommended agent loop is:

1. **Discover** with `list_suites`, `list_specs` and `get_spec`.
2. **Contract** before implementation: author the spec's `ui-mockup`,
   `api-schema` or `graphql-schema`, call `create_contract` then
   `request_contract_review`, and stop. Report the contract id, artifact digest
   and review URL. `approve_contract` is deliberately **not** an MCP tool.
   Continue only after a human says go and `get_contract` returns
   `status: approved` with `approved_digest` equal to the submitted digest.
3. **Author** with `create_scenario` (UI journey), `create_spec` (API, GraphQL
   or custom Playwright) and `update_spec`; use `list_flows`/`get_flow` and
   `create_flow`/`update_flow` for multi-step journeys.
4. **Verify** with `verify_change` — the single test-first entry point.
5. **Inspect** with `get_run` and `get_run_evidence` when a verdict or run
   needs deeper diagnosis.

A new contract upload after approval needs a fresh review; editing an approved
contract in place is a violation. `list_contracts` and `get_contract_diff` help
inspect history and breaking changes. Every contract response includes
`latestSignoff` (decision, comment, reviewer, timestamp) and `previousRejection`.
When a contract is `rejected`, read `latestSignoff.comment`, fix the artifact and
upload a new version; `create_contract` links the rejected row via `supersedesId`
and returns the note in `previousRejection` for the next reference. UI mockups are
shared by bundle digest (`mockup:<digest>`): uploading the same zip for several
specs reuses one contract and links each spec/route to it, so a single human
approval covers all of them. See [`contracts.md`](contracts.md).

`verify_change` takes `commit` and/or `diff` (plus optional `files`, `specs`,
`flows`, `environment`, `env` and `baseUrl`; `specs`/`flows` also let an agent
drive the cycle before a commit exists). It resolves the touched specs and
flows, starts or reuses each spec's test cycle, drives red through green (and
refactor when the cycle requires it), runs touched flows, and returns one
envelope with a verdict per spec, evidence digest, failing HTTP call and next
action. The envelope carries `specs` (with `verdict`, `status`,
`evidenceDigest`, `failingHttpCall`, `next`, `definitionOfDone` and the cycle),
`flows`, `verdicts` keyed by spec id, `matched` spec/flow ids, and top-level
`verdict`, `evidenceDigest`, `failingHttpCall`, `next` / `nextAction` and
`definitionOfDone`. A diff that matches no spec or flow returns
`verdict: "no_match"` and the next action to name a spec path, suite key or flow
key. Repeat `verify_change` following `next` until the verdict is `met` and
`definitionOfDone.passed` is true; do not stop at green when refactor is
required. A red run that passes is `unmet` — fix the test or start over; editing
the test after red marks the cycle `stale` and requires a fresh red. See
[`test-cycles.md`](test-cycles.md).

## Test with curl

Stateless mode means every request carries the token; `initialize` and
`tools/call` are independent requests.

```bash
export NYAWIT_MCP_TOKEN=nyawit_mcp_…

curl -s http://localhost:8080/mcp \
  -H "Authorization: Bearer $NYAWIT_MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
```

```bash
curl -s http://localhost:8080/mcp \
  -H "Authorization: Bearer $NYAWIT_MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_suites","arguments":{}}}'
```

A non-`POST` request answers `405`. The transport is stateless, so there is no
session id to resume and no SSE stream to keep open.

## Tools

| Area | Tools |
| --- | --- |
| Suites | `list_suites` `create_suite` `update_suite` |
| Specs | `list_specs` `get_spec` `create_spec` `create_scenario` `update_spec` |
| Flows | `list_flows` `get_flow` `create_flow` `update_flow` |
| Contracts | `create_contract` `request_contract_review` `get_contract` `list_contracts` `get_contract_diff` |
| Runs | `run_spec` `run_flow` `get_run` |
| Verify | `verify_change` |
| Evidence | `get_run_evidence` |

Destructive cleanup and admin operations (deletes, cancels, run history
listings, runner status, cycle administration, sign-off) are intentionally not
exposed over MCP. Use the dashboard or REST API for those. Sign-off writes and
contract approval/rejection actions are human decisions and are not exposed over
MCP at all; contract reads expose only the latest decision summary and the
previous rejection note.

`create_scenario` is the intended way to build a UI test: send an ordered
`steps` array (`action`, `strategy`, `target`, `value`, `present`) and the portal
generates a Playwright `.spec.ts` with the evidence fixture already imported, so
the generated run captures HTTP calls, console output, screenshots and a failure
trace. The supported actions include `goto`, `click`, `dblclick`, `hover`, `fill`,
`press`, `select`, `check`, `uncheck`, `uploadFile`, `dragTo`, `goBack`,
`goForward`, `reload`, and the `expect*` assertions. An `uploadFile` step needs an
`assetId` from the global file library (`/dashboard/assets`); list and upload
files through the REST API, then reference the id. `create_scenario` does not
take an env; set it afterwards with `update_spec` once the script exists. Use
`create_spec` only when the source must be hand-written.

Every write runs the same zod schemas as the HTTP API:

- A suite key and spec path are normalised and unique (`409` in REST becomes a
  tool error naming the field).
- A spec path must end in `.spec.ts` and cannot escape the generated workspace.
- `create_flow` and `update_flow` take ordered `steps`; `update_flow` is
  all-or-nothing when `steps` is sent.
- Each step takes its own `delaySeconds` (whole seconds before that step,
  default `1`, `0` disables). Step `specId` comes from `list_specs`, which is
  scoped by suite; list suites first when choosing a step's spec. Omitting a
  step's delay uses the default.
- `env` is a flat `KEY=value` map. `{{UUID}}`, `{{RANDTIME}}` and the other
  dynamic tokens resolve once per run, after the env merge. Secret-like keys are
  encrypted at rest and returned as `[REDACTED]`; pass `[REDACTED]` back on an
  update to keep the stored secret, or a new value to replace it.

### Run semantics

`run_spec` and `run_flow` are synchronous to the caller. They return the finished
run record, not a job id; a run may wait in the API or runner queue before a
long journey takes minutes, and queue time does not count toward the run timeout.
Prefer `verify_change` for change verification; use `run_spec`/`run_flow` for
ad-hoc runs.

`list_specs` and `get_spec` carry each spec's flake score over recent completed
runs plus its quarantine tag; `update_spec` accepts `quarantined` and `reason`
to tag or clear quarantine. The REST API still exposes the full flake window
endpoint.

A run result of **`unavailable`** means no runner is configured. It is a recorded
fact, never a pass. `failed` means the app under test said no; `errored` means
the harness broke or the answer was unreadable; `cancelled` means a Stop stopped
the process before it produced a verdict. `get_run` includes every captured
HTTP call, console message and page error, plus the metadata of every screenshot
and retained trace; the bytes are served by
`GET /api/runs/:id/screenshots/:screenshotId` and
`GET /api/runs/:id/traces/:traceId`, not inlined into the tool result.
`run_flow` returns the finished flow run, including skipped steps and the reason
the flow stopped.

The run actor is the token owner, labelled `… via api-token:<name>` so the
portal's `triggered_by` / `created_by` fields show where a write came from.

## Boundary

MCP uses the same role in PostgreSQL as the HTTP API. The token store is
`api_tokens`; only the hash is stored. There is no GitHub integration and no
second execution path: a flow composes the same run service as the UI, and each
step still writes a real `runs` row.