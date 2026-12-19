# Contributing

Thanks for helping improve Nyawit. Bug reports, focused fixes and
documentation updates are welcome.

## Before you start

- Search existing issues and pull requests before opening a new one.
- For security vulnerabilities, follow [SECURITY.md](SECURITY.md) instead of
  opening a public issue.
- For a substantial feature or behaviour change, open an issue first so the
  approach can be agreed before you write code.

## Development setup

Requirements: Bun 1.4.2+, Node.js 22+, Docker with Compose v2, `openssl`, and
optionally `make`. See [README.md](README.md) for the full stack setup and
[docs/development.md](docs/development.md) for conventions and traps.

Run the quality checks before opening a pull request:

```bash
make lint
make typecheck
make test
```

Tests are best run per app (`cd backend && bun test`, `cd frontend && bun test`,
and so on). The database-backed suites need `TEST_DATABASE_URL` pointing at a
PostgreSQL database.

## Making changes

- Keep changes small and focused; include tests for behaviour changes.
- Follow the existing conventions in [AGENTS.md](AGENTS.md) and
  [docs/development.md](docs/development.md).
- Do not commit generated artefacts, local env files, or secrets.
- Update documentation when user-facing behaviour, configuration or APIs change.
- Make sure new code carries no comments unless the convention in the relevant
  module requires them.

## Pull requests

- Describe what changed and why, and link the related issue.
- List the checks you ran and any checks you could not run.
- Keep the pull request focused on one concern; split unrelated work.
- By contributing, you agree that your contributions are licensed under the
  repository's [MIT License](LICENSE).
