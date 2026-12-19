<img src="frontend/public/favicon/favicon.svg" alt="NYAWIT icon" width="96" height="96" />

# NYAWIT - Nyari Witness

**AI does the work. Humans bear witness.**

Nyari Witness is an end-to-end testing portal for AI-assisted engineering. Record
Playwright specs, run them against a real browser, and review the evidence — HTTP
calls, console output, Playwright traces and screenshots — so a human can sign off
on what the agent built.

Run it self-hosted, or as a desktop app on your own machine. A self-hosted
deployment is a shared capability: one portal serves many agents across many
repositories, each connecting with its own MCP token.

## Quick start

Requires Docker with Compose v2, `openssl`, and optionally `make`.

```bash
make init
```

Open <http://localhost:3000> and sign in as `user` with the password printed by
`make init` (or run `make credentials`). The bundled Authentik identity provider
runs at <http://localhost:9000>.

Without `make`:

```bash
./scripts/init-env.sh
docker compose -f docker-compose.authentik.yml up -d
docker compose up -d --build
```

Prefer a local app instead of Docker? Run the whole stack on your desktop and open
it in a native window with a real headed browser:

```bash
make desktop
```

Use `make desktop-headless` to boot the stack without opening a window. See
[`docs/desktop.md`](docs/desktop.md) for the Electron shell and installers.

## Development checks

```bash
make lint       # ESLint (all packages) + shellcheck
make typecheck  # tsc --noEmit in backend, frontend, runner, desktop
make test       # backend + frontend tests
```

See [`docs/development.md`](docs/development.md) for conventions.

## Services

| Layer | Stack | Port |
| --- | --- | --- |
| `frontend` | Next.js 16 (App Router) + Auth.js v5 | `3000` |
| `backend` | Bun + Hono, OIDC verification, REST + MCP | `8080` |
| `mockups` | Sandboxed mockup origin served by the backend | `8081` |
| `runner` | Bun + Playwright browsers | `8090`; `6080` noVNC |
| `postgres` | PostgreSQL 16 | `5432` |
| `authentik` | Optional bundled IdP | `9000` |

## Documentation

| Document | Covers |
| --- | --- |
| [`docs/architecture.md`](docs/architecture.md) | Services, run path, authentication |
| [`docs/configuration.md`](docs/configuration.md) | Environment variables and deployment |
| [`docs/runner.md`](docs/runner.md) | Runner contract and workspace |
| [`docs/evidence.md`](docs/evidence.md) | Signed evidence bundles and QA sign-off |
| [`docs/e2e-flows.md`](docs/e2e-flows.md) | Flow model and run behaviour |
| [`docs/test-cycles.md`](docs/test-cycles.md) | Red-green-refactor test cycles, one-call change verification and the review queue |
| [`docs/contracts.md`](docs/contracts.md) | UI mockup and API/GraphQL contract lifecycle, review and gates |
| [`docs/flake-intelligence.md`](docs/flake-intelligence.md) | Flake scores, quarantine tags, failed-only reruns and spec history |
| [`docs/api.md`](docs/api.md) | HTTP API |
| [`docs/mcp.md`](docs/mcp.md) | MCP endpoint and tokens |
| [`docs/desktop.md`](docs/desktop.md) | Local desktop build |
| [`docs/development.md`](docs/development.md) | Tests and conventions |

## Security

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## License

MIT — see [LICENSE](LICENSE).
